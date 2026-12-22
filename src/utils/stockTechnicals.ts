/**
 * ak-0baa: Stocks "Technicals" from the stored NSE daily candles (BE ak-fvaj D).
 *
 *   GET /investments/stock/<symbol>/indicators
 *     → {as_of, candles_used, week52: {high, high_date, low, low_date} | null,
 *        sma: {"20","50","200"}, ema: {"20"}, rsi14, returns_pct: {"1m","3m","1y"},
 *        avg_volume_20, last: {date, open, high, low, close, volume} | null,
 *        adjusted: true, adjusted_note, security_code}
 *   GET /investments/stock/<symbol>/candles?range=90d|1y|730d
 *     → {candles: [{date, open, high, low, close, volume}], adjusted: true, as_of}
 *
 * Every indicator is null without enough history (never 0) — shown as "—",
 * never as a price. Prices are split/bonus ADJUSTED (not comparable to the
 * buy price). An unknown symbol is 200 with empty data (soft-fail).
 *
 * The live feed's open/close/high/low are 0 when the market is closed or the
 * feed has nothing (ak-amhf). Those cells then fall back to the newest stored
 * candle (`last`) and say which session it is; a value is never invented.
 */

export interface StockIndicators {
    asOf: string | null;
    candlesUsed: number;
    week52: {high: number; highDate: string; low: number; lowDate: string} | null;
    sma: {"20": number | null; "50": number | null; "200": number | null};
    ema20: number | null;
    rsi14: number | null;
    returnsPct: {"1m": number | null; "3m": number | null; "1y": number | null};
    avgVolume20: number | null;
    last: {date: string; open: number | null; high: number | null; low: number | null; close: number | null; volume: number | null} | null;
}

