// Checks for utils/stockTechnicals.ts (ak-0baa). No test runner:
//   npx esbuild src/utils/stockTechnicals.check.ts --bundle --platform=node --format=esm \
//     --outfile=/tmp/stockTechnicals.check.mjs && node /tmp/stockTechnicals.check.mjs
// Synthetic values only.
import {
    buildClosePath,
    indicatorRows,
    readCandles,
    readIndicators,
    sessionRows,
    validDate,
    type TechFormatters,
} from "./stockTechnicals.ts";

let failures = 0;
const check = (label: string, actual: unknown, expected: unknown): void => {
    if (JSON.stringify(actual) === JSON.stringify(expected)) {
        console.log(`ok   ${label}`);
        return;
    }
    failures += 1;
    console.log(`FAIL ${label}: got ${JSON.stringify(actual)}, want ${JSON.stringify(expected)}`);
};
const fmt: TechFormatters = {price: (n) => `₹${n.toFixed(2)}`, date: (d) => d};
const masked: TechFormatters = {price: () => "₹••••", date: (d) => d};

// ── the BE contract (utils/indicators.compute + service extras) ──
const full = {
    as_of: "2026-12-19", candles_used: 260,
    week52: {high: 1520.5, high_date: "2026-07-01", low: 1101.25, low_date: "2026-01-12"},
    sma: {"20": 1400.1, "50": 1390, "200": 1300.55}, ema: {"20": 1402.2}, rsi14: 61.234,
    returns_pct: {"1m": 2.5, "3m": -4.1, "1y": 0}, avg_volume_20: 1234567.8,
    last: {date: "2026-12-19", open: 1410, high: 1425.5, low: 1401, close: 1419.95, volume: 900000},
    adjusted: true, adjusted_note: "split/bonus adjusted; not comparable to buy price", security_code: "ABC",
};
const ind = readIndicators(full)!;
check("reads the full contract", [ind.asOf, ind.candlesUsed, ind.week52, ind.sma, ind.ema20, ind.rsi14, ind.returnsPct, ind.avgVolume20, ind.last],
    ["2026-12-19", 260, {high: 1520.5, highDate: "2026-07-01", low: 1101.25, lowDate: "2026-01-12"},
        {"20": 1400.1, "50": 1390, "200": 1300.55}, 1402.2, 61.234, {"1m": 2.5, "3m": -4.1, "1y": 0}, 1234567.8,
        {date: "2026-12-19", open: 1410, high: 1425.5, low: 1401, close: 1419.95, volume: 900000}]);

// Short history: the BE sends nulls (never 0) — they stay null, shown as "—".
const short = readIndicators({
    as_of: "2026-12-19", candles_used: 5, week52: null, sma: {"20": null, "50": null, "200": null}, ema: {"20": null},
    rsi14: null, returns_pct: {"1m": null, "3m": null, "1y": null}, avg_volume_20: null,
    last: {date: "2026-12-19", open: 10, high: 11, low: 9, close: 10.5, volume: 7},
})!;
check("nulls stay null (no 0 prices)", [short.week52, short.sma, short.ema20, short.rsi14, short.returnsPct, short.avgVolume20],
    [null, {"20": null, "50": null, "200": null}, null, null, {"1m": null, "3m": null, "1y": null}, null]);
check("a 0 / negative price is not a price", readIndicators({candles_used: 9, sma: {"50": 0, "200": -3}, ema: {"20": "0"}})!.sma, {"20": null, "50": null, "200": null});
check("a flat 0% return is a real value (kept)", ind.returnsPct["1y"], 0);
check("RSI outside 0-100 is dropped", readIndicators({candles_used: 9, rsi14: 140})!.rsi14, null);
check("half a week52 block → null", readIndicators({candles_used: 9, week52: {high: 5, high_date: "2026-01-01"}})!.week52, null);
check("unknown symbol body (empty compute) → all empty, no crash", readIndicators({as_of: null, candles_used: 0, last: null}),
    {asOf: null, candlesUsed: 0, week52: null, sma: {"20": null, "50": null, "200": null}, ema20: null, rsi14: null,
        returnsPct: {"1m": null, "3m": null, "1y": null}, avgVolume20: null, last: null});
