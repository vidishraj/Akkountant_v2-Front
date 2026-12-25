// Checks for ak-kb2h (FE pair for BE ak-q2f6 TDS + ak-dbm3 INR credited/GST).
// TDS on record-payment (gross or bank-credit mode), the ledger/outcome TDS
// line from the server's figures, customer TDS defaults, the invoice form's
// INR credited wire, the PAYMENT_HAS_TDS save error, and the FY income card.
// SYNTHETIC values only. No test runner:
//   npx esbuild src/utils/tdsPayment.check.ts --bundle --platform=node --format=esm \
//     --outfile=node_modules/.cache/tdsPayment.check.mjs && node node_modules/.cache/tdsPayment.check.mjs
import {readFileSync} from "node:fs";
import {buildPaymentRequest, paymentOutcome, parseTdsRate, readPaymentTds, readTdsSuggestion, splitLineRequest, suggestionFieldText, sumMoneyTexts, tdsGrossPreview, tdsLineText, tdsSuggestionQuery, tdsSuggestionText, type PaymentDraft} from "./recordPayment.ts";
import {readLedgerSummary, paymentTdsText} from "./invoiceLedger.ts";
import {readSplitSuggestion} from "./bankReference.ts";
import {changedTdsBase, changedTdsDefaults, customerTdsDefaultsPayload, tdsBaseFormValue} from "./sellerProfile.ts";
import {formPaymentOriginal, inrCreditedWire, invoiceSaveErrorText} from "./invoicePayload.ts";
import {readFyIncome, FY_RECEIVED_ROWS, FY_INVOICED_ROWS} from "./fyIncome.ts";
import {displayMoney} from "./currencySymbol.ts";
import {setMoneyMasked, MONEY_DIGITS_MASK} from "../components/WealthDigest/formatters.ts";
import type {InvoiceData} from "./interfaces.ts";

let failures = 0;
const check = (label: string, ok: boolean): void => {
    console.log(`${ok ? "ok  " : "FAIL"} ${label}`);
    if (!ok) failures += 1;
};
const NONCE = "nonce-12345678";
const TODAY = "2026-12-20";
const draft = (o: Partial<PaymentDraft> = {}): PaymentDraft => ({
    amount: "10000", currency: "INR", receivedDate: "2026-12-01", inrAmount: "", method: "", note: "", ...o,
});
const body = (o: Partial<PaymentDraft>) => {
    const r = buildPaymentRequest(draft(o), NONCE, TODAY);
    return r.ok ? r.body : null;
};
const err = (o: Partial<PaymentDraft>) => {
    const r = buildPaymentRequest(draft(o), NONCE, TODAY);
    return r.ok ? null : r.error;
};

// ── record payment: no TDS is exactly today's request ──
const plain = body({});
check("no TDS: amount sent, no TDS keys", !!plain && plain.amount === 10000 && !("tdsRate" in plain) && !("bankCredit" in plain));
check("tdsOn false ignores typed TDS fields", (() => {
    const b = body({tdsOn: false, tdsRate: "10", tdsSection: "194J"});
    return !!b && !("tdsRate" in b) && !("tdsSection" in b);
})());

const money = (n: number) => displayMoney(n, "INR");

// ── TDS mode (q2f6 amend): bank credit + explicit TDS amount, never `amount` ──
const t = body({tdsOn: true, amount: "9000", tdsAmount: "1000", tdsRate: "10", tdsSection: "194j", tdsCertificateRef: "  F16A-1  "});
check("TDS: amount omitted", !!t && !("amount" in t));
check("TDS: bankCredit = typed credit", t?.bankCredit === 9000);
check("TDS: tdsAmount = typed TDS", t?.tdsAmount === 1000);
check("TDS: rate sent as given (informational)", t?.tdsRate === 10);
check("TDS: section upper-cased", t?.tdsSection === "194J");
check("TDS: cert ref trimmed", t?.tdsCertificateRef === "F16A-1");
check("TDS: paise exact (1000.10)", body({tdsOn: true, amount: "9000.05", tdsAmount: "1000.10"})?.tdsAmount === 1000.1);
const noRate = body({tdsOn: true, amount: "9000", tdsAmount: "1000"});
check("TDS: rate optional, omitted when blank", !!noRate && !("tdsRate" in noRate) && noRate.tdsAmount === 1000);
check("TDS: amount not derived from rate", body({tdsOn: true, amount: "9000", tdsAmount: "750", tdsRate: "10"})?.tdsAmount === 750);
const zero = body({tdsOn: true, amount: "9000", tdsAmount: "0", tdsRate: "10"});
check("TDS 0 → plain payment of the credit", !!zero && zero.amount === 9000 && !("bankCredit" in zero) && !("tdsAmount" in zero) && !("tdsRate" in zero));
check("TDS 0 with a section rejected", err({tdsOn: true, amount: "9000", tdsAmount: "0", tdsSection: "194J"}) !== null);
check("TDS 0 with a Form 16A ref rejected", err({tdsOn: true, amount: "9000", tdsAmount: "0", tdsCertificateRef: "R1"}) !== null);
check("TDS blank rejected", err({tdsOn: true, amount: "9000", tdsAmount: ""}) !== null);
check("TDS negative rejected", err({tdsOn: true, amount: "9000", tdsAmount: "-5"}) !== null);
check("TDS 3 dp rejected", err({tdsOn: true, amount: "9000", tdsAmount: "1.005"}) !== null);
check("credit 3 dp rejected", err({tdsOn: true, amount: "9000.001", tdsAmount: "1"}) !== null);
check("credit 0 rejected", err({tdsOn: true, amount: "0", tdsAmount: "1"}) !== null);

