import {useEffect, useMemo, useState} from "react";
import {useMSNContext} from "../contexts/MSNContext";
import {fetchSnapshotRows} from "../services/wealthDigestService";
import {hasSummaryData, type SummaryKey} from "../utils/portfolioTotals";
import {
    aggregateSnapshotTrend,
    heldSnapshotTypes,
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
 * Returns null while the rows are loading; [] when there's no history.
 */
export function useAllAssetTrend(days: number): AllAssetTrendPoint[] | null {
    const {state} = useMSNContext();
    const [data, setData] = useState<{rows: SnapshotRow[]; windowStart: string} | null>(null);

    useEffect(() => {
        let live = true;
        setData(null);
        fetchSnapshotRows(days)
            .then((d) => {
                if (live) setData(d);
            })
            .catch(() => {
                if (live) setData({rows: [], windowStart: ""});
            });
        return () => {
            live = false;
        };
    }, [days]);

    const held = useMemo(
        () => heldSnapshotTypes(
            state.summaries as unknown as Record<string, unknown>,
            (k) => hasSummaryData(state.summaryStatus[k as SummaryKey]),
        ),
        [state.summaries, state.summaryStatus],
    );

    return useMemo(
        () => (data ? aggregateSnapshotTrend(data.rows, {held, windowStart: data.windowStart || undefined}).points : null),
        [data, held],
    );
}
