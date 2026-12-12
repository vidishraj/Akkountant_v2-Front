// Checks for utils/snapshotTrend.ts (ak-52lq). No test runner:
//   npx esbuild src/utils/snapshotTrend.check.ts --bundle --platform=node --format=esm \
//     --outfile=/tmp/snapshotTrend.check.mjs && node /tmp/snapshotTrend.check.mjs
// Synthetic values only.
import {
    aggregateSnapshotTrend,
    heldSnapshotTypes,
    istDateDaysAgo,
    readSnapshotRows,
    type SnapshotRow,
    type TrendOptions,
} from "./snapshotTrend.ts";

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
const dates = (rows: SnapshotRow[], opts?: TrendOptions) => aggregateSnapshotTrend(rows, opts).points.map((p) => p.date);
const held = (...t: string[]) => new Set(t);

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
check("asset NOT held now (live) → sold after its last row; later days complete",
    dates(sold, {held: held("Stocks")}), ["2026-12-01", "2026-12-02", "2026-12-10"]);
check("held set unknown → every seen asset counts as held (gaps, never a drop)",
    dates(sold, {held: null}), ["2026-12-01"]);

// ── review M1 probe: a HELD asset skipped for days must never drop the total ──
const skipRun = [
    r("2026-12-01", "Stocks", 100), r("2026-12-01", "MF", 1000),
    r("2026-12-02", "Stocks", 100), r("2026-12-02", "MF", 1000),
    r("2026-12-03", "Stocks", 100), // MF unpriced → task skipped it, 4 days running
    r("2026-12-04", "Stocks", 100),
    r("2026-12-05", "Stocks", 100),
    r("2026-12-06", "Stocks", 100),
];
const probe = aggregateSnapshotTrend(skipRun, {held: held("Stocks", "MF")});
check("M1 probe: held MF skipped 4 days → those days omitted (was 1100 → 100)",
    [probe.points.map((p) => [p.date, p.value]), probe.omitted],
    [[["2026-12-01", 1100], ["2026-12-02", 1100]], ["2026-12-03", "2026-12-04", "2026-12-05", "2026-12-06"]]);
check("M1 probe: no point is ever below the full total", probe.points.every((p) => p.value === 1100), true);

// ── review M1, left edge: lead-in rows make a held asset count from the window start ──
const leftEdge = [
    r("2026-11-20", "Stocks", 100), r("2026-11-20", "MF", 1000), // lead-in (before the window)
    r("2026-12-01", "Stocks", 100), // window starts 12-01; MF's first-day row is missing
    r("2026-12-02", "Stocks", 100), r("2026-12-02", "MF", 1000),
];
const le = aggregateSnapshotTrend(leftEdge, {held: held("Stocks", "MF"), windowStart: "2026-12-01"});
check("left edge: missing first-day row is a gap, not 'not yet bought'", [le.points.map((p) => [p.date, p.value]), le.omitted],
    [[["2026-12-02", 1100]], ["2026-12-01"]]);
check("left edge: lead-in points are not shown", le.points.some((p) => p.date < "2026-12-01"), false);
const tailSkip = [
    r("2026-12-01", "Stocks", 100), r("2026-12-01", "MF", 50),
    r("2026-12-02", "Stocks", 100), r("2026-12-02", "MF", 50),
    r("2026-12-03", "Stocks", 100), // MF skipped on the newest day
];
check("right edge: newest day missing a held asset → omitted, no tail dip",
    dates(tailSkip, {held: held("Stocks", "MF")}), ["2026-12-01", "2026-12-02"]);

// ── held set from the live summaries ──
const sums = {
    stocks: {totalValue: 900}, mf: {totalValue: 0}, nps: {totalValue: 10},
    epf: {deposits: [{}], net: 5}, ppf: {deposits: [], net: 0}, gold: {deposits: [{}], net: 12},
};
check("held from summaries", [...(heldSnapshotTypes(sums, () => true) ?? [])].sort(), ["EPF", "Gold", "NPS", "Stocks"]);
// ak-2lqk: a fully withdrawn / sold EPF/PPF/Gold keeps its deposits but net ≤ 0.
const heldOf = (epg: Record<string, unknown>) =>
    [...(heldSnapshotTypes({...sums, epf: {deposits: [], net: 0}, gold: {deposits: [], net: 0}, ppf: epg}, () => true) ?? [])].includes("PPF");
check("closed (deposits, net 0) → not held", heldOf({deposits: [{}], net: 0}), false);
check("closed (deposits, net < 0) → not held", heldOf({deposits: [{}], net: -5}), false);
check("open (deposits, net > 0) → held", heldOf({deposits: [{}], net: "1200.50"}), true);
check("net unreadable with deposits → held (conservative)", [heldOf({deposits: [{}]}), heldOf({deposits: [{}], net: "n/a"})], [true, true]);
check("no deposits → not held, whatever the net", heldOf({deposits: [], net: 99}), false);
check("any summary not loaded → null (unknown)", heldSnapshotTypes(sums, (k) => k !== "gold"), null);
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
