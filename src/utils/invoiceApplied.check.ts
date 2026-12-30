// Checks for ak-zs9p (FE pair of BE ak-b6v7): settlement in the INVOICE
// currency. Synthetic values only. No test runner:
//   npx esbuild src/utils/invoiceApplied.check.ts --bundle --platform=node --format=esm \
//     --packages=external --outfile=node_modules/.cache/invoiceApplied.check.mjs \
//     && node node_modules/.cache/invoiceApplied.check.mjs
import {readFileSync} from "node:fs";
import {setMoneyMasked} from "../components/WealthDigest/formatters.ts";
import {appliedById, appliedText, invoiceCurrencyBalanceText, readApplied, stillOwes} from "./invoiceApplied.ts";
import {buildPaymentRequest, fxUnavailableText, paymentOutcome, prefillAmount, showsAppliedAmount, type PaymentDraft} from "./recordPayment.ts";
import {invoiceSaveErrorText, invoiceWirePayload} from "./invoicePayload.ts";
import {templateBody} from "./invoiceTemplate.ts";
import type {InvoiceData} from "./interfaces.ts";

let failures = 0;
const check = (label: string, actual: unknown, expected: unknown): void => {
    if (JSON.stringify(actual) === JSON.stringify(expected)) {
        console.log(`ok   ${label}`);
        return;
    }
    failures += 1;
    console.log(`FAIL ${label}: got ${JSON.stringify(actual)}, want ${JSON.stringify(expected)}`);
};

// ── 1. Bulk "Paid" gate: the invoice-currency balance decides when sent ──
check("balanceDue > 0 → still owes (even if the INR balance says 0)", stillOwes({balanceDue: 200, balanceDueINR: 0}), true);
check("balanceDue 0 → settled (even if today's-rate INR balance is > 0)", stillOwes({balanceDue: 0, balanceDueINR: 37.5}), false);
check("balanceDue null (legacy cross row) → the INR balance decides", [stillOwes({balanceDue: null, balanceDueINR: 10}), stillOwes({balanceDue: null, balanceDueINR: 0})], [true, false]);
check("older backend (no balanceDue) → the INR balance decides, as before", [stillOwes({balanceDueINR: 10}), stillOwes({balanceDueINR: 0}), stillOwes({})], [true, false, false]);

// ── 2. Prefill: the invoice-currency balance IS the outstanding amount ──
check("USD invoice part-paid: prefill the USD balance", prefillAmount({currency: "USD", total: 1000, balanceDue: 250.5, totalPaidINR: 62000}), 250.5);
check("balanceDue rounds to 2 dp", prefillAmount({currency: "EUR", total: 10, balanceDue: 3.336}), 3.34);
check("balanceDue 0 → no prefill (nothing owed)", prefillAmount({currency: "USD", total: 1000, balanceDue: 0, totalPaidINR: 83000}), undefined);
check("balanceDue null on a part-paid foreign invoice → no prefill (unknown)", prefillAmount({currency: "USD", total: 1000, balanceDue: null, totalPaidINR: 40000}), undefined);
check("balanceDue null on an INR invoice → the INR balance, as before", prefillAmount({currency: "INR", total: 1000, balanceDue: null, balanceDueINR: 400}), 400);
check("older backend: unchanged (INR balance / full total when unpaid)",
    [prefillAmount({currency: "INR", total: 1000, balanceDueINR: 400}), prefillAmount({currency: "USD", total: 1000}), prefillAmount({currency: "USD", total: 1000, totalPaidINR: 100})],
    [400, 1000, undefined]);

// ── 3. Record payment: the optional appliedAmount ──
const draft = (over: Partial<PaymentDraft>): PaymentDraft => ({
    amount: "100", currency: "USD", receivedDate: "2026-12-01", inrAmount: "", method: "bank_transfer", note: "", ...over,
});
const body = (d: PaymentDraft, inv?: string) => {
    const r = buildPaymentRequest(d, "nonce-12345678", "2026-12-30", inv);
    return r.ok ? r.body : r.error;
};
check("field shows only for a payment in another currency than a non-INR invoice",
    [showsAppliedAmount("EUR", "USD"), showsAppliedAmount("INR", "USD"), showsAppliedAmount("USD", "USD"), showsAppliedAmount("USD", "INR"), showsAppliedAmount("EUR", null)],
    [true, true, false, false, false]);
