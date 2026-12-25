// Checks for ak-ehv8 (utils/bankReference.ts + its consumers; contract BE ak-elax).
// SYNTHETIC data only. No test runner:
//   npx esbuild src/utils/bankReference.check.ts --bundle --platform=node --format=esm \
//     --outfile=/tmp/bankReference.check.mjs && node /tmp/bankReference.check.mjs
// Run from the repo root.
import {readFileSync} from "node:fs";
import {
    bankRefKey,
    clearLineNonces,
    keptTotal,
    lineNonce,
    lineResult,
    linesToRecord,
    readBankRefInput,
    readRefGroup,
    readSplitSuggestion,
    skipReasonText,
    type NonceStore,
} from "./bankReference.ts";
import {buildPaymentRequest} from "./recordPayment.ts";
import {readLedgerSummary} from "./invoiceLedger.ts";

let failures = 0;
const check = (label: string, got: unknown, want: unknown): void => {
    const ok = JSON.stringify(got) === JSON.stringify(want);
    if (ok) { console.log(`ok   ${label}`); return; }
    failures += 1;
    console.log(`FAIL ${label}: got ${JSON.stringify(got)} want ${JSON.stringify(want)}`);
};

// ── reference text (BE rule: trimmed, 1-100, letters digits space - _ / . : #) ──
check("blank → no reference", readBankRefInput("   "), {ok: true, value: null});
check("trimmed", readBankRefInput("  UTR123  "), {ok: true, value: "UTR123"});
check("all allowed characters", readBankRefInput("Ab 9-_/.:#"), {ok: true, value: "Ab 9-_/.:#"});
check("100 characters ok", readBankRefInput("A".repeat(100)).ok, true);
check("101 characters rejected", readBankRefInput("A".repeat(101)).ok, false);
check("other characters rejected", readBankRefInput("UTR@1").ok, false);
check("non-ASCII rejected", readBankRefInput("UTR₹1").ok, false);
check("folding: case + spaces (BE match)", bankRefKey("  Utr  12 AB "), "utr 12 ab");

// ── single payment request carries the reference only when given ──
const draft = {amount: "100", currency: "INR", receivedDate: "2026-12-01", inrAmount: "", method: "bank_transfer", note: ""};
const b1 = buildPaymentRequest({...draft, bankReference: " UTR-9 "}, "nonce-12345678", "2026-12-24");
check("request includes the trimmed reference", b1.ok && b1.body.bankReference, "UTR-9");
const b2 = buildPaymentRequest({...draft, bankReference: ""}, "nonce-12345678", "2026-12-24");
check("blank reference omitted (not sent as empty)", b2.ok && "bankReference" in b2.body, false);
const b3 = buildPaymentRequest(draft, "nonce-12345678", "2026-12-24");
check("no reference field at all → still valid, omitted", b3.ok && "bankReference" in b3.body, false);
check("bad reference blocks the request", buildPaymentRequest({...draft, bankReference: "a<b"}, "nonce-12345678", "2026-12-24").ok, false);

// ── ledger rows read the reference ──
const ledger = readLedgerSummary({invoiceId: "inv-1", currency: "INR", balanceCurrency: "INR", payments: [
    {id: "p1", bankReference: "UTR-1"}, {id: "p2", bankReference: null}, {id: "p3"},
]});
check("ledger payment references", ledger?.payments.map((p) => p.bankReference), ["UTR-1", null, null]);

// ── split suggestion parsing (malformed → null, never a guessed split) ──
const good = {
    customerId: "c-1", amount: 1000.3, currency: "USD", allocatedTotal: 900.3, unallocated: 100,
    allocations: [
        {invoiceId: "i-old", invoiceNumber: "INV-1", issueDate: "2026-09-01", dueDate: "2026-10-01", status: "overdue", outstanding: 500.1, suggested: 500.1},
        {invoiceId: "i-mid", invoiceNumber: "INV-2", issueDate: "2026-10-01", dueDate: "2026-11-01", status: "partially_paid", outstanding: 400.2, suggested: 400.2},
    ],
    skipped: [{invoiceId: "i-leg", invoiceNumber: "INV-0", reason: "balance_approximate"}],
};
const s = readSplitSuggestion(good);
check("suggestion parsed in BE order", s?.allocations.map((l) => l.invoiceNumber), ["INV-1", "INV-2"]);
check("unallocated + skipped kept", [s?.unallocated, s?.skipped[0].reason], [100, "balance_approximate"]);
check("line missing 'suggested' → whole payload rejected",
    readSplitSuggestion({...good, allocations: [{invoiceId: "x", outstanding: 1}]}), null);
