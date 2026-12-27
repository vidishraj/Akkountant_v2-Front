// Checks for utils/snapshotTrend.ts (ak-52lq). No test runner:
//   npx esbuild src/utils/snapshotTrend.check.ts --bundle --platform=node --format=esm \
//     --outfile=/tmp/snapshotTrend.check.mjs && node /tmp/snapshotTrend.check.mjs
// Synthetic values only.
import {
    aggregateSnapshotTrend,
    DAILY_SNAPSHOTS_FROM,
    expectedStepDays,
    heldSnapshotTypes,
    isTrendGap,
    istDateDaysAgo,
    readSnapshotRows,
    daysBetween,
    istDateYearsAgo,
    trendRangeStart,
    TREND_ALL_DAYS,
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
// ak-peem: a positive net with an empty / missing deposits list is still held.
check("no deposits but net > 0 → held", [heldOf({deposits: [], net: 99}), heldOf({net: "1200.50"}), heldOf({deposits: null, net: 1})], [true, true, true]);
check("no deposits and net ≤ 0 → not held", [heldOf({deposits: [], net: 0}), heldOf({deposits: [], net: -5}), heldOf({deposits: []})], [false, false, false]);
check("no deposits and net unreadable → not held (nothing says it's open)", [heldOf({deposits: [], net: "n/a"}), heldOf({deposits: [], net: null}), heldOf({})], [false, false, false]);
check("any summary not loaded → null (unknown)", heldSnapshotTypes(sums, (k) => k !== "gold"), null);
check("empty → empty", aggregateSnapshotTrend([]), {points: [], omitted: [], series: {}});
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
check("a day of only failed prices doesn't make the series", aggregateSnapshotTrend([r("2026-12-05", "Stocks", 0, 9)]), {points: [], omitted: [], series: {}});

// ── IST dateFrom ──
check("IST date: 20:00 UTC is next day in IST", istDateDaysAgo(0, new Date("2026-12-11T20:00:00Z")), "2026-12-12");
check("IST date: 90 days back", istDateDaysAgo(90, new Date("2026-12-12T06:00:00Z")), "2026-09-13");

// ── ak-xaoh: long history (weekly before 2026, daily after) ──
// Weekly Fridays across the seam, then daily. MF starts mid-range (2023-01-06).
const longRows: SnapshotRow[] = [];
const fridays = ["2022-12-23", "2022-12-30", "2023-01-06", "2023-01-13", "2025-12-26"];
const dailies = ["2026-01-01", "2026-01-02", "2026-01-03"];
for (const d of [...fridays, ...dailies]) {
    longRows.push(r(d, "Stocks", 1000.25, 900), r(d, "EPF", 500.1, 500));
    if (d >= "2023-01-06") longRows.push(r(d, "MF", 300.05, 250));
}
const long = aggregateSnapshotTrend(longRows, {held: held("Stocks", "EPF", "MF")});
check("mid-range asset: days before it existed are KEPT (sum of assets that existed)",
    long.points.filter((p) => p.date < "2023-01-06").map((p) => [p.date, p.value, p.types]),
    [["2022-12-23", 1500.35, ["EPF", "Stocks"]], ["2022-12-30", 1500.35, ["EPF", "Stocks"]]]);
check("mid-range asset: it contributes from its first snapshot",
    long.points.filter((p) => p.date >= "2023-01-06").every((p) => p.value === 1800.4 && p.types.length === 3), true);
check("nothing omitted across the weekly → daily seam", long.omitted, []);
check("weekly points stay weekly (no daily interpolation before 2026)",
    long.points.filter((p) => p.date < DAILY_SNAPSHOTS_FROM).map((p) => p.date), fridays);
const sumCents = (bt: Record<string, number>) => Object.values(bt).reduce((a, v) => a + Math.round(v * 100), 0);
check("total = Σ that day's asset values exactly (in paise), every point",
    long.points.every((p) => sumCents(p.byType) === Math.round(p.value * 100)), true);
check("byType carries each asset's value", [long.points[0].byType.Stocks, long.points[0].byType.EPF], [1000.25, 500.1]);
// An asset missing INSIDE its own life is still a left-out day (never a fake dip).
const hole = aggregateSnapshotTrend([
    r("2023-01-06", "Stocks", 100), r("2023-01-06", "MF", 50),
    r("2023-01-13", "Stocks", 100),
    r("2023-01-20", "Stocks", 100), r("2023-01-20", "MF", 50),
], {held: held("Stocks", "MF")});
check("a held asset's missing week inside its range → day omitted", [hole.points.map((p) => p.date), hole.omitted],
    [["2023-01-06", "2023-01-20"], ["2023-01-13"]]);

// Review m1: each asset rounded to paise once; the total is their sum (no 1-paisa drift).
const half = aggregateSnapshotTrend([r("2026-12-01", "A", 0.005), r("2026-12-01", "B", 0.005)]).points[0];
check("value = Σ rounded byType (0.01 + 0.01 = 0.02, not round(0.01) = 0.01)", [half.byType, half.value], [{A: 0.01, B: 0.01}, 0.02]);

// ── Review M1: a late-starting asset is a change of composition, marked ──
// Stocks + EPF weekly to 2025-12-26 (1500); NPS rows only from 2026-01-01.
const lateRows: SnapshotRow[] = [];
for (const d of ["2025-12-12", "2025-12-19", "2025-12-26", "2026-01-01", "2026-01-02"]) {
    lateRows.push(r(d, "Stocks", 1000), r(d, "EPF", 500));
    if (d >= "2026-01-01") lateRows.push(r(d, "NPS", 800));
}
const late = aggregateSnapshotTrend(lateRows, {held: held("Stocks", "EPF", "NPS")});
check("late start: totals still Σ of the assets present (1500 → 2300)", late.points.map((p) => p.value), [1500, 1500, 1500, 2300, 2300]);
check("late start: NPS marked `added` on its first point only", late.points.map((p) => p.added), [[], [], [], ["NPS"], []]);
check("late start: nothing omitted", late.omitted, []);
check("late start: mark cleared when the window starts on/after it (no step inside the window)",
    aggregateSnapshotTrend(lateRows, {held: held("Stocks", "EPF", "NPS"), windowStart: "2026-01-01"}).points.map((p) => p.added), [[], []]);
check("late start: mark kept when the window starts before it",
    aggregateSnapshotTrend(lateRows, {held: held("Stocks", "EPF", "NPS"), windowStart: "2025-12-19"}).points.map((p) => p.added), [[], [], ["NPS"], []]);
// First row on a day that is omitted (EPF missing) → the mark moves to the first KEPT point with it.
const lateOmit = aggregateSnapshotTrend([
    r("2026-01-01", "Stocks", 10), r("2026-01-01", "EPF", 5),
    r("2026-01-02", "Stocks", 10), r("2026-01-02", "NPS", 8),
    r("2026-01-03", "Stocks", 10), r("2026-01-03", "EPF", 5), r("2026-01-03", "NPS", 8),
], {held: held("Stocks", "EPF", "NPS")});
check("late start on an omitted day: marked on the first kept point that has it",
    [lateOmit.omitted, lateOmit.points.map((p) => [p.date, p.added])], [["2026-01-02"], [["2026-01-01", []], ["2026-01-03", ["NPS"]]]]);
check("mid-range MF (2023) is marked once", long.points.filter((p) => p.added.length).map((p) => [p.date, p.added]), [["2023-01-06", ["MF"]]]);

// ── Review m2: per-asset series from the raw rows ──
check("series keeps an asset's day even when the total omits it (another asset missing)",
    hole.series.Stocks.map((p) => p.date), ["2023-01-06", "2023-01-13", "2023-01-20"]);
check("series drops ₹0-with-invested rows (failed price)", aggregateSnapshotTrend(zeroDay).series.Stocks.map((p) => p.date), ["2026-12-01", "2026-12-03"]);
check("series is windowed like points",
    aggregateSnapshotTrend(lateRows, {windowStart: "2026-01-01"}).series, {
        Stocks: [{date: "2026-01-01", value: 1000}, {date: "2026-01-02", value: 1000}],
        EPF: [{date: "2026-01-01", value: 500}, {date: "2026-01-02", value: 500}],
        NPS: [{date: "2026-01-01", value: 800}, {date: "2026-01-02", value: 800}],
    });

// ── ak-8f1u: calendar-exact range starts (IST day strings) ──
const noonIst = new Date("2026-12-22T06:30:00Z"); // 12:00 IST
check("3Y = same calendar day 3 years back (not 3×365 days)", istDateYearsAgo(3, noonIst), "2023-12-22");
check("5Y crosses leap days and still lands on the calendar day", istDateYearsAgo(5, noonIst), "2021-12-22");
check("29 Feb → 28 Feb in a non-leap target year", istDateYearsAgo(1, new Date("2028-02-29T06:30:00Z")), "2027-02-28");
check("years use the IST date (20:00 UTC 31 Dec is 1 Jan IST)", istDateYearsAgo(1, new Date("2026-12-31T20:00:00Z")), "2026-01-01");
check("range starts: 90D days, 3Y calendar, All empty",
    [trendRangeStart({days: 90}, noonIst), trendRangeStart({days: 1095, years: 3}, noonIst), trendRangeStart({days: TREND_ALL_DAYS}, noonIst)],
    ["2026-09-23", "2023-12-22", ""]);
check("3 calendar years back here is 1096 days (one leap day), not 1095", daysBetween(istDateYearsAgo(3, noonIst), "2026-12-22"), 1096);

// Grid spacing + gap rule.
check("expected step: 7 before 2026, 1 after", [expectedStepDays("2025-12-26"), expectedStepDays("2026-01-01")], [7, 1]);
check("weekly → weekly is not a gap; a skipped Friday is",
    [isTrendGap("2023-01-06", "2023-01-13"), isTrendGap("2023-01-06", "2023-01-20")], [false, true]);
check("seam: last Friday of 2025 → 2026-01-01 is not a gap", isTrendGap("2025-12-26", "2026-01-01"), false);
check("daily era: next day ok, a skipped day is a gap",
    [isTrendGap("2026-01-01", "2026-01-02"), isTrendGap("2026-01-01", "2026-01-03")], [false, true]);

if (failures > 0) {
    console.log(`\n${failures} snapshotTrend check(s) FAILED`);
    process.exit(1);
}
console.log("\nAll snapshotTrend checks passed");
