// Checks for utils/trendPaths.ts (ak-xaoh). No test runner:
//   npx esbuild src/utils/trendPaths.check.ts --bundle --platform=node --format=esm \
//     --outfile=node_modules/.cache/trendPaths.check.mjs && node node_modules/.cache/trendPaths.check.mjs
import {buildAssetPaths, buildTrendPaths, trendDateLabels} from "./trendPaths.ts";

let failures = 0;
const check = (label: string, actual: unknown, expected: unknown): void => {
    if (JSON.stringify(actual) === JSON.stringify(expected)) {
        console.log(`ok   ${label}`);
        return;
    }
    failures += 1;
    console.log(`FAIL ${label}: got ${JSON.stringify(actual)}, want ${JSON.stringify(expected)}`);
};
const xs = (path: string) => [...path.matchAll(/[ML]([\d.]+),/g)].map((m) => Number(m[1]));

check("fewer than 2 points → null / []", [buildTrendPaths([{date: "2026-01-01", value: 1}]), buildAssetPaths({A: [{date: "2026-01-01", value: 1}]}, "2026-01-01", "2026-01-01")], [null, []]);

// Time scale: 3 points at day 0, 1, 10 → x = 0, 60, 600 (not 0 / 300 / 600 by index).
const t = buildTrendPaths([
    {date: "2026-01-01", value: 10}, {date: "2026-01-02", value: 20}, {date: "2026-01-11", value: 30},
])!;
check("x is by date, not by index", xs(t.area).slice(1, 4), [0, 60, 600]);
check("a skipped day in 2026 is a dashed gap; the solid line stops", [t.line.split("M").length - 1, t.gaps.length > 0], [1, true]);

// Weekly era: Fridays a week apart are one solid line, no gaps.
const w = buildTrendPaths([
    {date: "2025-12-12", value: 1}, {date: "2025-12-19", value: 2}, {date: "2025-12-26", value: 3}, {date: "2026-01-01", value: 4},
])!;
check("weekly points + the seam into 2026: no gaps", [w.gaps, w.line.split("M").length - 1], ["", 1]);

// Labels carry the year on long spans only.
check("short span label", trendDateLabels("2026-11-01", "2026-12-01"), {startLabel: "1 Nov", endLabel: "1 Dec"});
check("long span label has the year", trendDateLabels("2020-01-03", "2026-12-01").startLabel.includes("2020"), true);

// Per-asset: each asset from its own first point; shared 0-based scale; largest latest first.
const a = buildAssetPaths({
    Stocks: [{date: "2025-12-19", value: 100}, {date: "2025-12-26", value: 100}, {date: "2026-01-01", value: 100}],
    MF: [{date: "2025-12-26", value: 50}, {date: "2026-01-01", value: 50}],
}, "2025-12-19", "2026-01-01");
check("one path per asset, largest latest value first", a.map((p) => p.type), ["Stocks", "MF"]);
check("MF line starts at its own first point (x of 2025-12-26)", xs(a[1].path)[0] > 0, true);
check("Stocks at the scale top (y = 10), MF at half height (y = 75)",
    [Number(a[0].path.split(",")[1].split(/[ML]/)[0]), Number(a[1].path.split(",")[1].split(/[ML]/)[0])], [10, 75]);
const broken = buildAssetPaths({
    A: [{date: "2026-01-01", value: 1}, {date: "2026-01-02", value: 1}, {date: "2026-01-05", value: 1}, {date: "2026-01-06", value: 1}],
    B: [{date: "2026-01-01", value: 2}, {date: "2026-01-02", value: 2}, {date: "2026-01-05", value: 2}, {date: "2026-01-06", value: 2}],
}, "2026-01-01", "2026-01-06");
check("an asset's line breaks across its own grid gap", broken.map((p) => p.path.split("M").length - 1), [2, 2]);

