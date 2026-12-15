// Checks for utils/freelanceMetrics.ts (ak-f9kg). No test runner; run:
//   npx esbuild src/utils/freelanceMetrics.check.ts --bundle --platform=node \
//     --format=esm --outfile=node_modules/.cache/freelanceMetrics.check.mjs \
//     && node node_modules/.cache/freelanceMetrics.check.mjs
// Synthetic amounts only.
import {currentFyMonths, fyToDateDelta, monthlyAverage, readBeUnpaidTotal, toMonth, unpaidTotalInINR, unpaidView} from "./freelanceMetrics.ts";

let failures = 0;
const check = (label: string, actual: unknown, expected: unknown): void => {
    if (JSON.stringify(actual) === JSON.stringify(expected)) {
        console.log(`ok   ${label}`);
        return;
    }
    failures += 1;
    console.log(`FAIL ${label}: got ${JSON.stringify(actual)}, want ${JSON.stringify(expected)}`);
};

// live: INR, USD; static (approx): GBP; unknown: everything else.
const rate = (c: string) =>
    c === "INR" ? {rate: 1, approx: false}
        : c === "USD" ? {rate: 88, approx: false}
            : c === "GBP" ? {rate: 120, approx: true}
                : null;

// Owed to you (defect #1: a USD-only overdue read ₹0).
check("USD-only unpaid is converted, not ₹0", unpaidTotalInINR([{currency: "USD", amount: 100}], rate), {total: 8800, approx: false});
check("mixed currencies summed in INR", unpaidTotalInINR([{currency: "INR", amount: 500}, {currency: "USD", amount: 10}], rate), {total: 1380, approx: false});
check("lower-case code ok", unpaidTotalInINR([{currency: "usd", amount: 1}], rate), {total: 88, approx: false});
check("unknown currency → null (no silent 1:1)", unpaidTotalInINR([{currency: "INR", amount: 500}, {currency: "JPY", amount: 1000}], rate), null);
check("nothing owed → 0", unpaidTotalInINR([], rate), {total: 0, approx: false});
check("rows missing → unknown, never ₹0 (ak-f9kg r2)", [unpaidTotalInINR(undefined, rate), unpaidTotalInINR(null, rate)], [null, null]);
check("…and the Home tile reads '—' with a reason", unpaidView(undefined, unpaidTotalInINR(undefined, rate)).total, null);
check("any static rate → total flagged approx", unpaidTotalInINR([{currency: "USD", amount: 1}, {currency: "GBP", amount: 1}], rate), {total: 208, approx: true});
check("bad amount → null", unpaidTotalInINR([{currency: "INR", amount: Number.NaN}], rate), null);

// Monthly avg (defect #2), the dashboard's formula: sum ÷ months in range.
const months = [
    {month: "2026-03", earnings: 999},   // previous FY
    {month: "2026-04", earnings: 100},
    {month: "2026-05", earnings: 300},
    {month: "2026-06", earnings: 200},
    {month: "2027-04", earnings: 777},   // next FY
];
check("FY average over in-range months only", monthlyAverage(months, "2026-04", "2027-03"), 200);
check("open-ended range = all months", monthlyAverage(months), (999 + 100 + 300 + 200 + 777) / 5);
check("no months in range → null (not ₹0)", monthlyAverage(months, "2030-04", "2031-03"), null);
check("missing data → null", monthlyAverage(undefined, "2026-04", "2027-03"), null);
check("a null month makes the average unknown, not pulled to ₹0 (ak-f9kg r2)",
    monthlyAverage([{month: "2026-04", earnings: 300}, {month: "2026-05", earnings: null as unknown as number}], "2026-04", "2027-03"), null);
check("junk earnings → unknown", monthlyAverage([{month: "2026-04", earnings: "abc" as unknown as number}], "2026-04", "2027-03"), null);
check("full-date month keys still in range (last FY month kept)",
    monthlyAverage([{month: "2026-04-01", earnings: 100}, {month: "2027-03-01", earnings: 300}], "2026-04", "2027-03"), 200);
check("a real 0 month still counts", monthlyAverage([{month: "2026-04", earnings: 0}, {month: "2026-05", earnings: 200}], "2026-04", "2027-03"), 100);
check("string earnings parsed", monthlyAverage([{month: "2026-04", earnings: "50" as unknown as number}], "2026-04", "2026-04"), 50);

// FY helpers.
check("toMonth from YYYY-MM-DD", toMonth("2026-04-01"), "2026-04");
check("toMonth junk → null", toMonth("April"), null);
check("FY in November", currentFyMonths(new Date(2026, 10, 24)), {start: "2026-04", end: "2027-03"});
check("FY in February belongs to previous April", currentFyMonths(new Date(2027, 1, 10)), {start: "2026-04", end: "2027-03"});
check("FY on 1 April starts a new FY", currentFyMonths(new Date(2027, 3, 1)), {start: "2027-04", end: "2028-03"});