// ── validation ──
check("m1: stale tdsOn on a USD payment is ignored (plain amount)", (() => {
    const b = body({tdsOn: true, tdsAmount: "10", tdsRate: "10", tdsSection: "194J", currency: "USD"});
    return !!b && b.amount === 10000 && !("bankCredit" in b) && !("tdsAmount" in b) && !("tdsRate" in b) && !("tdsSection" in b);
})());
check("rate 0 rejected", err({tdsOn: true, tdsAmount: "10", tdsRate: "0"}) !== null);
check("rate 100 rejected", err({tdsOn: true, tdsAmount: "10", tdsRate: "100"}) !== null);
check("rate 3 dp rejected", err({tdsOn: true, tdsAmount: "10", tdsRate: "7.555"}) !== null);
check("rate 7.5 accepted", body({tdsOn: true, tdsAmount: "10", tdsRate: "7.5"})?.tdsRate === 7.5);
check("parseTdsRate 99.99 ok", (() => { const r = parseTdsRate("99.99"); return r.ok && r.value === 99.99; })());
check("parseTdsRate -1 rejected", !parseTdsRate("-1").ok);
check("section with a space rejected", err({tdsOn: true, tdsAmount: "10", tdsSection: "194 J"}) !== null);
check("section over 10 chars rejected", err({tdsOn: true, tdsAmount: "10", tdsSection: "194J1234567"}) !== null);
check("section 194(1) accepted", body({tdsOn: true, tdsAmount: "10", tdsSection: "194(1)"}) !== null);
check("cert ref over 50 rejected", err({tdsOn: true, tdsAmount: "10", tdsCertificateRef: "x".repeat(51)}) !== null);
check("cert ref of 50 accepted", body({tdsOn: true, tdsAmount: "10", tdsCertificateRef: "x".repeat(50)}) !== null);

// ── server suggestion (q2f6 per-client TDS base; prefill only) + gross preview ──
check("query: credit normalised to 2dp", JSON.stringify(tdsSuggestionQuery("108000", "")) === JSON.stringify({bankCredit: "108000.00"}));
check("query: blank rate omitted (server uses the client default)", !("tdsRate" in (tdsSuggestionQuery("100", " ") ?? {tdsRate: 1})));
check("query: typed rate sent", tdsSuggestionQuery("115640.5", "2")?.tdsRate === "2" && tdsSuggestionQuery("115640.5", "2")?.bankCredit === "115640.50");
check("query: bad rate → no call", tdsSuggestionQuery("100", "100") === null && tdsSuggestionQuery("100", "7.555") === null);
check("query: no/zero/3dp credit → no call", tdsSuggestionQuery("", "10") === null && tdsSuggestionQuery("0", "10") === null && tdsSuggestionQuery("1.005", "10") === null);
const sugT = readTdsSuggestion({suggestedTds: 10000, tdsRate: 10, tdsRateSource: "customer_default", tdsBase: "taxable", baseShare: 0.847458});
check("reader: suggestion as returned", !!sugT && sugT.suggestedTds === 10000 && sugT.tdsBase === "taxable" && sugT.tdsRateSource === "customer_default");
check("field text: server value, 2dp", suggestionFieldText(sugT) === "10000.00");
check("field text: gross base example (2360)", suggestionFieldText(readTdsSuggestion({suggestedTds: 2360, tdsRate: 2, tdsRateSource: "given", tdsBase: "gross"})) === "2360.00");
check("field text: null suggestion → leave the field", suggestionFieldText(readTdsSuggestion({suggestedTds: null, tdsRate: null})) === null && suggestionFieldText(null) === null);
check("reader: junk values → nulls", (() => { const r = readTdsSuggestion({suggestedTds: "10", tdsBase: "net", tdsRateSource: "x"}); return !!r && r.suggestedTds === null && r.tdsBase === null && r.tdsRateSource === null; })());
check("hint: before-GST + client default", tdsSuggestionText(sugT) === `Suggested ${money(10000)} at 10% of the amount before GST (client default rate).`);
check("hint: incl. GST", (tdsSuggestionText(readTdsSuggestion({suggestedTds: 2360, tdsRate: 2, tdsRateSource: "given", tdsBase: "gross"})) ?? "").includes("of the amount incl. GST."));
check("hint: none without a suggestion", tdsSuggestionText(readTdsSuggestion({suggestedTds: null, tdsRate: 10})) === null);
check("gross preview exact in paise", tdsGrossPreview("0.10", "0.20") === 0.3);
check("gross preview null on bad TDS", tdsGrossPreview("9000", "x") === null);