check("missing amount → rejected", readSplitSuggestion({...good, amount: undefined}), null);
check("skip reason text", skipReasonText("balance_approximate").startsWith("its balance is only known approximately"), true);

// ── what gets recorded: ticked lines with a positive suggestion, paise-exact ──
const lines = [
    {invoiceId: "a", invoiceNumber: "A", issueDate: null, dueDate: null, status: "sent", outstanding: 0.1, suggested: 0.1, suggestedTds: 0},
    {invoiceId: "b", invoiceNumber: "B", issueDate: null, dueDate: null, status: "sent", outstanding: 0.2, suggested: 0.2, suggestedTds: 0},
    {invoiceId: "c", invoiceNumber: "C", issueDate: null, dueDate: null, status: "sent", outstanding: 5, suggested: 0, suggestedTds: 0},
];
check("0.1 + 0.2 = 0.3 exactly (paise, no float drift)", keptTotal(lines, new Set(["a", "b"])), 0.3);
check("unticked line not counted", keptTotal(lines, new Set(["a"])), 0.1);
check("zero-suggestion line never recorded", linesToRecord(lines, new Set(["a", "b", "c"])).map((l) => l.invoiceId), ["a", "b"]);
check("order kept (oldest due first from the BE)", linesToRecord(lines, new Set(["b", "a"])).map((l) => l.invoiceId), ["a", "b"]);

// ── one nonce per line, reused on retry / after reload, cleared after success ──
const mem = new Map<string, string>();
const store: NonceStore = {getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => void mem.set(k, v), removeItem: (k) => void mem.delete(k)};
let minted = 0;
const mint = () => `nonce-${String(++minted).padStart(8, "0")}`;
const n1 = lineNonce(store, "UTR 77", "inv-a", mint);
check("same reference + invoice → same nonce (retry replays)", lineNonce(store, "UTR 77", "inv-a", mint), n1);
check("folded reference shares the nonce (case/spaces)", lineNonce(store, " utr   77 ", "inv-a", mint), n1);
check("another invoice → its own nonce", lineNonce(store, "UTR 77", "inv-b", mint) !== n1, true);
check("another reference → its own nonce", lineNonce(store, "UTR 78", "inv-a", mint) !== n1, true);
clearLineNonces(store, "UTR 77");
check("cleared after the batch → fresh nonce next time", lineNonce(store, "UTR 77", "inv-a", mint) !== n1, true);
const broken: NonceStore = {getItem: () => { throw new Error("x"); }, setItem: () => { throw new Error("x"); }, removeItem: () => { throw new Error("x"); }};
check("storage unavailable → still returns a nonce", lineNonce(broken, "R", "i", mint).startsWith("nonce-"), true);
check("no storage → still returns a nonce", lineNonce(null, "R", "i", mint).startsWith("nonce-"), true);
mem.set("akk.splitNonces.r", "not json");
check("corrupt storage → fresh nonce, no throw", lineNonce(store, "R", "i", mint).startsWith("nonce-"), true);

// ── per-line POST answers ──
check("201 → recorded", lineResult(201, {}), "recorded");
check("200 duplicate:true → already (success)", lineResult(200, {duplicate: true}), "already");
check("409 NONCE_REUSED → conflict (never re-post with a new nonce)", lineResult(409, {error_code: "NONCE_REUSED"}), "conflict");
check("400 → failed", lineResult(400, {error_code: "VALIDATION"}), "failed");
check("no response → failed", lineResult(undefined, null), "failed");

// ── by-reference group ──
const g = readRefGroup({bankReference: "UTR-1", paymentCount: 2, invoiceCount: 2, totalInr: 12345.67,
    byCurrency: [{currency: "USD", amount: 150}], payments: [
        {paymentId: 1, invoiceId: "i1", invoiceNumber: "INV-1", customer: "Synthetic Co", receivedDate: "2026-12-01", originalAmount: 100, originalCurrency: "USD", inrAmount: 8300, method: "bank_transfer"},
        {paymentId: "p2", invoiceId: "i2", originalAmount: 50, originalCurrency: "USD", inrAmount: 4045.67},
        {invoiceId: "no-payment-id"},
    ]});