check("cross-currency: appliedAmount sent", (body(draft({currency: "EUR", appliedAmount: "92.40"}), "USD") as {appliedAmount?: number}).appliedAmount, 92.4);
check("INR paid on a USD invoice: appliedAmount sent", (body(draft({currency: "INR", amount: "8300", appliedAmount: "100"}), "USD") as {appliedAmount?: number}).appliedAmount, 100);
check("same currency: a stale typed value is NOT sent (BE 400s it)", "appliedAmount" in (body(draft({currency: "USD", appliedAmount: "50"}), "USD") as object), false);
check("INR invoice: never sent (the INR credited is the applied value)", "appliedAmount" in (body(draft({currency: "USD", appliedAmount: "50"}), "INR") as object), false);
check("blank → not sent (server converts)", "appliedAmount" in (body(draft({currency: "EUR", appliedAmount: "  "}), "USD") as object), false);
check("unknown invoice currency (caller didn't pass it) → not sent", "appliedAmount" in (body(draft({currency: "EUR", appliedAmount: "5"})) as object), false);
check("zero / negative / junk refused with the invoice currency named",
    [body(draft({currency: "EUR", appliedAmount: "0"}), "USD"), body(draft({currency: "EUR", appliedAmount: "-3"}), "USD"), body(draft({currency: "EUR", appliedAmount: "abc"}), "USD")],
    ["Amount settled in USD must be a positive number", "Amount settled in USD must be a positive number", "Amount settled in USD must be a positive number"]);
check("more than 2 decimals refused", body(draft({currency: "EUR", appliedAmount: "1.005"}), "usd"), "Amount settled in USD can have at most 2 decimals");
check("the payment amount itself is untouched", (body(draft({currency: "EUR", amount: "90", appliedAmount: "97.25"}), "USD") as {amount?: number; currency?: string}), {nonce: "nonce-12345678", amount: 90, currency: "EUR", receivedDate: "2026-12-01", appliedAmount: 97.25, method: "bank_transfer"});

// ── 4. Outcomes ──
check("FX outage, INR paid on a USD invoice → enter the USD settled",
    paymentOutcome(503, {error_code: "FX_UNAVAILABLE"}, "SYN-1", {paymentCurrency: "INR", invoiceCurrency: "USD"}).message,
    "Exchange-rate service is down. Enter the amount this settles in USD, or try again shortly.");
check("FX outage, EUR paid on a USD invoice → both figures",
    fxUnavailableText({paymentCurrency: "EUR", invoiceCurrency: "USD"}),
    "Exchange-rate service is down. Enter the INR received and the amount this settles in USD, or try again shortly.");
check("FX outage, same currency / INR invoice / no context → the old INR message",
    [fxUnavailableText({paymentCurrency: "USD", invoiceCurrency: "USD"}), fxUnavailableText({paymentCurrency: "USD", invoiceCurrency: "INR"}), paymentOutcome(503, {error_code: "FX_UNAVAILABLE"}, "SYN-1").message],
    Array(3).fill("Exchange-rate service is down. Enter the INR received, or try again shortly."));
check("FX outage keeps the dialog open with the same nonce", (({done, newNonce}) => [done, newNonce])(paymentOutcome(503, {error_code: "FX_UNAVAILABLE"}, "SYN-1", {paymentCurrency: "INR", invoiceCurrency: "USD"})), [false, false]);
const okApprox = paymentOutcome(201, {payment: {appliedApproximate: true}, invoice: {status: "partially_paid", currency: "USD"}}, "SYN-1", {paymentCurrency: "INR", invoiceCurrency: "USD"});
check("approximate applied amount is said, naming the invoice currency", okApprox.message.includes("The amount settled in USD is approximate (today's rate)"), true);
check("exact applied amount: no approximate note", paymentOutcome(201, {payment: {appliedApproximate: false}, invoice: {currency: "USD"}}, "SYN-1").message.includes("approximate"), false);
check("CURRENCY_LOCKED save error is plain", invoiceSaveErrorText("CURRENCY_LOCKED", "raw server text", true),
    "This invoice has recorded payments, so its currency can't be changed. Keep the currency, or undo the payments first.");
check("other save errors unchanged", [invoiceSaveErrorText("PAYMENT_HAS_TDS", "", true).startsWith("This payment has TDS"), invoiceSaveErrorText("X", "", false)], [true, "Failed to create invoice"]);

