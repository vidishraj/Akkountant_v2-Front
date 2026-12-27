// ak-52lq: all-asset portfolio trend from GET /fetchInvestmentSnapshots.
//
// The BE (InvestmentService.getInvestmentSnapshots) returns one row per
// (date, investmentType), written nightly by InvestmentSnapshotTask:
//   {snapshots: [{date: "YYYY-MM-DD", investmentType, totalInvested,
//                 currentValue, profit, profitPercent}, ...]}
// A type is SKIPPED on a day it couldn't be priced (ak-0qi7), so summing
// whatever rows a date has would draw a fake dip. Same rule as the old
// stocks chart (constant composition, never filled in): a date is kept only
// when every asset held around it has a row; otherwise the day is omitted
// and the chart draws a dashed gap across it.
//
// Which assets must have a row on day d (ak-52lq review M1 — never infer
// "sold" or "not yet bought" from missing rows, which the task skips while
// an asset is unpriced):
//  - HELD NOW (from the live summaries): expected from its first row in the
//    fetched range through the newest date. Callers fetch a lead-in before
//    the window so a gap at the window's left edge isn't read as "not yet
//    bought"; missing tail rows make gaps, never a lower total.
//  - NOT held now: expected between its first and last row (sold after).
//  - held set UNKNOWN (summaries not loaded): every type is treated as held
//    (gaps rather than a possible fake drop).
//
// ak-xaoh: so an asset contributes from its OWN first snapshot — the total on
// a date before an asset existed is the sum of the assets that did (no day is
// dropped for an asset that hadn't started). The backfill (BE ak-8kp4) writes
// WEEKLY rows (Fridays) before 2026-01-01 and DAILY rows after; points stay on
// those dates (never interpolated to daily) and `byType` carries each asset's
// value on a kept date so a per-asset view adds up to the total exactly.
//
// ak-xaoh review M1: an asset whose snapshots START mid-series (e.g. the NPS
// backfill begins 2026-01-01 though NPS was held earlier) would make the
// total jump. `added` lists the assets that first appear on a point, so the
// Total chart breaks its line there and marks it ("<asset> added from here")
// instead of joining across a change of composition. `series` carries every
// asset's own priced rows (not limited to the kept total days) for the
// per-asset view.

import type {PortfolioTrendPoint} from "../services/wealthDigestNormalizers.ts";

export interface SnapshotRow {
    date: string;
    investmentType: string;
    totalInvested: number;
    currentValue: number;
}

export interface AllAssetTrendPoint extends PortfolioTrendPoint {
    /** Σ totalInvested over the same rows (₹). */
    invested: number;
    /** Asset types summed into this point, sorted. */
    types: string[];
    /** ak-xaoh: currentValue per asset type on this date (₹, 2dp); value = Σ byType exactly. */
    byType: Record<string, number>;
    /**
     * ak-xaoh review M1: asset types first seen on this point (absent from every
     * earlier kept point). Empty on the first point. The total must not be joined
     * across such a point — the step is a change of composition, not a gain.
     */
    added: string[];
}

export interface AssetSeriesPoint {
    date: string;
    value: number;
}

export interface AllAssetTrend {
    points: AllAssetTrendPoint[];
    /** Dates that had rows but were left out (an asset missing that day). */
    omitted: string[];
    /**
     * ak-xaoh review m2: each asset's own priced rows (₹0-with-invested rows
     * dropped), date-sorted, windowed like `points` — NOT limited to the days
     * kept for the total, so one asset's missing day doesn't drop the others.
     */
    series: Record<string, AssetSeriesPoint[]>;
}

/** Days fetched before the visible window so its left edge has history. */
export const TREND_LEAD_IN_DAYS = 31;

/** ak-xaoh: `days` value meaning "the whole recorded history" (no dateFrom). */
export const TREND_ALL_DAYS = 0;

/** ak-xaoh: snapshot rows before this date are weekly (BE ak-8kp4 backfill), daily from it. */
export const DAILY_SNAPSHOTS_FROM = "2026-01-01";

/**
 * ak-xaoh: the grid spacing expected after a point on `date` — 7 days in the
 * weekly era (incl. the step into the daily era), else 1. A wider step between
 * two kept points is a gap (a day was left out), drawn dashed.
 */
export const expectedStepDays = (date: string): number => (date < DAILY_SNAPSHOTS_FROM ? 7 : 1);

/** ak-xaoh: true when consecutive points `a` → `b` skip at least one expected grid date. */
export function isTrendGap(a: string, b: string): boolean {
    return dayNo(b) - dayNo(a) > expectedStepDays(a);
}