check("group totals verbatim", [g?.paymentCount, g?.invoiceCount, g?.totalInr], [2, 2, 12345.67]);
check("group rows (bad row dropped, numeric id ok)", g?.payments.map((p) => p.paymentId), ["1", "p2"]);
check("no match → 0 payments, not an error", readRefGroup({bankReference: "X", paymentCount: 0, invoiceCount: 0, totalInr: 0, byCurrency: [], payments: []})?.paymentCount, 0);
check("malformed group → null", readRefGroup({paymentCount: 1}), null);

// ── consumers (source) ──
const svc = readFileSync("src/services/freelanceService.ts", "utf8");
check("by-reference query is URL-encoded (# / : allowed in refs)", /by-reference\?ref=\$\{encodeURIComponent\(ref\)\}/.test(svc), true);
check("PUT bank-reference endpoint", /payments\/\$\{encodeURIComponent\(paymentId\)\}\/bank-reference`,\s*\{bankReference\}/.test(svc), true);
const split = readFileSync("src/components/RecordPayment/SplitPaymentDialog.tsx", "utf8");
check("split: each line uses its stored nonce", /lineNonce\(sessionStore\(\), ref\.value, line\.invoiceId, newNonce\)/.test(split), true);
check("split: every line posts the same bank reference", /bankReference: ref\.value,/.test(split), true);
// ak-kb2h: lines are built by recordPayment.splitLineRequest (TDS lines post
// bankCredit = suggested); the suggested figure is still sent as given (2dp).
check("split: posts the BE's suggested amount verbatim", /splitLineRequest\(line, ctx,/.test(split)
    && /amount: \(Math\.round\(line\.suggested \* 100\) \/ 100\)\.toFixed\(2\)/.test(readFileSync("src/utils/recordPayment.ts", "utf8")), true);
check("split: a retry skips lines already recorded", /filter\(\(l\) => !\["recorded", "already"\]\.includes/.test(split), true);
check("split: a conflict stops the batch", /=== "conflict"\) stop = true/.test(split), true);
check("split: reference required", /if \(ref\.value === null\) return setError/.test(split), true);
check("split: nonces cleared only when every line is recorded", /if \(done === all\.length\) \{\s*clearLineNonces/.test(split), true);
const ledgerUi = readFileSync("src/components/InvoiceManager/InvoicePaymentsLedger.tsx", "utf8");
check("ledger: blank is not sent as a clear (BE 400)", /r\.value === null\) return setRefError/.test(ledgerUi), true);
check("ledger: Clear sends null", /setPaymentBankReference\(summary\.invoiceId, paymentId, value\)/.test(ledgerUi) && /let value: string \| null = null;/.test(ledgerUi), true);
const rp = readFileSync("src/components/RecordPayment/RecordPaymentDialog.tsx", "utf8");
check("record dialog: split offered only with a known customer", /\{target\.customerId && \(/.test(rp), true);

// The payment dialogs open from the Manage invoice drawer: they must stack above it.
const zOf = (css: string, sel: string): number => {
    const m = new RegExp(`\\${sel}\\s*\\{[^}]*?z-index:\\s*(\\d+)`).exec(css.replace(/\/\*[\s\S]*?\*\//g, ""));
    return m ? Number(m[1]) : NaN;
};
const imCss = readFileSync("src/components/InvoiceManager/InvoiceManager.module.scss", "utf8");
const rpCss = readFileSync("src/components/RecordPayment/RecordPaymentDialog.module.scss", "utf8");
const drawerZ = zOf(imCss, ".drawer");
const dialogZ = zOf(rpCss, ".backdrop");
check("payment dialogs stack above the invoice drawer", Number.isFinite(drawerZ) && dialogZ > drawerZ && dialogZ > zOf(imCss, ".drawerBackdrop"), true);
check("payment dialogs stay below toasts (1300)", dialogZ < 1300, true);

if (failures) {
    console.log(`\n${failures} check(s) failed`);
    process.exit(1);
}
console.log("\nall bankReference checks passed");
