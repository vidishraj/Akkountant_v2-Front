// Checks for utils/invoiceLedger.ts (ak-eke8, BE ak-metr eead7df). No test runner:
//   npx esbuild src/utils/invoiceLedger.check.ts --bundle --platform=node --format=esm \
//     --outfile=node_modules/.cache/invoiceLedger.check.mjs && node node_modules/.cache/invoiceLedger.check.mjs
import {
    AGEING_BUCKETS, ageingApprox, ageingTotalText, balanceText, bucketNativeText, isOverpaid, overpaidMayBeFxDrift, paymentAmountText,
    readAgeing, readLedgerSummary, undoBody, undoErrorMessage,
} from "./invoiceLedger.ts";

let failures = 0;
const check = (label: string, actual: unknown, expected: unknown): void => {
    if (JSON.stringify(actual) === JSON.stringify(expected)) {
        console.log(`ok   ${label}`);
        return;
    }
    failures += 1;
    console.log(`FAIL ${label}: got ${JSON.stringify(actual)}, want ${JSON.stringify(expected)}`);
};

// Shapes as freelanceLedger.invoice_summary / _payment_row emit them (synthetic values).
const pay = (o: Record<string, unknown> = {}) => ({
    id: "3f2c-uuid", receivedDate: "2026-12-05", originalAmount: 500, originalCurrency: "USD",
    inrAmount: 41250, inrCurrency: "INR", fxRate: 82.5, fxRateSource: "openexchangerates", approximate: false,
    method: "Wire", notes: null, createdAt: "2026-12-05T10:00:00", ...o,
});
const raw = {
    invoiceId: "17", invoiceNumber: "INV-T-9", status: "partially_paid", total: 1500, currency: "USD",
    balanceCurrency: "USD", paid: 500, outstanding: 1000, overpaidBy: 0, balanceApproximate: false,
    paidInr: 41250, paymentCount: 1,
    payments: [pay()],
};
const s = readLedgerSummary(raw)!;
check("summary read verbatim", [s.invoiceId, s.paid, s.outstanding, s.balanceCurrency, s.payments.length], ["17", 500, 1000, "USD", 1]);
check("balance in the invoice currency, thousands grouping", balanceText(s, s.outstanding), "$1,000.00");
check("not overpaid", isOverpaid(s), false);
check("payment line: original + INR @ rate (source)", paymentAmountText(s.payments[0]), "$500.00 · ₹41,250.00 @ 82.5000 (openexchangerates)");
check("later-day rate → ≈ on the INR part", paymentAmountText(readLedgerSummary({...raw, payments: [pay({approximate: true})]})!.payments[0]),
    "$500.00 · ≈ ₹41,250.00 @ 82.5000 (openexchangerates)");
check("INR payment: just the amount", paymentAmountText(readLedgerSummary({...raw, payments: [pay({originalCurrency: "INR", originalAmount: 50000, inrAmount: 50000, fxRate: 1})]})!.payments[0]), "₹50,000.00");
check("legacy row (no original amount): INR alone", paymentAmountText(readLedgerSummary({...raw, payments: [pay({originalAmount: null, originalCurrency: null})]})!.payments[0]), "₹41,250.00");
// ak-dq7o (ds0q review): an original amount with a null currency is never a bare number; the INR amount stands in.
check("original amount but null currency: INR, never a bare '500.00'", paymentAmountText(readLedgerSummary({...raw, payments: [pay({originalAmount: 500, originalCurrency: null})]})!.payments[0]), "₹41,250.00");
check("null currency and no INR amount: '—', never a bare number", paymentAmountText(readLedgerSummary({...raw, payments: [pay({originalAmount: 500, originalCurrency: null, inrAmount: null})]})!.payments[0]), "—");

const approx = readLedgerSummary({...raw, balanceCurrency: "INR", balanceApproximate: true, outstanding: 82500})!;
check("mixed/legacy basis → outstanding (FX-dependent) gets ≈", balanceText(approx, approx.outstanding, true), "≈ ₹82,500.00");
check("…but Paid (booked amounts) never gets ≈", balanceText(approx, approx.paid), "₹500.00");
const over = readLedgerSummary({...raw, status: "paid", paid: 1600, outstanding: 0, overpaidBy: 100})!;
check("overpaid state + amount", [isOverpaid(over), balanceText(over, over.overpaidBy)], [true, "$100.00"]);
check("unknown balance → dash, never 0", balanceText(s, null), "—");