export interface TrendOptions {
    /** Snapshot investmentTypes held now (live summaries); null = unknown → all held. */
    held?: ReadonlySet<string> | null;
    /** First visible date (YYYY-MM-DD); earlier points are lead-in only. */
    windowStart?: string;
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const round2 = (n: number): number => Math.round(n * 100) / 100;
function dayNo(d: string): number {
    return Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10)) / 86_400_000;
}
const num = (v: unknown): number | null => {
    const n = typeof v === "number" ? v : typeof v === "string" && v.trim() !== "" ? Number(v) : NaN;
    return Number.isFinite(n) ? n : null;
};

/** Validated rows from the response body (bare list or {snapshots}). Bad rows are dropped. */
export function readSnapshotRows(body: unknown): SnapshotRow[] {
    const raw = Array.isArray(body)
        ? body
        : Array.isArray((body as {snapshots?: unknown})?.snapshots)
            ? (body as {snapshots: unknown[]}).snapshots
            : [];
    const out: SnapshotRow[] = [];
    for (const r of raw) {
        if (typeof r !== "object" || r === null) continue;
        const o = r as Record<string, unknown>;
        const date = typeof o.date === "string" ? o.date.slice(0, 10) : "";
        const type = typeof o.investmentType === "string" ? o.investmentType : "";
        const value = num(o.currentValue);
        const invested = num(o.totalInvested);
        if (!DATE_RE.test(date) || !type || value === null || invested === null) continue;
        out.push({date, investmentType: type, currentValue: value, totalInvested: invested});
    }
    return out;
}

/** ₹0 (or less) current value against a positive invested amount. */
export const isUnpricedRow = (r: SnapshotRow): boolean => r.currentValue <= 0 && r.totalInvested > 0;

export function aggregateSnapshotTrend(rows: SnapshotRow[], opts: TrendOptions = {}): AllAssetTrend {
    const held = opts.held ?? null;
    // date → type → row (a duplicate (date, type) keeps the last one; the BE has a unique key on it).
    const byDate = new Map<string, Map<string, SnapshotRow>>();
    const first = new Map<string, number>();
    const last = new Map<string, number>();
    for (const r of rows) {
        let m = byDate.get(r.date);
        if (!m) byDate.set(r.date, (m = new Map()));
        // A ₹0 value with money invested is a failed price (older rows were
        // stored that way before ak-0qi7; seen in prod): treat the asset as
        // missing that day so the day is omitted, never drawn as a crash.
        if (isUnpricedRow(r)) m.delete(r.investmentType);
        else m.set(r.investmentType, r);
        const d = dayNo(r.date);
        first.set(r.investmentType, Math.min(first.get(r.investmentType) ?? d, d));
        last.set(r.investmentType, Math.max(last.get(r.investmentType) ?? d, d));
    }
    const dates = [...byDate.keys()].filter((d) => byDate.get(d)!.size > 0).sort();
    if (dates.length === 0) return {points: [], omitted: [], series: {}};
    const w = opts.windowStart ?? "";
    const series: Record<string, AssetSeriesPoint[]> = {};
    for (const date of dates) {
        if (date < w) continue;
        for (const [type, r] of byDate.get(date)!) {
            (series[type] ??= []).push({date, value: round2(r.currentValue)});
        }
    }
    const newest = dayNo(dates[dates.length - 1]);

    const points: AllAssetTrendPoint[] = [];
    const omitted: string[] = [];
    const seen = new Set<string>();
    for (const date of dates) {
        const d = dayNo(date);
        const have = byDate.get(date)!;
        let complete = true;
        for (const [type, f] of first) {
            const l = last.get(type)!;
            const heldUntil = held === null || held.has(type) ? newest : l;
            if (f <= d && d <= heldUntil && !have.has(type)) {
                complete = false;
                break;
            }
        }
        if (!complete) {
            omitted.push(date);
            continue;
        }
        // Review m1: each asset's value is rounded to paise ONCE; the total is
        // the sum of those (the final round2 only clears float noise — a sum of
        // 2dp amounts is itself 2dp), so value = Σ byType exactly.
        let value = 0;
        let invested = 0;
        const byType: Record<string, number> = {};
        for (const [type, r] of have) {
            byType[type] = round2(r.currentValue);
            value += byType[type];
            invested += round2(r.totalInvested);
        }
        const types = [...have.keys()].sort();
        const added = points.length === 0 ? [] : types.filter((t) => !seen.has(t));
        for (const t of types) seen.add(t);
        points.push({date, value: round2(value), invested: round2(invested), types, byType, added});
    }
    if (w) {
        // A first appearance before the window is history, not a step inside it.
        const vis = points.filter((p) => p.date >= w);
        if (vis.length && vis[0].added.length) vis[0] = {...vis[0], added: []};
        return {points: vis, omitted: omitted.filter((d) => d >= w), series};
    }
    return {points, omitted, series};
}