// ── outcome: TDS line from the server's figures ──
const ok = paymentOutcome(201, {payment: {tds: {rate: 10, amountInr: 1000, section: "194J"}, bankCreditInr: 9000}, invoice: {status: "paid"}}, "INV-1");
check("success shows TDS amount", ok.tone === "success" && ok.message.includes(`TDS ${money(1000)}`));
check("success shows rate + section", ok.message.includes("(10% · 194J)"));
check("success shows credited", ok.message.includes(`${money(9000)} credited`));
const noTds = paymentOutcome(201, {payment: {}, invoice: {status: "paid"}}, "INV-1");
check("no tds: no TDS line", !noTds.message.includes("TDS"));
const unavail = paymentOutcome(503, {error_code: "TDS_UNAVAILABLE"}, "INV-1");
check("TDS_UNAVAILABLE → error, dialog stays", unavail.tone === "error" && /TDS/.test(unavail.message) && !unavail.done);
const val = paymentOutcome(400, {error_code: "VALIDATION", error: "tdsAmount must be below the gross"}, "INV-1");
check("VALIDATION shows the server text", val.message === "tdsAmount must be below the gross");

// ── tds reader / line ──
check("readPaymentTds(null) is null", readPaymentTds(null) === null);
check("tdsLineText(null) is null", tdsLineText(null, 9000) === null);
check("missing amount reads —", (tdsLineText({rate: 10, amountInr: null, section: null, certificateRef: null}, null) ?? "").startsWith("TDS —"));
setMoneyMasked(true);
check("masked: TDS money hidden", (tdsLineText({rate: 10, amountInr: 1000, section: null, certificateRef: null}, 9000) ?? "").includes(MONEY_DIGITS_MASK));
check("masked: rate stays visible", (tdsLineText({rate: 10, amountInr: 1000, section: null, certificateRef: null}, 9000) ?? "").includes("10%"));
setMoneyMasked(false);

// ── ledger ──
const led = readLedgerSummary({
    invoiceId: 1, currency: "INR", balanceCurrency: "INR",
    payments: [
        {id: 7, inrAmount: 10000, tds: {rate: 10, amountInr: 1000, section: "194J", certificateRef: "F16A-9"}, bankCreditInr: 9000},
        {id: 8, inrAmount: 500},
    ],
});
const p7 = led?.payments[0];
check("ledger reads tds + bankCredit", !!p7 && p7.tds?.amountInr === 1000 && p7.bankCreditInr === 9000);
check("ledger TDS text has Form 16A ref", !!p7 && (paymentTdsText(p7) ?? "").endsWith("Form 16A F16A-9"));
check("ledger payment without TDS has no line", !!led && paymentTdsText(led.payments[1]) === null);