// ── 5. Ledger: per-payment applied value + the invoice-currency balance ──
const payments = [
    {id: 11, currency: "EUR", appliedAmount: 108.25, appliedFxRate: 1.0825, appliedRateSource: "user-supplied", appliedApproximate: false},
    {id: "p12", currency: "INR", appliedAmount: 50, appliedFxRate: 0.012, appliedRateSource: "cross:synthetic", appliedApproximate: true},
    {id: 13, currency: "GBP", appliedAmount: null, appliedFxRate: null, appliedRateSource: null, appliedApproximate: false},
    {id: 14, currency: "USD"}, // older backend: no applied fields
];
const map = appliedById(payments);
check("ids keyed as strings; rows without the fields are skipped", Object.keys(map).sort(), ["11", "13", "p12"]);
check("reader keeps the server values", map["11"], {amount: 108.25, fxRate: 1.0825, rateSource: "user-supplied", approximate: false});
check("reader: junk amount → null (unknown), absent → undefined", [readApplied({appliedAmount: "12"})?.amount, readApplied({}), readApplied(null)], [null, undefined, undefined]);
check("exact cross-currency line", appliedText(map["11"], "EUR", "USD"), "Settles $108.25");
check("approximate line", appliedText(map["p12"], "INR", "USD"), "Settles ≈ $50.00 (today's rate)");
check("unknown (legacy) → dash, never 0", appliedText(map["13"], "GBP", "USD"), "Settles USD —");
check("same currency / no field / no payment currency → no line",
    [appliedText({amount: 5, fxRate: 1, rateSource: "identity", approximate: false}, "usd", "USD"), appliedText(undefined, "EUR", "USD"), appliedText(map["11"], null, "USD")], [null, null, null]);
check("balance line", invoiceCurrencyBalanceText({currency: "usd", paidInInvoiceCurrency: 800, balanceDue: 200}), "In USD: paid $800.00 · due $200.00");
check("balance line: null figures show a dash", invoiceCurrencyBalanceText({currency: "USD", paidInInvoiceCurrency: null, balanceDue: null}), "In USD: paid — · due —");
check("balance line: older backend → none", invoiceCurrencyBalanceText({currency: "USD", totalPaidINR: 5} as never), null);
setMoneyMasked(true);
check("Hide amounts masks the applied line and the balance line",
    [appliedText(map["11"], "EUR", "USD"), invoiceCurrencyBalanceText({currency: "USD", paidInInvoiceCurrency: 800, balanceDue: 200})].some((t) => /\d/.test(t ?? "")), false);
setMoneyMasked(false);

// ── 6. Wire / template: the read-only fields never travel back ──
const inv = {invoiceNumber: "SYN-9", total: 1000, currency: "USD", paidInInvoiceCurrency: 800, balanceDue: 200, items: []} as unknown as InvoiceData;
const wire = invoiceWirePayload(inv) as unknown as Record<string, unknown>;
check("PUT body drops paidInInvoiceCurrency / balanceDue", ["paidInInvoiceCurrency", "balanceDue"].some((k) => k in wire), false);
const tpl = templateBody(inv) as unknown as Record<string, unknown>;
check("template drops paidInInvoiceCurrency / balanceDue", ["paidInInvoiceCurrency", "balanceDue"].some((k) => k in tpl), false);

// ── 7. Wiring (source pins) ──
const mgr = readFileSync("src/components/InvoiceManager/InvoiceManager.tsx", "utf8");
const dlg = readFileSync("src/components/RecordPayment/RecordPaymentDialog.tsx", "utf8");
const led = readFileSync("src/components/InvoiceManager/InvoicePaymentsLedger.tsx", "utf8");
check("bulk Paid gate uses stillOwes, not the raw INR balance",
    mgr.includes("|| stillOwes(invoice)") && !mgr.includes("typeof invoice.balanceDueINR === 'number' && invoice.balanceDueINR > 0"), true);
check("both Record payment prefills pass balanceDue",
    (mgr.match(/balanceDue: (invoice|detailInvoice)\.balanceDue,/g) ?? []).length, 2);
check("ledger gets the applied map and the balance line",
    mgr.includes("applied={appliedById(detailInvoice.payments)}") && mgr.includes("invoiceBalanceText={invoiceCurrencyBalanceText(detailInvoice)}"), true);
check("ledger renders the applied line per payment and the balance line only on an INR basis",
    led.includes("appliedText(applied?.[p.id], p.originalCurrency, summary.currency)") && led.includes("invoiceBalanceText && summary.balanceCurrency !== summary.currency"), true);
check("dialog: build + outcome get the invoice currency; field gated by showsAppliedAmount",
    dlg.includes("buildPaymentRequest(draft, nonce, todayLocal(), invoiceCurrency)")
    && dlg.includes("paymentOutcome(res.status, res.data, target.invoiceNumber, {paymentCurrency: draft.currency, invoiceCurrency})")
    && dlg.includes("const showApplied = showsAppliedAmount(draft.currency, invoiceCurrency);")
    && dlg.includes("{showApplied && ("), true);

if (failures > 0) {
    console.log(`\n${failures} invoiceApplied check(s) FAILED`);
    process.exit(1);
}
console.log("\nAll invoiceApplied checks passed");