check("undo echoes paidInr (NOT paid in balance currency) + count + outstanding", undoBody(s), {expectedPaid: 41250, expectedPaymentCount: 1, expectedOutstanding: 1000});
check("paid invoice: outstanding 0 but expectedPaid still guards a concurrent payment",
    undoBody(readLedgerSummary({...raw, status: "paid", paid: 1600, outstanding: 0, overpaidBy: 100, paidInr: 132000, paymentCount: 2})!), {expectedPaid: 132000, expectedPaymentCount: 2, expectedOutstanding: 0});
check("no FX rate (outstanding null) → expectedPaid still sent", undoBody({...s, outstanding: null}), {expectedPaid: 41250, expectedPaymentCount: 1});
check("paidInr unknown → no body (Undo not offered)", undoBody({...s, paidInr: null}), null);
check("paymentCount read; bad values → null", [s.paymentCount, readLedgerSummary({...raw, paymentCount: -1})!.paymentCount], [1, null]);
// m4: small overpayment on an approximate (INR) basis may be FX drift.
const drift = readLedgerSummary({...raw, balanceCurrency: "INR", balanceApproximate: true, paid: 100000, outstanding: 0, overpaidBy: 1500})!;
check("overpaid within 2% on ≈ basis → may be FX drift", overpaidMayBeFxDrift(drift), true);
check("overpaid beyond 2% → a real overpayment", overpaidMayBeFxDrift({...drift, overpaidBy: 5000}), false);
check("exact basis never called drift", overpaidMayBeFxDrift({...drift, balanceApproximate: false}), false);
check("STALE_BALANCE says nothing was undone", undoErrorMessage("STALE_BALANCE").includes("nothing was undone"), true);
check("unknown failure says nothing changed", undoErrorMessage(null), "Couldn't undo the payment. Nothing was changed.");

check("malformed summary → null", [readLedgerSummary(null), readLedgerSummary({invoiceId: "1"}), readLedgerSummary({...raw, payments: "x"})], [null, null, null]);
check("payment without id is dropped", readLedgerSummary({...raw, payments: [pay({id: undefined})]})!.payments.length, 0);

// Ageing (freelanceLedger.ageing)
check("bucket keys pinned to the BE contract", [...AGEING_BUCKETS], ["not_due", "1_30", "31_60", "61_90", "over_90"]);
const ag = readAgeing({
    asOf: "2026-12-12", currencyFilter: null,
    buckets: [
        {bucket: "over_90", count: 1, outstandingByCurrency: {USD: 1200}, outstandingInr: 99000},
        {bucket: "1_30", count: 2, outstandingByCurrency: {INR: 50000, EUR: 300}, outstandingInr: null},
        {bucket: "bogus", count: 9, outstandingByCurrency: {}, outstandingInr: 1},
    ],
    totalOutstandingInr: null, totalKnownInr: 149000,
    customers: [{customer: "Client A", count: 1, outstandingInr: 99000, oldestDaysPastDue: 120}],
    invoices: [], fx: {approximate: true},
})!;
check("always five buckets, in order; unknown key ignored", ag.buckets.map((b) => [b.bucket, b.count]),
    [["not_due", 0], ["1_30", 2], ["31_60", 0], ["61_90", 0], ["over_90", 1]]);
check("native amounts exact, per currency", bucketNativeText(ag.buckets[1]), "€300.00 + ₹50,000.00");
check("missing rate keeps INR null", ag.buckets[1].outstandingInr, null);
check("fx.approximate read", ag.approximate, true);
check("incomplete total → '≥ ≈' known part", ageingTotalText(ag), "≥ ≈ ₹1,49,000.00");
check("complete total → '≈'", ageingTotalText({...ag, totalOutstandingInr: 149000}), "≈ ₹1,49,000.00");
check("all-INR (not approximate) → no ≈", [ageingApprox({...ag, approximate: false}), ageingTotalText({...ag, approximate: false, totalOutstandingInr: 50000})], ["", "₹50,000.00"]);
check("nothing known → dash", ageingTotalText({...ag, totalOutstandingInr: null, totalKnownInr: null}), "—");
check("incomplete with a known 0 → dash, not '≥ ₹0'", ageingTotalText({...ag, totalOutstandingInr: null, totalKnownInr: 0}), "—");
check("customers read", [ag.customers[0].customer, ag.customers[0].oldestDaysPastDue], ["Client A", 120]);
check("malformed ageing → null", readAgeing({buckets: "x"}), null);

if (failures > 0) {
    console.log(`\n${failures} invoiceLedger check(s) FAILED`);
    process.exit(1);
}
console.log("\nAll invoiceLedger checks passed");