export interface StockCandle {
    date: string;
    open: number;
    high: number;
    low: number;
    close: number;
    volume: number;
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const obj = (v: unknown): Record<string, unknown> | null =>
    typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
/** A finite number or null — never coerces a missing value to 0. */
const num = (v: unknown): number | null => {
    if (v === null || v === undefined || v === "" || typeof v === "boolean") return null;
    const n = typeof v === "number" ? v : typeof v === "string" ? Number(v) : NaN;
    return Number.isFinite(n) ? n : null;
};
/** A positive price, else null (a 0 / negative price is "not reported"). */
const price = (v: unknown): number | null => {
    const n = num(v);
    return n !== null && n > 0 ? n : null;
};
/**
 * A real calendar date (YYYY-MM-DD) or null. Review m2: shape alone isn't
 * enough ("2026-13-45" / "2026-02-30") — it must parse and round-trip, so a
 * date formatter downstream can never throw.
 */
export const validDate = (v: unknown): string | null => {
    if (typeof v !== "string") return null;
    const d = v.slice(0, 10);
    if (!DATE_RE.test(d)) return null;
    const t = Date.parse(`${d}T00:00:00Z`);
    return Number.isFinite(t) && new Date(t).toISOString().slice(0, 10) === d ? d : null;
};
const date = validDate;

/**
 * Validated indicators, or null for a body that isn't the contract (review
 * m5: a 200 without a numeric `candles_used` is malformed → "couldn't be
 * loaded", not "no history").
 */
export function readIndicators(body: unknown): StockIndicators | null {
    const b = obj(body);
    if (!b || num(b.candles_used) === null) return null;
    const w = obj(b.week52);
    const wHigh = price(w?.high);
    const wLow = price(w?.low);
    const wHighDate = date(w?.high_date);
    const wLowDate = date(w?.low_date);
    const sma = obj(b.sma);
    const ema = obj(b.ema);
    const ret = obj(b.returns_pct);
    const last = obj(b.last);
    const lastDate = date(last?.date);
    const rsi = num(b.rsi14);
    return {
        asOf: date(b.as_of),
        candlesUsed: Math.max(0, Math.trunc(num(b.candles_used) ?? 0)),
        week52: wHigh !== null && wLow !== null && wHighDate && wLowDate
            ? {high: wHigh, highDate: wHighDate, low: wLow, lowDate: wLowDate}
            : null,
        sma: {"20": price(sma?.["20"]), "50": price(sma?.["50"]), "200": price(sma?.["200"])},
        ema20: price(ema?.["20"]),
        rsi14: rsi !== null && rsi >= 0 && rsi <= 100 ? rsi : null,
        returnsPct: {"1m": num(ret?.["1m"]), "3m": num(ret?.["3m"]), "1y": num(ret?.["1y"])},
        avgVolume20: (() => {
            const v = num(b.avg_volume_20);
            return v !== null && v >= 0 ? v : null;
        })(),
        last: lastDate
            ? {
                date: lastDate,
                open: price(last?.open),
                high: price(last?.high),
                low: price(last?.low),
                close: price(last?.close),
                volume: num(last?.volume),
            }
            : null,
    };
}

/**
 * Validated candles, date-sorted; a row with a missing / non-positive close is
 * dropped, and a repeated date keeps the last row (review m1). Null for a body
 * without a `candles` array (review m5: malformed → "couldn't be loaded").
 */
export function readCandles(body: unknown): StockCandle[] | null {
    const raw = obj(body)?.candles;
    if (!Array.isArray(raw)) return null;
    const byDate = new Map<string, StockCandle>();
    for (const r of raw) {
        const o = obj(r);
        const d = date(o?.date);
        const close = price(o?.close);
        if (!d || close === null) continue;
        byDate.set(d, {
            date: d,
            open: price(o?.open) ?? close,
            high: price(o?.high) ?? close,
            low: price(o?.low) ?? close,
            close,
            volume: Math.max(0, num(o?.volume) ?? 0),
        });
    }
    return [...byDate.values()].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
}

export interface TechRow {
    k: string;
    v: string;
    missing: boolean;
    /** Small caption under the value (e.g. the date of a 52-week high). */
    sub?: string;
}

export interface TechFormatters {
    /** ₹ price, or the mask when amounts are hidden. Gets a positive number. */
    price: (n: number) => string;
    /** "12 Dec 2026" from YYYY-MM-DD. */
    date: (d: string) => string;
}

const DASH = "—";
/** Signed percent; review m3: rounds first, so −0.001 is "0.00%", never "−0.00%". */
const pct = (n: number): string => {
    const r = Math.round(n * 100) / 100;
    return `${r > 0 ? "+" : r < 0 ? "−" : ""}${Math.abs(r).toFixed(2)}%`;
};

/**
 * The four session cells. Live feed value when it is a real price; else the
 * newest stored candle's (flagged so the panel names its session); else "—".
 */
export function sessionRows(
    live: {open: unknown; close: unknown; dayHigh: unknown; dayLow: unknown},
    ind: StockIndicators | null,
    fmt: TechFormatters,
): {rows: TechRow[]; fromCandle: string | null} {
    const cells: [string, unknown, keyof NonNullable<StockIndicators["last"]>][] = [
        ["Open", live.open, "open"],
        ["Close", live.close, "close"],
        ["Day High", live.dayHigh, "high"],
        ["Day Low", live.dayLow, "low"],
    ];
    const anyLive = cells.some(([, v]) => price(v) !== null);
    // All-or-nothing: never mix a live open with a stored close from another session.
    const useCandle = !anyLive && ind?.last ? ind.last : null;
    // Review M1: a fallback value is labelled AT the cell with its session.
    const sub = useCandle ? `Last session · ${fmt.date(useCandle.date)}` : undefined;
    const rows: TechRow[] = cells.map(([k, v, key]) => {
        const n = useCandle ? (useCandle[key] as number | null) : price(v);
        return n === null ? {k, v: DASH, missing: true} : {k, v: fmt.price(n), missing: false, ...(sub ? {sub} : {})};
    });
    return {rows, fromCandle: useCandle && rows.some((r) => !r.missing) ? useCandle.date : null};
}

/** Indicator cells (prices via `fmt.price`; RSI / returns / volume are not amounts). */
export function indicatorRows(ind: StockIndicators | null, fmt: TechFormatters): TechRow[] {
    const p = (n: number | null): Pick<TechRow, "v" | "missing"> =>
        n === null ? {v: DASH, missing: true} : {v: fmt.price(n), missing: false};
    const r = (n: number | null): Pick<TechRow, "v" | "missing"> =>
        n === null ? {v: DASH, missing: true} : {v: pct(n), missing: false};
    const w = ind?.week52 ?? null;
    return [
        {k: "52W High", ...p(w?.high ?? null), ...(w ? {sub: fmt.date(w.highDate)} : {})},
        {k: "52W Low", ...p(w?.low ?? null), ...(w ? {sub: fmt.date(w.lowDate)} : {})},
        {k: "SMA 50", ...p(ind?.sma["50"] ?? null)},
        {k: "SMA 200", ...p(ind?.sma["200"] ?? null)},
        {k: "EMA 20", ...p(ind?.ema20 ?? null)},
        {
            k: "RSI 14",
            ...(ind?.rsi14 == null ? {v: DASH, missing: true} : {v: ind.rsi14.toFixed(1), missing: false}),
        },
        {k: "Return 1M", ...r(ind?.returnsPct["1m"] ?? null)},
        {k: "Return 3M", ...r(ind?.returnsPct["3m"] ?? null)},
        {k: "Return 1Y", ...r(ind?.returnsPct["1y"] ?? null)},
        {
            k: "Avg Volume (20d)",
            ...(ind?.avgVolume20 == null
                ? {v: DASH, missing: true}
                : {v: Math.round(ind.avgVolume20).toLocaleString("en-IN"), missing: false}),
        },
    ];
}

/** Chart ranges → the BE `range` param (BE clamps to 730 days). */
export const CANDLE_RANGES: {label: string; range: string}[] = [
    {label: "3M", range: "90d"},
    {label: "1Y", range: "1y"},
    {label: "2Y", range: "730d"},
];

export interface ClosePath {
    line: string;
    area: string;
    min: number;
    max: number;
    first: string;
    last: string;
}

/**
 * Close-price line on a TIME scale (trading days skip weekends/holidays; the
 * x spacing follows the calendar). Null with fewer than 2 candles.
 */
export function buildClosePath(candles: StockCandle[], width = 600, height = 120): ClosePath | null {
    if (candles.length < 2) return null;
    const ms = (d: string) => Date.parse(`${d}T00:00:00Z`);
    const t0 = ms(candles[0].date);
    const span = ms(candles[candles.length - 1].date) - t0 || 1;
    const closes = candles.map((c) => c.close);
    const min = Math.min(...closes);
    const max = Math.max(...closes);
    const spread = max - min || 1;
    const pts = candles.map((c) => {
        const x = (((ms(c.date) - t0) / span) * width).toFixed(1);
        const y = (height - 6 - ((c.close - min) / spread) * (height - 12)).toFixed(1);
        return `${x},${y}`;
    });
    const line = "M" + pts.join("L");
    const area = `M0.0,${height}L${pts.join("L")}L${width.toFixed(1)},${height}Z`;
    return {line, area, min, max, first: candles[0].date, last: candles[candles.length - 1].date};
}