// ── customer defaults ──
const cd = (r: string, s: string) => customerTdsDefaultsPayload(r, s);
check("blank defaults → nulls (clear)", (() => { const r = cd("", ""); return r.ok && r.value.defaultTdsRate === null && r.value.defaultTdsSection === null; })());
check("section without rate rejected", !cd("", "194J").ok);
check("rate + section accepted, upper-cased", (() => { const r = cd("10", "194j"); return r.ok && r.value.defaultTdsRate === 10 && r.value.defaultTdsSection === "194J"; })());
check("bad default rate rejected", !cd("150", "").ok);
check("n2: unchanged defaults omitted", Object.keys(changedTdsDefaults({defaultTdsRate: 10, defaultTdsSection: "194J"}, {defaultTdsRate: 10, defaultTdsSection: "194J"})).length === 0);
check("n2: unchanged nulls (missing on customer) omitted", Object.keys(changedTdsDefaults({defaultTdsRate: null, defaultTdsSection: null}, {})).length === 0);
check("n2: changed rate sent (both keys)", (() => { const v = changedTdsDefaults({defaultTdsRate: 2, defaultTdsSection: "194J"}, {defaultTdsRate: 10, defaultTdsSection: "194J"}); return v.defaultTdsRate === 2 && v.defaultTdsSection === "194J"; })());
check("n2: clearing sent as nulls", (() => { const v = changedTdsDefaults({defaultTdsRate: null, defaultTdsSection: null}, {defaultTdsRate: 10, defaultTdsSection: null}); return "defaultTdsRate" in v && v.defaultTdsRate === null; })());
check("base: form value defaults to taxable", tdsBaseFormValue(undefined) === "taxable" && tdsBaseFormValue("GROSS") === "gross" && tdsBaseFormValue("x") === "taxable");
check("base: unchanged (unset = taxable) omitted", Object.keys(changedTdsBase("taxable", {})).length === 0 && Object.keys(changedTdsBase("gross", {defaultTdsBase: "gross"})).length === 0);
check("base: changed sent", changedTdsBase("gross", {defaultTdsBase: "taxable"}).defaultTdsBase === "gross" && changedTdsBase("taxable", {defaultTdsBase: "gross"}).defaultTdsBase === "taxable");

// ── invoice form INR credited ──
type Pay = NonNullable<InvoiceData["payment"]>;
const pay = (o: Record<string, unknown>) => o as unknown as Pay;
check("INR invoice: no inrCredited wire", inrCreditedWire(pay({amountReceived: 100, inrCredited: 100}), "INR") === null);
check("no inrCredited: no wire", inrCreditedWire(pay({amountReceived: 100}), "USD") === null);
const echo = inrCreditedWire(pay({amountReceived: 8300, inrAmount: 8300, originalAmount: 100, originalCurrency: "USD", inrCredited: 8250}), "USD");
check("echo: originalAmount from the stored original", !!echo && echo.originalAmount === 100 && echo.originalCurrency === "USD" && echo.inrCredited === 8250);
const typed = inrCreditedWire(pay({amountReceived: 120, inrCredited: 9900}), "usd");
check("typed amount used as original", !!typed && typed.originalAmount === 120 && typed.originalCurrency === "USD");
check("formPaymentOriginal null payment", formPaymentOriginal(null, "USD") === null);

// ── save error ──
check("PAYMENT_HAS_TDS mapped", /has TDS/.test(invoiceSaveErrorText("PAYMENT_HAS_TDS", "x", true)));
check("VALIDATION shows server text", invoiceSaveErrorText("VALIDATION", "inrCredited needs originalAmount", true) === "inrCredited needs originalAmount");
check("unknown code → generic", invoiceSaveErrorText("X", "", false) === "Failed to create invoice");

// ── FY income reader ──
const fy = readFyIncome({label: "FY 2026-27", receivedInr: 100000, tdsInr: 10000, bankCreditedInr: 90000,
    receivedNetInr: 84745.76, taxReceivedInr: 15254.24, invoicedInr: null, invoicedNetInr: null, taxInvoicedInr: null});
check("FY: figures as returned", !!fy && fy.tdsInr === 10000 && fy.bankCreditedInr === 90000 && fy.receivedNetInr === 84745.76);
check("FY: null stays null (not 0)", !!fy && fy.invoicedInr === null && fy.taxInvoicedInr === null);
check("FY: missing key → null", readFyIncome({})?.tdsInr === null);
check("FY: string number not trusted", readFyIncome({tdsInr: "10"})?.tdsInr === null);
check("FY: non-object → null", readFyIncome("x") === null);
check("FY rows: gross / TDS / credited order", FY_RECEIVED_ROWS.map((r) => r[0]).slice(0, 3).join("|") === "Gross received|TDS deducted (claimable)|Credited to bank");
check("FY rows: GST rows", FY_RECEIVED_ROWS.some((r) => r[1] === "taxReceivedInr") && FY_INVOICED_ROWS.some((r) => r[1] === "invoicedNetInr"));