check("non-object body → null", [readIndicators(null), readIndicators([1]), readIndicators("x")], [null, null, null]);
check("review m5: a 200 without candles_used is malformed → null ('couldn't be loaded')",
    [readIndicators({}), readIndicators({error: "x"}), readIndicators({candles_used: "n/a"})], [null, null, null]);

// ── candles ──
check("candles: validated, sorted, bad rows dropped", readCandles({candles: [
    {date: "2026-12-02", open: 2, high: 3, low: 1, close: 2.5, volume: 10},
    {date: "2026-12-01", open: 1, high: 2, low: 1, close: 1.5, volume: "5"},
    {date: "bad", close: 1}, {date: "2026-12-03", close: 0}, {date: "2026-12-04"}, null,
]}), [
    {date: "2026-12-01", open: 1, high: 2, low: 1, close: 1.5, volume: 5},
    {date: "2026-12-02", open: 2, high: 3, low: 1, close: 2.5, volume: 10},
]);
check("review m5: malformed candles body → null ('couldn't be loaded')", [readCandles(null), readCandles({candles: "x"}), readCandles({})], [null, null, null]);
check("unknown symbol ({candles: []}) → [] (no history, not an error)", readCandles({candles: [], adjusted: true, as_of: null}), []);
check("review m1: a repeated date keeps the last row, once", readCandles({candles: [
    {date: "2026-12-01", close: 1}, {date: "2026-12-02", close: 2}, {date: "2026-12-01", close: 3},
]})!.map((c) => [c.date, c.close]), [["2026-12-01", 3], ["2026-12-02", 2]]);

// Review m2: dates must be real calendar dates, not just the shape.
check("validDate: real dates pass (incl. a datetime prefix, 29 Feb 2028)",
    [validDate("2026-12-01"), validDate("2026-12-01T10:00:00"), validDate("2028-02-29")], ["2026-12-01", "2026-12-01", "2028-02-29"]);
check("validDate: impossible dates → null", [validDate("2026-13-45"), validDate("2026-02-30"), validDate("2027-02-29"), validDate(20261201)], [null, null, null, null]);
check("an impossible date in a candle row drops the row; in week52 drops the block; in last drops last",
    [readCandles({candles: [{date: "2026-02-30", close: 1}]}), readIndicators({candles_used: 1, week52: {high: 2, high_date: "2026-13-01", low: 1, low_date: "2026-01-01"}, last: {date: "2026-00-10", close: 1}})!.week52,
        readIndicators({candles_used: 1, last: {date: "2026-00-10", close: 1}})!.last], [[], null, null]);

// ── session cells: live first, else the stored last session, never mixed ──
const liveOk = sessionRows({open: 100, close: 101, dayHigh: 102, dayLow: 99}, ind, fmt);
check("live feed values win", [liveOk.rows.map((r) => r.v), liveOk.fromCandle], [["₹100.00", "₹101.00", "₹102.00", "₹99.00"], null]);
const closed = sessionRows({open: 0, close: "0.00", dayHigh: 0, dayLow: null}, ind, fmt);
check("feed all 0 → the stored last session, named",
    [closed.rows.map((r) => [r.k, r.v]), closed.fromCandle],
    [[["Open", "₹1410.00"], ["Close", "₹1419.95"], ["Day High", "₹1425.50"], ["Day Low", "₹1401.00"]], "2026-12-19"]);
check("review M1: each fallback cell is labelled with its session AT the cell",
    closed.rows.map((r) => r.sub), Array(4).fill("Last session · 2026-12-19"));
