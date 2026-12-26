// Checks for ak-8z99: the PPF "Monthly interest accrual" footer reconciles to
// the Total interest tile through a "Yearly rounding adjustment" line. Pure
// helper + a synthetic model of the BE's PPF table (PPFService, ak-eufv 2 dp)
// + static checks on EPGHome; no test runner:
//   npx esbuild src/utils/epgInterestReconcile.check.ts --bundle --platform=node --format=esm \
//     --packages=external --outfile=node_modules/.cache/epgInterestReconcile.check.mjs && node node_modules/.cache/epgInterestReconcile.check.mjs
import {readFileSync} from "node:fs";
import {interestReconciliation, sumRowsOrNull, toPaise} from "./epgTotals.ts";

let failures = 0;
const check = (label: string, actual: unknown, expected: unknown): void => {
    if (JSON.stringify(actual) === JSON.stringify(expected)) {
        console.log(`ok   ${label}`);
        return;
    }
    failures += 1;
    console.log(`FAIL ${label}: got ${JSON.stringify(actual)}, want ${JSON.stringify(expected)}`);
};

// ── helper ──
check("rounding up: footer + adjustment = tile", interestReconciliation(1000.1, 1000.57), {adjustment: 0.47, total: 1000.57});
check("rounding down: a negative adjustment", interestReconciliation(500.4, 500), {adjustment: -0.4, total: 500});
check("already equal: adjustment 0 (the line is hidden)", interestReconciliation(321.5, 321.5), {adjustment: 0, total: 321.5});
check("unknown rows or tile: no line, never a guess", [interestReconciliation(null, 10), interestReconciliation(10, null), interestReconciliation(NaN, 10)], [
    {adjustment: null, total: null}, {adjustment: null, total: null}, {adjustment: null, total: null}]);
check("float-safe (paise): 0.1 + 0.2 rows vs a 0.30 tile", interestReconciliation(0.1 + 0.2, 0.3), {adjustment: 0, total: 0.3});

// ── synthetic BE model (PPFService.calculateTransactionTable + ak-eufv) ──
// Monthly interest = balance × rate/1200; netProfit accumulates it; each March
// the year's interest is rounded to the rupee (half up), the step is added to
// netProfit only, and the rounded amount is credited to the balance. ak-eufv
// then rounds each row and netProfit to 2 dp (half up). Synthetic figures.
const halfUp = (x: number, dp: number): number => {
    const f = 10 ** dp;
    return Math.sign(x) * Math.round(Math.abs(x) * f + 1e-9) / f;
};
function modelPpf(deposits: Record<number, number>, months: number, rate: number) {
    let balance = 0, credit = 0, running = 0, net = 0, steps = 0;
    const rows: {interest: number}[] = [];
    for (let m = 0; m < months; m += 1) {
        balance += credit; credit = 0;
        balance += deposits[m] ?? 0;
        const interest = balance * (rate / 1200);
        net += interest; running += interest;
        if (m % 12 === 11) { // March
            const rounded = halfUp(running, 0);
            net += rounded - running; steps += rounded - running;
            credit = rounded; running = 0;
        }
        rows.push({interest: halfUp(interest, 2)});
    }
    return {rows, netProfit: halfUp(net, 2), steps};
}
const scenarios: [string, Record<number, number>, number, number][] = [
    ["3 years, yearly deposits", {0: 150000, 12: 150000, 24: 150000}, 36, 7.1],
    ["mid-year start + top-ups, part year", {3: 50000, 7: 12345.67, 15: 99999.99, 27: 500}, 31, 7.1],
    ["one deposit, many years", {0: 1000}, 15 * 12, 7.9],
];
for (const [name, dep, months, rate] of scenarios) {
    const {rows, netProfit, steps} = modelPpf(dep, months, rate);
    const rowsTotal = sumRowsOrNull(rows, (r) => r.interest);
    const {adjustment, total} = interestReconciliation(rowsTotal, netProfit);
    check(`${name}: footer + adjustment = Total interest tile, to the paisa`,
        rowsTotal !== null && adjustment !== null && toPaise(rowsTotal) + toPaise(adjustment) === toPaise(netProfit) && total === netProfit, true);
    // The line is the yearly rounding steps, plus at most ½ paisa per row from
    // rounding each row to 2 dp (and ½ paisa on netProfit).
    check(`${name}: the adjustment is the March rounding steps (± row rounding)`,
        adjustment !== null && Math.abs(adjustment - steps) <= (rows.length + 1) * 0.005 + 1e-9, true);
}
{
    const {rows, netProfit} = modelPpf({0: 150000, 12: 150000}, 30, 7.1);
    check("model sanity: without the line the footer misses the tile", toPaise(sumRowsOrNull(rows, (r) => r.interest) ?? 0) !== toPaise(netProfit), true);
}

// ── EPGHome wiring ──
const epg = readFileSync("src/components/EPGHomeComponent/EPGHome.tsx", "utf8");
check("EPGHome: reconciles against the tile's own value (metricsInfo.totalInterest)",
    /interestReconciliation\(\s*accrualInterestTotal,\s*metricsInfo\?\.type === "interest" \? metricsInfo\.totalInterest : null,\s*\)/.test(epg), true);
check("EPGHome: the line shows only when non-zero and known",
    epg.includes("accrualReconcile.adjustment !== null && accrualReconcile.adjustment !== 0 && accrualReconcile.total !== null"), true);
check("EPGHome: adjustment + total go through the masking formatters (Hide amounts)",
    epg.includes("{signedMoney(accrualReconcile.adjustment)}") && epg.includes("₹{formatCurrency(accrualReconcile.total)}"), true);
// ak-0qxb: not only the yearly round-off (it also carries each row's paise), so not "Yearly …".
check("EPGHome: labelled as the rounding difference", epg.includes("Rounding difference{\" \"}") && !epg.includes("Yearly rounding adjustment"), true);
check("EPGHome: the hint names both parts (yearly round-off + per-month paise)",
    /title="[^"]*yearly round-off[^"]*half a paisa per month[^"]*"/.test(epg), true);
check("EPGHome: the months footer still sums exactly the rows", epg.includes("const accrualInterestTotal = sumRowsOrNull(listState, (r) => r.interest);"), true);
check("EPGHome: the tile is netProfit (epgInterestTiles)", readFileSync("src/utils/epgHero.ts", "utf8").includes("totalInterest: num(s.netProfit),"), true);

if (failures > 0) {
    console.log(`\n${failures} epgInterestReconcile check(s) FAILED`);
    process.exit(1);
}
console.log("\nAll epgInterestReconcile checks passed");
