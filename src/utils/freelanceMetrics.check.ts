// Checks for utils/freelanceMetrics.ts (ak-f9kg). No test runner; run:
//   npx esbuild src/utils/freelanceMetrics.check.ts --bundle --platform=node \
//     --format=esm --outfile=node_modules/.cache/freelanceMetrics.check.mjs \
//     && node node_modules/.cache/freelanceMetrics.check.mjs
// Synthetic amounts only.
import {readFileSync} from "node:fs";
import {currentFyMonths, dashboardEarningsTile, homeFyReceived, isoDayLabel, monthsElapsedInclusive, monthlyAverage, readBeUnpaidTotal, readFyToDateYoy, toMonth, unpaidTotalInINR, unpaidView, yoyText, yoyTitle, yoyTone} from "./freelanceMetrics.ts";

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

// ── ak-2bns (BE ak-qhtj v2): Home ▲/▼ reads fyToDateYoy verbatim ──
const YOY = {fyStart: "2026-04-01", cutoff: "2026-12-25", earnings: 342000, priorFyStart: "2025-04-01", priorCutoff: "2025-12-25",
    priorEarnings: 300000, changePct: 14, basis: "received_in_window", undatedPayments: 0, priorUndatedPayments: 1, note: null};
const y = readFyToDateYoy(YOY);
check("yoy: changePct used verbatim (not recomputed from earnings)", readFyToDateYoy({...YOY, changePct: 99.99})?.pct, 99.99);
check("yoy: window bounds kept", y && [y.fyStart, y.cutoff, y.priorFyStart, y.priorCutoff], ["2026-04-01", "2026-12-25", "2025-04-01", "2025-12-25"]);
check("yoy: changePct null (prior 0) → pct null, still shown", readFyToDateYoy({...YOY, changePct: null})?.pct, null);
check("yoy: absent (old BE / omitted on error) → hidden", readFyToDateYoy(undefined), null);
check("yoy: malformed dates → hidden", readFyToDateYoy({...YOY, cutoff: "25/12/2026"}), null);
check("yoy: string changePct → no comparison, not a parse", readFyToDateYoy({...YOY, changePct: "14"})?.pct, null);
check("yoy: note kept when present", readFyToDateYoy({...YOY, note: " 2 payments have no date. "})?.note, "2 payments have no date.");
check("yoy: blank note → null", readFyToDateYoy({...YOY, note: "  "})?.note, null);
check("yoyText ▲ whole % from 10", yoyText(14.49), "▲ 14%");
check("yoyText ▼ one decimal under 10", yoyText(-3.44), "▼ 3.4%");
check("yoyText small change isn't 0%", yoyText(0.4), "▲ 0.4%");
check("yoyText 0 → 0% (flat, no arrow)", yoyText(0), "0%");
check("yoyText null → —", yoyText(null), "—");
check("isoDayLabel no timezone shift", isoDayLabel("2026-04-01"), "1 Apr 2026");
check("yoyTitle names both totals, both windows + basis", y && yoyTitle(y), "Received ₹3,42,000 (1 Apr 2026 to 25 Dec 2026) vs ₹3,00,000 (1 Apr 2025 to 25 Dec 2025): payments received in each window, whatever FY the invoice is from");
check("yoyTitle totals go through the caller's formatter (Hide amounts)", y && yoyTitle(y, () => "₹ ••••"), "Received ₹ •••• (1 Apr 2026 to 25 Dec 2026) vs ₹ •••• (1 Apr 2025 to 25 Dec 2025): payments received in each window, whatever FY the invoice is from");
check("yoyTitle unknown total → —", /Received — \(/.test(yoyTitle(readFyToDateYoy({...YOY, earnings: null, changePct: null})!)), true);
check("yoy: totals read verbatim", y && [y.earnings, y.priorEarnings], [342000, 300000]);
// Review m1/m2: ONE basis on the Home FY tile only with basis "received_in_window".
const OLD = {...YOY, basis: "received_by_cutoff"};
const yOld = readFyToDateYoy(OLD)!;
check("basis read verbatim", [y?.basis, yOld.basis, readFyToDateYoy({...YOY, basis: undefined})?.basis], ["received_in_window", "received_by_cutoff", null]);
check("received_in_window: headline = earnings, received label, avg = earnings / 9 months (Apr..Dec)", homeFyReceived(y, 999999),
    {value: 342000, label: "Freelance received · this FY", received: true, monthlyAvg: 38000});
check("received_in_window, earnings unknown → headline + avg null", homeFyReceived(readFyToDateYoy({...YOY, earnings: null, changePct: null}), 999999),
    {value: null, label: "Freelance received · this FY", received: true, monthlyAvg: null});
check("received_by_cutoff (older BE c1b3aa8) → fyEarnings, paid label, caller's avg", homeFyReceived(yOld, 120000),
    {value: 120000, label: "Freelance paid · this FY", received: false, monthlyAvg: null});
check("no basis → paid", homeFyReceived(readFyToDateYoy({...YOY, basis: undefined}), 120000).label, "Freelance paid · this FY");
check("no fyToDateYoy (older BE) → fyEarnings, paid", homeFyReceived(readFyToDateYoy(undefined), 120000),
    {value: 120000, label: "Freelance paid · this FY", received: false, monthlyAvg: null});
check("older BE, fyEarnings missing → null", homeFyReceived(null, undefined).value, null);
check("received_by_cutoff tooltip keeps the old wording, no totals", yoyTitle(yOld),
    "Received 1 Apr 2026 to 25 Dec 2026 vs 1 Apr 2025 to 25 Dec 2025 (payments received by each cut-off, on invoices issued in that window)");
check("months elapsed incl. this month", [monthsElapsedInclusive("2026-04-01", "2026-04-01"), monthsElapsedInclusive("2026-04-01", "2027-03-31"), monthsElapsedInclusive("2026-04-01", "2026-03-01")], [1, 12, null]);
check("yoyTitle explains no comparison", /No comparison/.test(yoyTitle(readFyToDateYoy({...YOY, changePct: null})!)), true);
// Review m1: why changePct is null comes from earnings / priorEarnings.
const noPrior = readFyToDateYoy({...YOY, priorEarnings: 0, changePct: null})!;
const unkPrior = readFyToDateYoy({...YOY, priorEarnings: null, changePct: null})!;
const unkNow = readFyToDateYoy({...YOY, earnings: null, changePct: null})!;
check("m1: priorEarnings 0 → no_prior", noPrior.noComparison, "no_prior");
check("m1: priorEarnings null → unknown_total", unkPrior.noComparison, "unknown_total");
check("m1: earnings null → unknown_total", unkNow.noComparison, "unknown_total");
check("m1: a number pct → no reason", y?.noComparison, null);
check("m1: no_prior tooltip says nothing received", /nothing received in last FY's window/.test(yoyTitle(noPrior)), true);
check("m1: unknown_total tooltip says a total is unknown (not 'nothing received')",
    /a total is unknown/.test(yoyTitle(unkPrior)) && !/nothing received/.test(yoyTitle(unkPrior)), true);
// Review n1: under |0.05| → "0%", no arrow, neutral.
check("n1: 0.04 → 0%", yoyText(0.04), "0%");
check("n1: -0.049 → 0% (no ▼)", yoyText(-0.049), "0%");
check("n1: 0.05 → ▲ 0.1% (rounds up at the edge)", yoyText(0.05), "▲ 0.1%");
check("n1: tone flat under 0.05, gain/loss above, none for null", [yoyTone(0.04), yoyTone(-0.01), yoyTone(0.05), yoyTone(-2), yoyTone(null)], ["flat", "flat", "gain", "loss", "none"]);
// Static: Home binds the BE field and never estimates from the 12-month list.
const home = readFileSync("src/pages/Home/Home.tsx", "utf8");
check("Home reads fyToDateYoy through readFyToDateYoy", /readFyToDateYoy\(freelance\?\.fyToDateYoy\)/.test(home), true);
check("Home no longer computes a delta from earningsByMonth", /fyToDateDelta|earningsByMonth\)[^;]*pct/.test(home), false);
check("Home shows the BE note (masked under Hide amounts)", /fyYoy\?\.note[\s\S]{0,200}maskAmountsInText\(fyYoy\.note/.test(home), true);
check("fyToDateDelta removed from utils", /fyToDateDelta/.test(readFileSync("src/utils/freelanceMetrics.ts", "utf8")), false);
check("Home headline goes through homeFyReceived", /homeFyReceived\(fyYoy, freelance\?\.fyEarnings\)/.test(home), true);
check("Home tooltip totals use the Hide-aware formatter", /yoyTitle\(fyYoy, \(n\) => moneyOrUnknown\(n, false\)\)/.test(home), true);
check("Home monthly avg: from the headline on the received basis, else by invoice month", /fyReceived\.received\s*\? <>Monthly avg \{moneyOrUnknown\(fyReceived\.monthlyAvg\)\} \(incl\. this month\)<\/>\s*: <>Monthly avg \{moneyOrUnknown\(fyMonthlyAvg\)\} by invoice month \(incl\. this month\)<\/>/.test(home), true);
check("n1: Home colours only gain/loss", /yoyTone\(fyYoy\.pct\) === "gain" \|\| yoyTone\(fyYoy\.pct\) === "loss"/.test(home), true);

// ── ak-38wg: Freelance dashboard earnings tile (Overseer: FY headline = money received) ──
const T = {suffix: "this FY", allTime: false, fyEarnings: 120000, totalEarnings: 900000, rangeSum: 118000, rangeMonthlyAvg: 13111.11, rangePartial: false};
check("this FY, received_in_window → received figure, label, avg incl. this month, no invoice-month trend", dashboardEarningsTile({...T, preset: "currentFY", yoy: y}),
    {label: "Received · this FY", value: 342000, partial: false, monthlyAvg: 38000, avgNote: " (incl. this month)", showTrend: false});
check("this FY = the same headline value as Home (one helper)", dashboardEarningsTile({...T, preset: "currentFY", yoy: y}).value, homeFyReceived(y, 120000).value);
check("this FY, received total unknown → '—', never the invoice-month sum", dashboardEarningsTile({...T, preset: "currentFY", yoy: readFyToDateYoy({...YOY, earnings: null, changePct: null})}).value, null);
check("this FY, older basis → BE fyEarnings labelled by invoice date, not re-summed", dashboardEarningsTile({...T, preset: "currentFY", yoy: yOld}),
    {label: "Paid earnings · this FY · by invoice date", value: 120000, partial: false, monthlyAvg: 13111.11, avgNote: "", showTrend: true});
check("this FY, no fyToDateYoy → fyEarnings by invoice date", dashboardEarningsTile({...T, preset: "currentFY", yoy: null}).label, "Paid earnings · this FY · by invoice date");
check("this FY, very old BE (no fyEarnings) → month sum, keeps its partial flag", dashboardEarningsTile({...T, preset: "currentFY", yoy: null, fyEarnings: undefined, rangePartial: true}),
    {label: "Paid earnings · this FY · by invoice date", value: 118000, partial: true, monthlyAvg: 13111.11, avgNote: "", showTrend: true});
check("other range → month sum labelled by invoice month (even with a received yoy)", dashboardEarningsTile({...T, preset: "last3Months", suffix: "3 months", yoy: y}),
    {label: "Paid earnings · 3 months · by invoice month", value: 118000, partial: false, monthlyAvg: 13111.11, avgNote: "", showTrend: true});
check("prev FY older than the data → ≥ kept", dashboardEarningsTile({...T, preset: "previousFY", suffix: "prev FY", yoy: y, rangePartial: true}).partial, true);
check("all time → totalEarnings, no basis suffix", dashboardEarningsTile({...T, preset: "allTime", suffix: "all time", allTime: true, yoy: y}),
    {label: "Paid earnings · all time", value: 900000, partial: false, monthlyAvg: 13111.11, avgNote: "", showTrend: true});
const dash = readFileSync("src/components/FreelanceDashboard/FreelanceDashboard.tsx", "utf8");
check("dashboard tile goes through dashboardEarningsTile with the BE yoy", /dashboardEarningsTile\(\{[\s\S]{0,200}yoy: readFyToDateYoy\(dashboardData\.fyToDateYoy\)/.test(dash) && !/paidInRange/.test(dash), true);
check("dashboard renders the tile's label, value ('—' when unknown), avg note and trend gate", ["{tile.label}", "tile.value === null ? \"—\" : formatBaseCurrency(tile.value)", "{tile.avgNote}", "tile.showTrend && monthlyTrend !== null"].every((t) => dash.includes(t)), true);
check("CA PDF line says what it prints (issue-date basis), no 'by payment date'", dash.includes("Total received on invoices issued this FY (INR): ") && !/by payment date/.test(dash), true);
check("chart title names its basis", dash.includes("Monthly Paid Earnings by invoice month (INR)"), true);

// ── ak-0wny: backend-authoritative unpaid INR ──
check("old payload (no unpaidTotalInr) → undefined", readBeUnpaidTotal(undefined), undefined);
check("non-contract object → undefined", readBeUnpaidTotal({foo: 1}), undefined);
// ak-hpnu: Number("") / Number(false) are 0 — a blank or boolean total is no total.
check("ak-hpnu: total '' → undefined (not 0)", readBeUnpaidTotal({total: ""}), undefined);
check("ak-hpnu: total '  ' → undefined", readBeUnpaidTotal({total: "  "}), undefined);
check("ak-hpnu: total false → undefined", readBeUnpaidTotal({total: false}), undefined);
check("ak-hpnu: numeric string total still reads", readBeUnpaidTotal({total: "1200.5"})?.total, 1200.5);
check("ak-hpnu: null total stays unknown", readBeUnpaidTotal({total: null})?.total, null);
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
check("no Avg Invoice Value tile (all-time money over a project count, range-blind)", /avgInvoiceValue|>Avg Invoice Value</.test(dash), false);

if (failures > 0) {
    console.log(`\n${failures} freelanceMetrics check(s) FAILED`);
    process.exit(1);
}
console.log("\nAll freelanceMetrics checks passed");
