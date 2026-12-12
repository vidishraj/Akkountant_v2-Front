// Checks for utils/snapshotTrend.ts (ak-52lq). No test runner:
//   npx esbuild src/utils/snapshotTrend.check.ts --bundle --platform=node --format=esm \
//     --outfile=/tmp/snapshotTrend.check.mjs && node /tmp/snapshotTrend.check.mjs
// Synthetic values only.
import {aggregateSnapshotTrend, istDateDaysAgo, readSnapshotRows, type SnapshotRow} from "./snapshotTrend.ts";

let failures = 0;
const check = (label: string, actual: unknown, expected: unknown): void => {
    if (JSON.stringify(actual) === JSON.stringify(expected)) {
        console.log(`ok   ${label}`);
        return;
    }
    failures += 1;
    console.log(`FAIL ${label}: got ${JSON.stringify(actual)}, want ${JSON.stringify(expected)}`);
};
const r = (date: string, investmentType: string, currentValue: number, totalInvested = currentValue): SnapshotRow =>
    ({date, investmentType, currentValue, totalInvested});
const dates = (rows: SnapshotRow[], grace?: number) => aggregateSnapshotTrend(rows, grace).points.map((p) => p.date);

// ── reading the wire ──
check("wrapped {snapshots}", readSnapshotRows({snapshots: [
    {date: "2026-12-01", investmentType: "Stocks", totalInvested: 100, currentValue: 110, profit: 10, profitPercent: 10},
]}), [r("2026-12-01", "Stocks", 110, 100)]);
check("bare list + numeric strings", readSnapshotRows([{date: "2026-12-01T00:00:00", investmentType: "MF", totalInvested: "5", currentValue: "6.5"}]),
    [r("2026-12-01", "MF", 6.5, 5)]);
check("bad rows dropped", readSnapshotRows({snapshots: [
    {date: "12/01/2026", investmentType: "MF", totalInvested: 1, currentValue: 1},
    {date: "2026-12-01", totalInvested: 1, currentValue: 1},
    {date: "2026-12-01", investmentType: "MF", totalInvested: 1, currentValue: null},
    null, "x",
]}), []);
check("garbage body → []", [readSnapshotRows(null), readSnapshotRows({foo: 1}), readSnapshotRows("x")], [[], [], []]);

// ── summing across assets ──
const full = [
    r("2026-12-01", "Stocks", 100, 90), r("2026-12-01", "MF", 50, 40), r("2026-12-01", "EPF", 30, 30),
    r("2026-12-02", "Stocks", 101.1, 90), r("2026-12-02", "MF", 50.2, 40), r("2026-12-02", "EPF", 30, 30),
];
const t = aggregateSnapshotTrend(full);
check("value = Σ currentValue per day", t.points.map((p) => p.value), [180, 181.3]);
check("invested = Σ totalInvested per day", t.points.map((p) => p.invested), [160, 160]);
check("types listed", t.points[0].types, ["EPF", "MF", "Stocks"]);
check("rows out of order → dates sorted", dates([...full].reverse()), ["2026-12-01", "2026-12-02"]);
check("paise-safe sum (0.1 + 0.2)", aggregateSnapshotTrend([r("2026-12-01", "A", 0.1), r("2026-12-01", "B", 0.2)]).points[0].value, 0.3);

// ── a skipped (unpriced) asset never makes a fake dip ──
const skipped = [
    r("2026-12-01", "Stocks", 100), r("2026-12-01", "NPS", 50),
    r("2026-12-02", "Stocks", 100), // NPS skipped (unpriced) this day
    r("2026-12-03", "Stocks", 100), r("2026-12-03", "NPS", 50),
];
check("internal skip → day omitted", aggregateSnapshotTrend(skipped).omitted, ["2026-12-02"]);
check("internal skip → kept days only", dates(skipped), ["2026-12-01", "2026-12-03"]);

// ── assets bought later / sold earlier ──
const boughtLater = [
    r("2026-12-01", "Stocks", 100),
    r("2026-12-02", "Stocks", 100), r("2026-12-02", "Gold", 20),
];
check("asset bought later: earlier days still count", dates(boughtLater), ["2026-12-01", "2026-12-02"]);
const sold = [
    r("2026-12-01", "Stocks", 100), r("2026-12-01", "MF", 50),
    r("2026-12-02", "Stocks", 100),
    r("2026-12-10", "Stocks", 100),
];
check("asset gone > grace days: later days complete", dates(sold), ["2026-12-01", "2026-12-02", "2026-12-10"]);
const tailSkip = [
    r("2026-12-01", "Stocks", 100), r("2026-12-01", "MF", 50),
    r("2026-12-02", "Stocks", 100), r("2026-12-02", "MF", 50),
    r("2026-12-03", "Stocks", 100), // MF skipped on the newest day
];
check("newest day missing an asset (within grace) → omitted, no tail dip", dates(tailSkip), ["2026-12-01", "2026-12-02"]);
check("grace 0 → treated as sold", dates(tailSkip, 0), ["2026-12-01", "2026-12-02", "2026-12-03"]);
check("empty → empty", aggregateSnapshotTrend([]), {points: [], omitted: []});
check("duplicate (date,type) → last wins, not double", aggregateSnapshotTrend([r("2026-12-01", "MF", 5), r("2026-12-01", "MF", 7)]).points[0].value, 7);

// ── a ₹0 value with money invested is a failed price, not a crash ──
const zeroDay = [
    r("2026-12-01", "Stocks", 100, 90), r("2026-12-01", "EPF", 30, 30),
    r("2026-12-02", "Stocks", 0, 90), r("2026-12-02", "EPF", 30, 30),
    r("2026-12-03", "Stocks", 100, 90), r("2026-12-03", "EPF", 30, 30),
];
check("₹0 stocks row with invested > 0 → day omitted", aggregateSnapshotTrend(zeroDay).omitted, ["2026-12-02"]);
check("₹0 with nothing invested is a real 0 (kept)", dates([
    r("2026-12-01", "Stocks", 100), r("2026-12-01", "Gold", 0, 0),
]), ["2026-12-01"]);
check("a day of only failed prices doesn't make the series", aggregateSnapshotTrend([r("2026-12-05", "Stocks", 0, 9)]), {points: [], omitted: []});

// ── IST dateFrom ──
check("IST date: 20:00 UTC is next day in IST", istDateDaysAgo(0, new Date("2026-12-11T20:00:00Z")), "2026-12-12");
check("IST date: 90 days back", istDateDaysAgo(90, new Date("2026-12-12T06:00:00Z")), "2026-09-13");

if (failures > 0) {
    console.log(`\n${failures} snapshotTrend check(s) FAILED`);
    process.exit(1);
}
console.log("\nAll snapshotTrend checks passed");