/** YYYY-MM-DD in IST, `daysBack` days before `now`. */
export function istDateDaysAgo(daysBack: number, now: Date = new Date()): string {
    const ist = new Date(now.getTime() + 330 * 60_000 - daysBack * 86_400_000);
    return ist.toISOString().slice(0, 10);
}

/**
 * ak-8f1u: YYYY-MM-DD in IST, `years` calendar years before `now` (not
 * 365-day years). 29 Feb with no 29 Feb in the target year → 28 Feb.
 */
export function istDateYearsAgo(years: number, now: Date = new Date()): string {
    const today = istDateDaysAgo(0, now);
    const y = +today.slice(0, 4) - years;
    const m = +today.slice(5, 7);
    const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
    const d = Math.min(+today.slice(8, 10), lastDay);
    return `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

/**
 * ak-8f1u: first visible date (YYYY-MM-DD, IST) for a range chip — calendar
 * years when `years` is set, else `days` calendar days; "" for the whole
 * history. Compare against point dates as strings (both IST day strings).
 */
export function trendRangeStart(range: {days: number; years?: number}, now: Date = new Date()): string {
    if (range.days === TREND_ALL_DAYS) return "";
    return range.years ? istDateYearsAgo(range.years, now) : istDateDaysAgo(range.days, now);
}

/** Whole days from `a` to `b` (YYYY-MM-DD). */
export const daysBetween = (a: string, b: string): number => dayNo(b) - dayNo(a);

/** Shared copy for the trend charts (landing, digest). */
// ak-71dv: design wording (Akkountant Redesign.dc.html Investments / Digest).
export const TREND_GAP_NOTE = "Dashed breaks = omitted days (incomplete prices), never filled in";
/** Investments landing (design R:115). */
export const TREND_EMPTY_HINT =
    "One snapshot is taken each day. The line appears once two complete days exist; "
    + "days with a missing price are left out, not filled in.";
/** Wealth Digest trend card (design R:659). */
export const TREND_EMPTY_HINT_DIGEST =
    "The trend appears once two complete days are recorded. It fills in meaningfully after about 30.";

/** Live summary key → snapshot investmentType (InvestmentSnapshotTask names). */
export const SNAPSHOT_TYPE: Record<string, string> = {
    stocks: "Stocks", mf: "MF", nps: "NPS", epf: "EPF", ppf: "PPF", gold: "Gold",
};

/** net > 0, or net missing/unparseable (unknown → treat as held). */
const epgNetHeld = (net: unknown): boolean => {
    if (net === null || net === undefined || net === "") return true;
    const n = Number(net);
    return Number.isFinite(n) ? n > 0 : true;
};

const hasDeposits = (deposits: unknown): boolean => Array.isArray(deposits) && deposits.length > 0;

/**
 * Snapshot types held NOW, from the six live summaries, or null when any
 * summary hasn't loaded (caller then treats every type as held).
 * MSN: invested (totalValue) > 0. EPF/PPF/Gold (ak-2lqk): deposits AND
 * net > 0 — a fully withdrawn/sold position keeps its deposits but net ≤ 0
 * (the task writes 0/0 rows for it). An unreadable net counts as held
 * (conservative: gaps, never a drop). ak-peem: a positive net counts as held
 * even with no deposits listed (today's backend derives net from the same
 * rows, so this is defensive); no deposits and no positive net → not held.
 */
export function heldSnapshotTypes(
    summaries: Record<string, unknown>,
    loaded: (key: string) => boolean,
): Set<string> | null {
    const out = new Set<string>();
    for (const [key, type] of Object.entries(SNAPSHOT_TYPE)) {
        if (!loaded(key)) return null;
        const s = (summaries[key] ?? {}) as {totalValue?: unknown; net?: unknown; deposits?: unknown};
        const isMsn = key === "stocks" || key === "mf" || key === "nps";
        const held = isMsn
            ? Number(s.totalValue) > 0
            : (hasDeposits(s.deposits) || Number(s.net) > 0) && epgNetHeld(s.net);
        if (held) out.add(type);
    }
    return out;
}