check("live cells carry no session label", liveOk.rows.map((r) => r.sub ?? null), [null, null, null, null]);
const holey = sessionRows({open: 0, close: 0, dayHigh: 0, dayLow: 0},
    readIndicators({candles_used: 1, last: {date: "2026-12-19", open: null, high: 5, low: 4, close: 4.5}}), fmt);
check("a stored-session cell with no value stays — and unlabelled", holey.rows.map((r) => [r.v, r.sub ?? null]),
    [["—", null], ["₹4.50", "Last session · 2026-12-19"], ["₹5.00", "Last session · 2026-12-19"], ["₹4.00", "Last session · 2026-12-19"]]);
const partial = sessionRows({open: 100, close: 0, dayHigh: 0, dayLow: 0}, ind, fmt);
check("partial live feed is NOT topped up from another session", [partial.rows.map((r) => r.v), partial.fromCandle],
    [["₹100.00", "—", "—", "—"], null]);
const none = sessionRows({open: 0, close: 0, dayHigh: 0, dayLow: 0}, null, fmt);
check("no feed, no candles → all —", [none.rows.every((r) => r.missing && r.v === "—"), none.fromCandle], [true, null]);
check("masked amounts → session prices masked", sessionRows({open: 0, close: 0, dayHigh: 0, dayLow: 0}, ind, masked).rows.map((r) => r.v),
    ["₹••••", "₹••••", "₹••••", "₹••••"]);

// ── indicator cells ──
const rows = indicatorRows(ind, fmt);
check("indicator cells", rows.map((r) => [r.k, r.v]), [
    ["52W High", "₹1520.50"], ["52W Low", "₹1101.25"], ["SMA 50", "₹1390.00"], ["SMA 200", "₹1300.55"], ["EMA 20", "₹1402.20"],
    ["RSI 14", "61.2"], ["Return 1M", "+2.50%"], ["Return 3M", "−4.10%"], ["Return 1Y", "0.00%"], ["Avg Volume (20d)", "12,34,568"],
]);
check("review m3: a tiny negative return is 0.00%, not −0.00%; rounding sets the sign",
    indicatorRows(readIndicators({candles_used: 9, returns_pct: {"1m": -0.001, "3m": 0.004, "1y": -0.006}}), fmt).slice(6, 9).map((r) => r.v),
    ["0.00%", "0.00%", "−0.01%"]);
check("52W cells carry their dates", [rows[0].sub, rows[1].sub], ["2026-07-01", "2026-01-12"]);
check("short history → every indicator —", indicatorRows(short, fmt).every((r) => r.missing && r.v === "—" && !r.sub), true);
check("not loaded (null) → every indicator —", indicatorRows(null, fmt).every((r) => r.missing), true);
check("masked: prices masked; RSI / returns / volume are not amounts",
    indicatorRows(ind, masked).map((r) => r.v),
    ["₹••••", "₹••••", "₹••••", "₹••••", "₹••••", "61.2", "+2.50%", "−4.10%", "0.00%", "12,34,568"]);

// ── close chart ──
const c = (date: string, close: number) => ({date, open: close, high: close, low: close, close, volume: 0});
check("fewer than 2 candles → null", buildClosePath([c("2026-12-01", 1)]), null);
const p = buildClosePath([c("2026-12-01", 10), c("2026-12-02", 20), c("2026-12-11", 15)])!;
const xs = [...p.line.matchAll(/[ML]([\d.]+),/g)].map((m) => Number(m[1]));
check("x on a time scale (0 / 60 / 600), not by index", xs, [0, 60, 600]);
check("min / max / dates", [p.min, p.max, p.first, p.last], [10, 20, "2026-12-01", "2026-12-11"]);
check("max close at the top (y 6), min at the bottom (y 114)",
    [...p.line.matchAll(/,([\d.]+)/g)].map((m) => Number(m[1])), [114, 6, 60]);

if (failures > 0) {
    console.log(`\n${failures} stockTechnicals check(s) FAILED`);
    process.exit(1);
}
console.log("\nAll stockTechnicals checks passed");