// ── TDS-aware split (q2f6; absorbs ak-xnqc) ──
const plan = readSplitSuggestion({customerId: "c1", amount: 95000, currency: "INR", allocatedTotal: 95000, unallocated: 0, skipped: [],
    tdsRate: 10, tdsBase: "taxable",
    allocations: [
        {invoiceId: 11, invoiceNumber: "A", outstanding: 59000, suggested: 54000, suggestedTds: 5000},
        {invoiceId: 12, invoiceNumber: "B", outstanding: 41000, suggested: 41000, suggestedTds: "x"},
    ]});
check("split reader: per-line suggestedTds + plan rate/base", !!plan && plan.allocations[0].suggestedTds === 5000 && plan.tdsRate === 10 && plan.tdsBase === "taxable");
check("split reader: junk suggestedTds → 0 (plain line)", plan?.allocations[1].suggestedTds === 0);
check("split reader: older BE (no TDS keys) → plain plan", (() => {
    const p0 = readSplitSuggestion({customerId: "c1", amount: 1, currency: "INR", allocatedTotal: 1, unallocated: 0, skipped: [], allocations: [{invoiceId: 1, outstanding: 1, suggested: 1}]});
    return !!p0 && p0.tdsRate === null && p0.tdsBase === null && p0.allocations[0].suggestedTds === 0;
})());
check("split reader: rate 0 → null", readSplitSuggestion({customerId: "c", amount: 1, currency: "INR", allocatedTotal: 1, unallocated: 0, allocations: [], tdsRate: 0})?.tdsRate === null);
const ctx = {currency: "INR", receivedDate: "2026-12-01", method: "bank_transfer", note: " n ", bankReference: "UTR123", tdsRate: 10};
const sl = splitLineRequest({suggested: 54000}, ctx, "5000.00", NONCE, TODAY);
check("split TDS line: bankCredit + tdsAmount + tdsRate, no amount", sl.ok && !("amount" in sl.body) && sl.body.bankCredit === 54000 && sl.body.tdsAmount === 5000 && sl.body.tdsRate === 10);
check("split TDS line: keeps reference / method / note", sl.ok && sl.body.bankReference === "UTR123" && sl.body.method === "bank_transfer" && sl.body.note === "n");
check("split TDS line: the EDITED TDS is what's sent", (() => { const r = splitLineRequest({suggested: 54000}, ctx, "4800", NONCE, TODAY); return r.ok && r.body.tdsAmount === 4800; })());
check("split line with blank TDS → plain amount", (() => { const r = splitLineRequest({suggested: 41000}, ctx, "", NONCE, TODAY); return r.ok && r.body.amount === 41000 && !("bankCredit" in r.body) && !("tdsRate" in r.body); })());
check("split line with TDS 0 → plain amount", (() => { const r = splitLineRequest({suggested: 41000}, ctx, "0", NONCE, TODAY); return r.ok && r.body.amount === 41000 && !("tdsAmount" in r.body); })());
check("split without a rate → plain even if a TDS was typed", (() => { const r = splitLineRequest({suggested: 100}, {...ctx, tdsRate: null}, "10", NONCE, TODAY); return r.ok && r.body.amount === 100 && !("tdsAmount" in r.body); })());
check("non-INR split → plain", (() => { const r = splitLineRequest({suggested: 100}, {...ctx, currency: "USD"}, "10", NONCE, TODAY); return r.ok && r.body.amount === 100 && r.body.currency === "USD" && !("tdsAmount" in r.body); })());
check("split line: bad TDS rejected (same rules as the dialog)", !splitLineRequest({suggested: 100}, ctx, "1.005", NONCE, TODAY).ok && !splitLineRequest({suggested: 100}, ctx, "-1", NONCE, TODAY).ok);
check("split line: credit paise-exact (0.1)", (() => { const r = splitLineRequest({suggested: 0.1}, ctx, "", NONCE, TODAY); return r.ok && r.body.amount === 0.1; })());
check("TDS total exact in paise", sumMoneyTexts(["0.10", "0.20", ""]) === 0.3 && sumMoneyTexts(["1", "x"]) === null);

