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
// "Held around d": the type has a row on or before d AND on or after d.
// At the tail a type whose last row is within TAIL_GRACE_DAYS of the newest
// date still counts as held (today's skip is a gap, not a sale); older than
// that, it was sold/deleted and stops counting.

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

export const TAIL_GRACE_DAYS = 3;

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

export function aggregateSnapshotTrend(rows: SnapshotRow[], tailGraceDays = TAIL_GRACE_DAYS): AllAssetTrend {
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
            const heldUntil = newest - l <= tailGraceDays ? newest : l;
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
