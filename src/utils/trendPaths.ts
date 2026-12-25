/**
 * ak-xaoh: SVG paths for the Investments "Portfolio value" chart (moved out of
 * InvestmentsLanding.tsx so the geometry is checked in trendPaths.check.ts).
 *
 * - X is a TIME scale (by date), not by point index: years of weekly points
 *   (before 2026) and daily points (2026 on) must not be stretched to the
 *   same width per point.
 * - A step wider than the expected grid spacing (7 days before 2026, 1 day
 *   after — utils/snapshotTrend.isTrendGap) is a gap: the solid line stops
 *   and a dashed connector marks the left-out days. Points are never
 *   interpolated.
 * - Review M1: where an asset FIRST appears (`added`), the total changes
 *   composition — the line and area break there with no connector at all
 *   (neither solid nor dashed), and the point is returned as a join marker
 *   ("<asset> added from here").
 * - Per-asset view: one line per asset from its own raw series (review m2),
 *   on a shared 0-based scale; an asset's line breaks at its own grid gaps.
 */
import {isTrendGap, type AssetSeriesPoint} from "./snapshotTrend.ts";

export interface TrendPathPoint {
    date: string;
    value: number;
    /** Asset types first appearing on this point (snapshotTrend `added`). */
    added?: string[];
}

export interface TrendJoin {
    date: string;
    /** x on the 0..width scale. */
    x: number;
    types: string[];
}

export interface TrendPaths {
    line: string;
    area: string;
    gaps: string;
    /** Points where an asset first appears: never joined across. */
    joins: TrendJoin[];
    /**
     * ak-8f1u: zero-length subpaths ("Mx,yLx,y") for runs of ONE point (e.g.
     * a new asset on the latest day) — drawn with a round cap so the point
     * shows as a dot instead of nothing.
     */
    dots: string;
    startLabel: string;
    endLabel: string;
    /** ak-woby (ak-yr1w L1/W4): first / last value, for the footer ("15 Aug · ₹48.75L"). */
    startValue: number;
    endValue: number;
}

export interface AssetPath {
    type: string;
    path: string;
    /** ak-8f1u: dots for the asset's one-point segments (see TrendPaths.dots). */
    dots: string;
}

const ms = (d: string): number => Date.parse(`${d}T00:00:00Z`);

/** x for each date on a time scale over [first, last] (a single date → 0). */
function xScale(points: {date: string}[], width: number): (d: string) => number {
    const t0 = ms(points[0].date);
    const span = ms(points[points.length - 1].date) - t0 || 1;
    return (d: string) => ((ms(d) - t0) / span) * width;
}

/** "12 Dec" for spans under ~10 months, else "12 Dec 2024" (years matter on 3Y / 5Y / All). */
export function trendDateLabels(first: string, last: string): {startLabel: string; endLabel: string} {
    const long = ms(last) - ms(first) > 300 * 86_400_000;
    const fmt = new Intl.DateTimeFormat("en-IN", {
        timeZone: "UTC", day: "numeric", month: "short", ...(long ? {year: "numeric"} : {}),
    });
    return {startLabel: fmt.format(new Date(ms(first))), endLabel: fmt.format(new Date(ms(last)))};
}

export function buildTrendPaths(points: TrendPathPoint[], width = 600, height = 150): TrendPaths | null {
    if (points.length < 2) return null;
    const values = points.map((p) => p.value);
    const mn = Math.min(...values);
    const mx = Math.max(...values);
    const spread = mx - mn || 1;
    const x = xScale(points, width);

    const coords = points.map((p) => ({
        x: x(p.date).toFixed(1),
        y: (height - 10 - ((p.value - mn) / spread) * (height - 20)).toFixed(1),
        date: p.date,
    }));
    const xy = (c: {x: string; y: string}) => `${c.x},${c.y}`;

    // Runs of constant composition (split at each join); inside a run, solid
    // segments split at grid gaps with a dashed connector across each gap.
    const lineSegments: string[] = [];
    const gapSegments: string[] = [];
    const areas: string[] = [];
    const joins: TrendJoin[] = [];
    let run: typeof coords = [coords[0]];
    let seg: typeof coords = [coords[0]];
    const closeSeg = () => {
        if (seg.length > 1) lineSegments.push("M" + seg.map(xy).join("L"));
    };
    const dots: string[] = [];
    const closeRun = () => {
        if (run.length > 1) {
            areas.push(`M${run[0].x},${height}L${run.map(xy).join("L")}L${run[run.length - 1].x},${height}Z`);
        } else {
            dots.push(`M${xy(run[0])}L${xy(run[0])}`);
        }
    };
    for (let i = 1; i < coords.length; i++) {
        const prev = coords[i - 1];
        const cur = coords[i];
        const added = points[i].added ?? [];
        if (added.length) {
            closeSeg();
            closeRun();
            joins.push({date: cur.date, x: Number(cur.x), types: [...added]});
            seg = [cur];
            run = [cur];
            continue;
        }
        run.push(cur);
        if (isTrendGap(prev.date, cur.date)) {
            closeSeg();
            gapSegments.push(`M${xy(prev)}L${xy(cur)}`);
            seg = [cur];
        } else {
            seg.push(cur);
        }
    }
    closeSeg();
    closeRun();

    return {
        line: lineSegments.join(" "),
        area: areas.join(" "),
        gaps: gapSegments.join(" "),
        joins,
        dots: dots.join(" "),
        ...trendDateLabels(points[0].date, points[points.length - 1].date),
        startValue: points[0].value,
        endValue: points[points.length - 1].value,
    };
}

/**
 * One path per asset type (sorted by its latest value, largest first), on a
 * shared scale from 0 to the largest single-asset value in range. Built from
 * each asset's OWN rows (snapshotTrend `series`, review m2) clipped to
 * [first, last] — the dates of the total chart, so both views share an x axis.
 * A line breaks only at the asset's own grid gaps.
 */
export function buildAssetPaths(
    series: Record<string, AssetSeriesPoint[]>,
    first: string,
    last: string,
    width = 600,
    height = 150,
): AssetPath[] {
    if (!(first < last)) return [];
    const x = xScale([{date: first}, {date: last}], width);
    const inRange: [string, AssetSeriesPoint[]][] = [];
    let mx = 0;
    for (const [t, pts] of Object.entries(series)) {
        const vis = pts.filter((p) => p.date >= first && p.date <= last);
        if (!vis.length) continue;
        inRange.push([t, vis]);
        for (const p of vis) if (p.value > mx) mx = p.value;
    }
    const top = mx || 1;
    const y = (v: number) => (height - 10 - (Math.max(0, v) / top) * (height - 20)).toFixed(1);
    const latest = (pts: AssetSeriesPoint[]) => pts[pts.length - 1].value;
    inRange.sort(([ta, a], [tb, b]) => latest(b) - latest(a) || ta.localeCompare(tb));
    const out: AssetPath[] = [];
    for (const [t, pts] of inRange) {
        const segs: string[] = [];
        const dots: string[] = [];
        let cur: string[] = [];
        const close = () => {
            if (cur.length > 1) segs.push("M" + cur.join("L"));
            else if (cur.length === 1) dots.push(`M${cur[0]}L${cur[0]}`);
            cur = [];
        };
        for (let i = 0; i < pts.length; i++) {
            if (i > 0 && isTrendGap(pts[i - 1].date, pts[i].date)) close();
            cur.push(`${x(pts[i].date).toFixed(1)},${y(pts[i].value)}`);
        }
        close();
        out.push({type: t, path: segs.join(" "), dots: dots.join(" ")});
    }
    return out;
}