// Review m2: per-asset lines come from each asset's raw rows — B missing on
// 01-03 (the total omits that day) must not break A's line.
const raw = buildAssetPaths({
    A: [{date: "2026-01-01", value: 5}, {date: "2026-01-02", value: 5}, {date: "2026-01-03", value: 5}, {date: "2026-01-04", value: 5}],
    B: [{date: "2026-01-01", value: 2}, {date: "2026-01-02", value: 2}, {date: "2026-01-04", value: 2}],
}, "2026-01-01", "2026-01-04");
check("A stays one solid line through B's missing day (4 points)", [raw[0].type, raw[0].path.split("M").length - 1, xs(raw[0].path).length], ["A", 1, 4]);
check("B alone breaks at its own missing day: a 2-point line + a dot for the lone point",
    [raw[1].path.split("M").length - 1, raw[1].dots, raw[0].dots], [1, "M600.0,88.0L600.0,88.0", ""]);
check("rows outside [first, last] are clipped", xs(buildAssetPaths({A: [{date: "2025-12-31", value: 1}, {date: "2026-01-01", value: 1}, {date: "2026-01-02", value: 1}, {date: "2026-01-03", value: 1}]}, "2026-01-01", "2026-01-02")[0].path), [0, 600]);

// Review M1: late-starting asset. Stocks+EPF weekly to 2025-12-26 (1500), NPS
// rows start 2026-01-01 (2300). The line must NOT join 1500 → 2300; the
// point is a join marker instead, with no dashed connector either.
const late = buildTrendPaths([
    {date: "2025-12-12", value: 1500}, {date: "2025-12-19", value: 1500}, {date: "2025-12-26", value: 1500},
    {date: "2026-01-01", value: 2300, added: ["NPS"]}, {date: "2026-01-02", value: 2310}, {date: "2026-01-03", value: 2320},
])!;
const segs = late.line.split("M").filter(Boolean).map((p) => xs("M" + p));
check("two solid runs, none crossing the NPS start", segs.map((s) => s.length), [3, 3]);
check("run 1 ends before the NPS start, run 2 starts on it", [Math.max(...segs[0]) < late.joins[0].x, segs[1][0] === late.joins[0].x], [true, true]);
check("no dashed connector across a join", late.gaps, "");
check("join marker at 2026-01-01 naming NPS", late.joins.map((j) => [j.date, j.types]), [["2026-01-01", ["NPS"]]]);
check("area is split into two closed runs", late.area.split("Z").filter(Boolean).length, 2);
check("join x is on the time scale (600 * 20/22)", late.joins[0].x, Number((600 * 20 / 22).toFixed(1)));
check("an `added` on the first point is ignored (nothing to join from)",
    buildTrendPaths([{date: "2026-01-01", value: 1, added: ["A"]}, {date: "2026-01-02", value: 2}])!.joins, []);

// ak-8f1u: a run of ONE point draws a dot (zero-length round-capped subpath).
const newest = buildTrendPaths([
    {date: "2026-01-01", value: 100}, {date: "2026-01-02", value: 100}, {date: "2026-01-03", value: 180, added: ["NPS"]},
])!;
check("new asset on the latest day: that point is a dot (x 600), not missing",
    [newest.dots.startsWith("M600.0,"), newest.dots.split("L")[0] === "M" + newest.dots.split("L")[1], newest.line.split("M").length - 1], [true, true, 1]);
check("multi-point runs make no dots", late.dots, "");
const lone = buildAssetPaths({A: [{date: "2026-01-01", value: 5}, {date: "2026-01-02", value: 5}], N: [{date: "2026-01-02", value: 5}]}, "2026-01-01", "2026-01-02");
check("an asset with one point in range is kept, as a dot", lone.map((p) => [p.type, p.path === "", p.dots.startsWith("M600.0,")]), [["A", false, false], ["N", true, true]]);

if (failures > 0) {
    console.log(`\n${failures} trendPaths check(s) FAILED`);
    process.exit(1);
}
console.log("\nAll trendPaths checks passed");
