import {useCallback, useEffect, useMemo, useState} from "react";
import {useKite} from "../contexts/KiteContext";
import {useAmountsHidden} from "../contexts/PrivacyContext";
import {useWealthDigest} from "../contexts/WealthDigestContext";
import {fetchFreelanceDashboard} from "../services/freelanceService";
import {refreshReconIssuesCount, useReconIssuesCount} from "../services/reconCountStore";
import {refreshStatementAttention, useStatementAttention} from "../services/statementAttentionStore";
import {refreshDataFreshness, useDataFreshness} from "../services/freshnessStore";
import type {FreelanceEarning} from "../utils/interfaces";
import {AttentionItem, buildAttentionItems, digestStaleSinceLabel} from "../utils/attentionItems";
import {readStatusCounts} from "../utils/invoiceCounts";

/**
 * ak-rns8: header inbox data. Same inputs and builder as Home's alerts strip
 * (utils/attentionItems), fetched by the always-mounted header. Requests
 * reuse the axios cache, so Home and the header don't double-load.
 * `refresh()` re-reads (called when the inbox opens).
 */
export function useAttentionItems(enabled: boolean): {items: AttentionItem[]; refresh: () => void} {
    const {state: kiteState} = useKite();
    const {digest} = useWealthDigest();
    const [overdue, setOverdue] = useState<FreelanceEarning[]>([]);
    // ak-eke8 review M3: server count over every invoice; null = unknown.
    const [overdueCount, setOverdueCount] = useState<number | null>(null);
    // ak-h5jk: same store Home writes to, so the badge never lags the strip.
    const reconCount = useReconIssuesCount();
    // ak-az5r: same store as Home and Transactions › Statements.
    const statementAttention = useStatementAttention();
    // ak-52lq: "not updating since" feeds (same store as Home / Digest).
    const freshness = useDataFreshness();

    const refresh = useCallback(() => {
        if (!enabled) return;
        fetchFreelanceDashboard()
            .then((d) => {
                setOverdue((d?.recentInvoices || []).filter((i) => i.status === "overdue"));
                setOverdueCount(readStatusCounts(d?.invoiceStatusCounts)?.overdue ?? null);
            })
            .catch(() => {
                setOverdue([]);
                setOverdueCount(null);
            });
        void refreshReconIssuesCount();
        void refreshStatementAttention();
        void refreshDataFreshness();
    }, [enabled]);

    useEffect(() => {
        refresh();
    }, [refresh]);

    const {amountsHidden} = useAmountsHidden();
    const items = useMemo(
        () => (enabled
            ? buildAttentionItems({
                digestStale: digest?.last_error != null,
                digestStaleSinceLabel: digestStaleSinceLabel(digest?.last_error?.at),
                kiteAuthenticated: kiteState.isAuthenticated,
                kiteChecked: kiteState.reconnect.checked,
                overdueInvoices: overdue,
                overdueCount,
                reconIssuesCount: reconCount,
                statementAttention,
                freshness,
                detail: false,
            })
            : []),
        // amountsHidden (ak-glom M2): items carry formatted invoice amounts.
        [enabled, digest, kiteState.isAuthenticated, kiteState.reconnect.checked, overdue, overdueCount, reconCount, statementAttention, freshness, amountsHidden],
    );

    return {items, refresh};
}
