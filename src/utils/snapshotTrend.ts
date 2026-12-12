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
}

export interface AllAssetTrend {
    points: AllAssetTrendPoint[];
    /** Dates that had rows but were left out (an asset missing that day). */
    omitted: string[];
}

/** Days fetched before the visible window so its left edge has history. */
export const TREND_LEAD_IN_DAYS = 31;

export interface TrendOptions {
    /** Snapshot investmentTypes held now (live summaries); null = unknown → all held. */
    held?: ReadonlySet<string> | null;
    /** First visible date (YYYY-MM-DD); earlier points are lead-in only. */
    windowStart?: string;
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const dayNo = (d: string): number => Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10)) / 86_400_000;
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
    if (dates.length === 0) return {points: [], omitted: []};
    const newest = dayNo(dates[dates.length - 1]);

    const points: AllAssetTrendPoint[] = [];
    const omitted: string[] = [];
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
        let value = 0;
        let invested = 0;
        for (const r of have.values()) {
            value += r.currentValue;
            invested += r.totalInvested;
        }
        points.push({
            date,
            value: Math.round(value * 100) / 100,
            invested: Math.round(invested * 100) / 100,
            types: [...have.keys()].sort(),
        });
    }
    if (opts.windowStart) {
        const w = opts.windowStart;
        return {points: points.filter((p) => p.date >= w), omitted: omitted.filter((d) => d >= w)};
    }
    return {points, omitted};
}

/** YYYY-MM-DD in IST, `daysBack` days before `now`. */
export function istDateDaysAgo(daysBack: number, now: Date = new Date()): string {
    const ist = new Date(now.getTime() + 330 * 60_000 - daysBack * 86_400_000);
    return ist.toISOString().slice(0, 10);
}

/** Shared copy for the trend charts (landing, digest). */
export const TREND_GAP_NOTE = "Dashed = days an asset had no price, left out (never filled in)";
export const TREND_EMPTY_HINT =
    "One snapshot of every asset is taken each night. The line appears once two complete days exist; "
    + "a day where any asset had no price is left out, not filled in.";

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

/**
 * Snapshot types held NOW, from the six live summaries, or null when any
 * summary hasn't loaded (caller then treats every type as held).
 * MSN: invested (totalValue) > 0. EPF/PPF/Gold (ak-2lqk): deposits AND
 * net > 0 — a fully withdrawn/sold position keeps its deposits but net ≤ 0
 * (the task writes 0/0 rows for it). An unreadable net counts as held
 * (conservative: gaps, never a drop).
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
            : Array.isArray(s.deposits) && s.deposits.length > 0 && epgNetHeld(s.net);
        if (held) out.add(type);
    }
    return out;
}
