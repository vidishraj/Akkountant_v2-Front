import {useCallback, useEffect, useMemo, useState} from "react";
import {useMSNContext} from "../contexts/MSNContext";
import {fetchSnapshotRows} from "../services/wealthDigestService";
import {hasSummaryData, type SummaryKey} from "../utils/portfolioTotals";
import {
    aggregateSnapshotTrend,
    heldSnapshotTypes,
    type AllAssetTrend,
    type AllAssetTrendPoint,
    type SnapshotRow,
} from "../utils/snapshotTrend";

/**
 * ak-52lq: the all-asset portfolio value trend for the last `days` days
 * (landing, Wealth Digest, Home). "Held" comes from the LIVE summaries, not
 * from which snapshot rows exist (review M1): a held asset with no row on
 * a day makes that day a gap, never a lower total. Until all six summaries
 * have loaded, every asset seen is treated as held.
 *
 * Returns null while the rows are loading; [] when there's no history (or
 * the load failed: use useAllAssetTrendData's `failed` to tell them apart).
 * ak-xaoh: `days` = TREND_ALL_DAYS (0) loads the whole recorded history.
 */
export function useAllAssetTrend(days: number): AllAssetTrendPoint[] | null {
    return useAllAssetTrendData(days)?.points ?? null;
}

/**
 * ak-xaoh: the full aggregate (points + omitted + per-asset `series`).
 * Review m4: on a change of `days` the previous rows stay until the new ones
 * arrive (no blank chart on a range switch); the All payload is cached in
 * fetchSnapshotRows, so 3Y / 5Y / All slice it without a refetch.
 * ak-8f1u: `stale` is true while those previous rows (fetched for another
 * `days`) are shown and the new fetch is still in flight.
 */
export interface AllAssetTrendState extends AllAssetTrend {
    stale: boolean;
    /** ak-alg5 W3: the rows failed to load (points are [] but that is NOT "no history"). */
    failed: boolean;
    /** Re-fetch after a failure. */
    retry: () => void;
}

export function useAllAssetTrendData(days: number): AllAssetTrendState | null {
    const {state} = useMSNContext();
    const [data, setData] = useState<{days: number; rows: SnapshotRow[]; windowStart: string; failed: boolean} | null>(null);
    const [attempt, setAttempt] = useState(0);
    const retry = useCallback(() => {
        setData(null);
        setAttempt((a) => a + 1);
    }, []);

    useEffect(() => {
        let live = true;
        fetchSnapshotRows(days)
            .then((d) => {
                if (live) setData({days, ...d, failed: false});
            })
            .catch(() => {
                if (live) setData({days, rows: [], windowStart: "", failed: true});
            });
        return () => {
            live = false;
        };
    }, [days, attempt]);

    const held = useMemo(
        () => heldSnapshotTypes(
            state.summaries as unknown as Record<string, unknown>,
            (k) => hasSummaryData(state.summaryStatus[k as SummaryKey]),
        ),
        [state.summaries, state.summaryStatus],
    );

    const agg = useMemo(
        () => (data ? aggregateSnapshotTrend(data.rows, {held, windowStart: data.windowStart || undefined}) : null),
        [data, held],
    );
    return useMemo(
        () => (agg && data ? {...agg, stale: data.days !== days, failed: data.failed, retry} : null),
        [agg, data, days, retry],
    );
}