// ── statics ──
const src = (p: string) => readFileSync(p.replace("../", "src/"), "utf8");
const dlg = src("../components/RecordPayment/RecordPaymentDialog.tsx");
check("dialog: TDS checkbox", dlg.includes("TDS deducted by the client"));
check("dialog: credited-to-bank label", dlg.includes("Credited to bank"));
check("dialog: explicit TDS amount field", dlg.includes("TDS deducted (₹)"));
check("dialog: no rate-derived gross/credit mode", !dlg.includes("tdsMode"));
check("dialog: suggestion comes from the server", dlg.includes("fetchTdsSuggestion(target.invoiceNumber") && !/100\s*-\s*r|10000 - r100|suggestTdsAmount/.test(dlg));
check("dialog: suggestion never overwrites a hand-edited TDS", dlg.includes("tdsTouchedRef.current ? d.tdsAmount : text"));
check("customer dialog: TDS base select", src("../components/CustomerManager/CustomerDialog.tsx").includes('id="cf-tds-base"'));
check("customer manager: base on create, changed-only on update", (() => { const cm = src("../components/CustomerManager/CustomerManager.tsx"); return cm.includes("defaultTdsBase: formData.defaultTdsBase,") && cm.includes("...changedTdsBase(formData.defaultTdsBase, editingCustomer)"); })());
check("n1: an untouched TDS pre-fill is cleared when the credit/rate key changes", /if \(!tdsTouchedRef\.current\) setDraft\(\(d\) => \(d\.tdsAmount \? \{\.\.\.d, tdsAmount: ""\} : d\)\);\s*if \(!target \|\| !suggestKey\) return;/.test(dlg));
check("split opened from the dialog inherits its TDS rate", /tdsRate: draft\.tdsOn && draft\.currency\.toUpperCase\(\) === "INR"/.test(dlg));
const split = src("../components/RecordPayment/SplitPaymentDialog.tsx");
check("split: rate passed to split-suggestion (INR only)", split.includes("fetchSplitSuggestion(target.customerId, n, currency, rate)") && split.includes('if (currency === "INR" && tdsRate.trim())'));
check("split: every line validated before any is sent", /for \(const line of todo\) \{\s*const v = splitLineRequest\(/.test(split));
check("split: lines go through splitLineRequest (no hand-built body)", split.includes("const built = splitLineRequest(line, ctx,") && !split.includes("amount: line.suggested"));
check("split: line TDS locked once recording starts (same body on retry)", split.includes("disabled={busy || settled || started}") && split.includes("sp-tds-${l.invoiceId}"));
check("split: customer default only pre-fills an untouched rate", split.includes("!rateTouched.current && typeof c?.defaultTdsRate"));
check("m1: leaving INR switches TDS off", /k === "currency" && v\.toUpperCase\(\) !== "INR"\) next\.tdsOn = false/.test(dlg));
check("m2: customer default skipped once the draft is touched", dlg.includes("draftTouched.current ||") && (dlg.match(/draftTouched\.current = true/g) ?? []).length >= 2);
check("n2: customer update uses changedTdsDefaults", src("../components/CustomerManager/CustomerManager.tsx").includes("...changedTdsDefaults(tdsDefaults.value, editingCustomer)"));
check("dialog: Form 16A field", dlg.includes("Form 16A"));
check("dialog: customer default prefill", dlg.includes("defaultTdsRate"));
check("ledger renders TDS line", src("../components/InvoiceManager/InvoicePaymentsLedger.tsx").includes("paymentTdsText("));
const form = src("../components/InvoiceCreator/InvoiceFormTab.tsx");
check("form: INR credited field", form.includes("INR credited"));
check("form: save error mapping", form.includes("invoiceSaveErrorText("));
check("customer dialog: default TDS fields", src("../components/CustomerManager/CustomerDialog.tsx").includes("Default TDS rate"));
check("dashboard mounts FY income card", src("../components/FreelanceDashboard/FreelanceDashboard.tsx").includes("<FyIncomeCard"));
check("FY card uses displayMoney (masking)", src("../components/FreelanceDashboard/FyIncomeCard.tsx").includes("displayMoney("));
check("record dialog stacks above the detail drawer (1010)", (() => {
    const z = Number((src("../components/RecordPayment/RecordPaymentDialog.module.scss").match(/\.backdrop\s*\{[^}]*z-index:\s*(\d+)/) ?? [])[1]);
    return z > 1010 && z < 1300;
})());
check("invoice manager passes customerId", (src("../components/InvoiceManager/InvoiceManager.tsx").match(/customerId/g) ?? []).length >= 2);

if (failures) {
    console.error(`\n${failures} check(s) FAILED`);
    process.exit(1);
}
console.log("\nall checks passed");