// ak-nann: FY-to-date ▲/▼ basis — this FY's completed months vs the same
// months last FY; the current (partial) month is excluded from both sides.
const NOV24 = new Date(2026, 10, 24); // window Apr–Oct 2026 vs Apr–Oct 2025
const hist = [
    {month: "2025-04", earnings: 100}, {month: "2025-07", earnings: 100}, {month: "2025-10", earnings: 100},
    {month: "2025-11", earnings: 999}, // prior-year Nov: outside the window
    {month: "2026-04", earnings: 150}, {month: "2026-08", earnings: 192},
    {month: "2026-11", earnings: 5000}, // current partial month: excluded
];
const d = fyToDateDelta(hist, NOV24);
check("delta window = FY start .. last completed month", d && [d.fromMonth, d.toMonth], ["2026-04", "2026-10"]);
check("delta sums the windows", d && [d.current, d.prior], [342, 300]);
check("delta pct = (342-300)/300 = 14%", d && Math.round(d.pct), 14);
check("negative delta", Math.round(fyToDateDelta([{month: "2025-05", earnings: 200}, {month: "2026-05", earnings: 150}], NOV24)?.pct ?? 0), -25);
check("no prior-year rows → null (hidden)", fyToDateDelta([{month: "2026-05", earnings: 150}], NOV24), null);
check("prior sums to 0 → null", fyToDateDelta([{month: "2025-05", earnings: 0}, {month: "2026-05", earnings: 150}], NOV24), null);
check("in April (no completed FY month) → null", fyToDateDelta(hist, new Date(2027, 3, 15)), null);
check("in May compares April only",
    fyToDateDelta([{month: "2026-04", earnings: 100}, {month: "2027-04", earnings: 110}, {month: "2027-05", earnings: 9}], new Date(2027, 4, 2))?.prior, 100);
check("no data → null", fyToDateDelta(undefined, NOV24), null);

// ── ak-0wny: backend-authoritative unpaid INR ──
check("old payload (no unpaidTotalInr) → undefined", readBeUnpaidTotal(undefined), undefined);
check("non-contract object → undefined", readBeUnpaidTotal({foo: 1}), undefined);
const beOk = readBeUnpaidTotal({total: 155991.13, knownTotal: 155991.13, unconvertedCurrencies: [], approximate: false, rateVintage: null, rateAsOf: "2026-11-24T10:00:00Z"});
check("BE total consumed verbatim (not recomputed)", unpaidView(beOk, {total: 1, approx: true}).total, 155991.13);
check("BE exact → no ≈, source backend", [unpaidView(beOk, null).approx, unpaidView(beOk, null).source], [false, "backend"]);
const beApprox = readBeUnpaidTotal({total: 63000, knownTotal: 63000, unconvertedCurrencies: [], approximate: true, rateVintage: "2024-Q4", rateAsOf: null});
check("BE approximate → ≈ with the vintage", [unpaidView(beApprox, null).approx, unpaidView(beApprox, null).note], [true, "Approximate: fallback exchange rates (2024-Q4)"]);
const beUnknown = readBeUnpaidTotal({total: null, knownTotal: 5000, unconvertedCurrencies: ["XYZ"], approximate: false, rateVintage: null, rateAsOf: null});
check("BE unknown → total null ('—'), never the smaller knownTotal", unpaidView(beUnknown, {total: 9999, approx: false}).total, null);
check("BE unknown hint names the currency + known part", unpaidView(beUnknown, null).note, "Unknown: no exchange rate for XYZ (the rest comes to ₹5,000)");
check("BE nothing owed → 0 (not unknown)", unpaidView(readBeUnpaidTotal({total: 0, knownTotal: 0, unconvertedCurrencies: [], approximate: false, rateVintage: null, rateAsOf: null}), null).total, 0);
check("fallback to FE when BE absent", unpaidView(undefined, {total: 8800, approx: true}), {total: 8800, approx: true, note: "Approximate: live exchange rates unavailable", source: "frontend"});
check("FE unknown → null", unpaidView(undefined, null).total, null);
check("fallback: a null native amount → unknown, not 0", unpaidTotalInINR([{currency: "USD", amount: null}, {currency: "INR", amount: 100}], rate), null);
check("BE total non-numeric → treated as absent (fallback)", readBeUnpaidTotal({total: "abc"}), undefined);

check("delta: null month in this FY → no delta (no NaN %)",
    fyToDateDelta([{month: "2025-04", earnings: 100}, {month: "2026-04", earnings: null as unknown as number}], new Date(2026, 10, 24)), null);

if (failures > 0) {
    console.log(`\n${failures} freelanceMetrics check(s) FAILED`);
    process.exit(1);
}
console.log("\nAll freelanceMetrics checks passed");
