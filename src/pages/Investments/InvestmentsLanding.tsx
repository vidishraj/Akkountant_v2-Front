import {useCallback, useEffect, useMemo, useState} from "react";
import {FO_PNL_LABEL} from "../../utils/foPositions.ts";
import {knownRealizedPnL, unknownCostCount, unknownCostNote} from "../../utils/unknownCostSells";
import {useAmountsHidden} from "../../contexts/PrivacyContext.tsx";
import {useNavigate} from "react-router-dom";
import {useMSNContext} from "../../contexts/MSNContext.tsx";
import {useInvestmentSummaries} from "../../hooks/useInvestmentSummaries.ts";
import {hasSummaryData, partialNote, readEpgSummary, readMsnSummary, staleNote, unpricedNote} from "../../utils/portfolioTotals.ts";
import {useKite} from "../../contexts/KiteContext.tsx";
import type {AllAssetTrendPoint} from "../../services/wealthDigestService.ts";
import {useAllAssetTrendData} from "../../hooks/useAllAssetTrend.ts";
import {useLoadedMsnLists} from "../../hooks/useLoadedMsnLists.ts";
import {aggregateDayChange} from "../../utils/dayChange.ts";
import {
    DAILY_SNAPSHOTS_FROM,
    daysBetween,
    SNAPSHOT_TYPE,
    TREND_ALL_DAYS,
    TREND_EMPTY_HINT,
    TREND_GAP_NOTE,
    trendRangeStart,
} from "../../utils/snapshotTrend.ts";
import {buildAssetPaths, buildTrendPaths} from "../../utils/trendPaths.ts";
import {epgReturnMetric, portfolioDayChange} from "../../utils/serverInvestments.ts";
import KiteSyncDialog from "../../components/KiteSync/KiteSyncDialog.tsx";
import {fetchRates} from "../../services/investmentService.ts";
import {useMessage} from "../../contexts/MessageContext.tsx";
import {useAgentChatBridge} from "../../contexts/AgentChatBridgeContext.tsx";
import FileUploadDialog, {type UploadAsset} from "../../components/FileUploadComponent/FileUpload.tsx";
import RatesModal from "../../components/RatesModal.tsx";
import {countContributions, deriveHero, epgUnknownShort, epgUnknownTitle, type EpgAssetKey} from "../../utils/epgHero.ts";
import {formatCompact, formatCurrency, moneyColor, moneyColorOrNeutral, signedMoney, signedMoneyOrDash} from "../../components/WealthDigest/formatters.ts";
import KiteMonitoring from "../../components/KiteMonitoring/KiteMonitoring.tsx";
import OrderDrillDownModal from "../../components/OrderDrillDownModal/OrderDrillDownModal.tsx";
import ReconciliationDialog from "../../components/ReconciliationDialog/ReconciliationDialog.tsx";
import Watchlist from "../../components/Watchlist/Watchlist.tsx";
import {getReconciliationIssues} from "../../services/reconciliationService.ts";
import type {EPGResponse, KiteOrder, KiteTrade} from "../../utils/interfaces.ts";
import style from "./InvestmentsLanding.module.scss";
import {kiteAvailableFunds} from "../../utils/kiteMargins.ts";
import {draftCommand} from "../../utils/agentDraft";
import ScrollFade from "../../components/ScrollFade/ScrollFade.tsx";

/**
 * FE-3 (ak-ff9r) Investments landing. Replaces the pre-FE-3 stack of
 * InvestmentsLanding + GlobalSummary + MSNCard + GlobalInvestmentsCharts
 * with a single Nocturne-native page per
 * design/Akkountant Redesign.dc.html lines 67-217 (Investments screen).
 *
 * The parent `Investments.tsx` outlet still fetches every summary on mount
 * and mounts the AgentChat drawer; this page just reads from context + hits
 * `/fetchInvestmentSnapshots` for the all-asset trend (ak-52lq).
 *
 * Cross-cutting (§23) honored throughout:
 * - §2 accounting correctness: "Today" is the server day change (ak-54l6,
 *   ak-52lq); on an older BE it falls back to utils/dayChange
 *   aggregateDayChange over BE-authoritative per-row amounts.
 * - §3 day_change_known gate: Today renders '—' unless every MSN list has
 *   loaded and every row's day change is known (one unknown row, or one
 *   unloaded list, poisons the aggregate).
 * - §6 INR formatting: shared formatCurrency / formatCompact; tabular-nums
 *   via SCSS; `₹` glyph as a literal.
 * - §7 IST dates: Intl.DateTimeFormat('en-IN', {timeZone:'Asia/Kolkata'}).
 * - §8 constant-composition trend: useAllAssetTrend omits a day where any
 *   held asset has no snapshot; gaps render as dashed strokes between known
 *   points (never interpolated).
 *
 * Deferred per bead text:
 * - Reconciliation count — BE not yet wired; dashed Sample chip per the
 *   FE scope's "stub with Sample chips" convention.
 *
 * ak-oc5s: Available-funds tile now consumes /kite/margins live
 * (ak-zai2 Bundle 2) via `kiteState.margins` — 4-state renderer
 * documented at the tile IIFE.
 */

// OKLCH triples from design — sanctioned per FE scope (gain/loss/warning).
const CLR_GAIN = "oklch(0.80 0.13 155)";
const CLR_LOSS = "oklch(0.74 0.15 25)";
const CLR_WARN = "oklch(0.82 0.12 75)";

const MSN_SUMMARY_KEYS = ["stocks", "mf", "nps"] as const;
const EPG_SUMMARY_KEYS = ["epf", "ppf", "gold"] as const;

// ak-m49e (N5): one categorical hue per asset, per the design's `C` map
// (Akkountant Redesign L975). Stocks is the accent itself; the other five
// are the design's oklch values (no tokens exist for them).
const ASSET_COLOR: Record<string, string> = {
    stocks: "var(--color-accent)",
    mf: "oklch(0.74 0.09 200)",
    nps: "oklch(0.72 0.10 330)",
    ppf: "oklch(0.72 0.08 250)",
    epf: "oklch(0.74 0.09 150)",
    gold: "oklch(0.80 0.10 85)",
};

// ak-m49e (N10/N11): BE service types per asset (same strings MSNContext's
// getServiceType uses), for refresh / rates / upload.
const SERVICE_TYPE: Record<string, string> = {
    stocks: "Stocks",
    mf: "Mutual_Funds",
    nps: "NPS",
    epf: "EPF",
    ppf: "PF",
    gold: "Gold",
};
const UPLOAD_ASSETS = new Set(["stocks", "nps", "epf"]);
const RATES_ASSETS = new Set(["epf", "ppf", "gold"]);

const ASSET_LABEL: Record<string, string> = {
    stocks: "Stocks",
    mf: "Mutual Funds",
    nps: "NPS",
    epf: "EPF",
    ppf: "PPF",
    gold: "Gold",
};

// ak-m49e (N2) + ak-xaoh: range chips 30D / 90D / 1Y / 3Y / 5Y / All. Up to 1Y
// one 365-day fetch; beyond it the whole history once (the backfill is weekly
// before 2026, so it's a few thousand rows). The client slices by calendar days.
// ak-8f1u: `days` is the chip's id; Y ranges cut at calendar years (`years`),
// D ranges at calendar days (snapshotTrend.trendRangeStart). The ≤1Y fetch is
// 366 days so a leap-year 1Y window is never short a day.
const TREND_YEAR_DAYS = 365;
const TREND_YEAR_FETCH_DAYS = 366;
const RANGE_OPTS: {label: string; days: number; years?: number}[] = [
    {label: "30D", days: 30},
    {label: "90D", days: 90},
    {label: "1Y", days: 365, years: 1},
    {label: "3Y", days: 3 * 365, years: 3},
    {label: "5Y", days: 5 * 365, years: 5},
    {label: "All", days: TREND_ALL_DAYS},
];
const trendFetchDays = (rangeDays: number): number =>
    rangeDays !== TREND_ALL_DAYS && rangeDays <= TREND_YEAR_DAYS ? TREND_YEAR_FETCH_DAYS : TREND_ALL_DAYS;
const rangeOpt = (rangeDays: number) => RANGE_OPTS.find((r) => r.days === rangeDays) ?? {days: rangeDays};

/** ak-xaoh: snapshot investmentType → landing asset key (for the per-asset colours / labels). */
const SNAPSHOT_ASSET_KEY: Record<string, string> = Object.fromEntries(
    Object.entries(SNAPSHOT_TYPE).map(([key, type]) => [type, key]),
);


/**
 * Per-asset current value + invested + change. Used for the 6 asset cards.
 */
function deriveAssetCard(
    key: string,
    summaries: Record<string, unknown>,
): {
    currentValue: number | null; invested: number | null; change: number | null; changePct: number | null; count: number;
    unpricedCount: number; staleCount: number; priceAsOf: string | null;
} {
    const isMsn = (MSN_SUMMARY_KEYS as readonly string[]).includes(key);
    const s = summaries[key] as
        | {totalValue?: number; currentValue?: number; changeAmount?: number | string; count?: number;
            net?: number | string; netProfit?: number | string; unAccountedProfit?: number | string;
            deposits?: unknown[]}
        | undefined;
    const none = {unpricedCount: 0, staleCount: 0, priceAsOf: null};
    if (!s) return {currentValue: 0, invested: 0, change: 0, changePct: 0, count: 0, ...none};
    if (isMsn) {
        // ak-rrrr (BE ak-0qi7): unpriced → value / change / % unknown, never 0.
        const v = readMsnSummary(s);
        const count = Number(s.count) || 0;
        // ak-alg5 I9: the server's changePercent (same as the asset page); the
        // browser ratio is only the fallback for an older BE without it.
        const changePct = v.change === null ? null : v.changePct ?? (v.invested !== 0 ? (v.change / v.invested) * 100 : 0);
        return {
            currentValue: v.currentValue, invested: v.invested, change: v.change, changePct, count,
            unpricedCount: v.unpricedCount, staleCount: v.staleCount, priceAsOf: v.priceAsOf,
        };
    }
    // EPG. ak-rtwd (BE ak-z5md): unpriced gold → value / change unknown
    // (never ₹0); its cost (BE `invested`) still shows.
    const v = readEpgSummary(s, key);
    // ak-0m23: EPF interest credits (interestRow) are not deposits.
    const count = countContributions(s.deposits);
    return {
        currentValue: v.currentValue, invested: v.invested, change: v.change, changePct: v.changePct, count,
        ...none, unpricedCount: v.unpricedCount,
    };
}

// ak-xaoh: buildTrendPaths (time-scaled, weekly/daily gap rule) moved to utils/trendPaths.

/**
 * ak-2k93: Format a Kite trade timestamp into an IST HH:MM label.
 * Kite SDK returns a mix of ISO strings / "YYYY-MM-DD HH:MM:SS" strings
 * on the trade rows; `Date()` parses both. Invalid / missing timestamps
 * fall back to '—' so the column never shows "Invalid Date".
 */
function formatTradeTime(ts: string | undefined): string {
    if (!ts) return "—";
    const d = new Date(ts);
    if (isNaN(d.getTime())) return "—";
    return new Intl.DateTimeFormat("en-IN", {
        timeZone: "Asia/Kolkata",
        hour: "2-digit",
        minute: "2-digit",
        hour12: false,
    }).format(d);
}

/**
 * ak-2k93: Compute a trade's value defensively from BE fields. Quantity
 * can be missing (unusual but possible per interface drift); price uses
 * `price` with `average_price` as a Kite-SDK-alias fallback. Returns
 * `{qty, px, value}`: qty coerced to a finite number or 0; px / value null
 * when the trade carries no price.
 */
function readTradeNums(t: KiteTrade): {qty: number; px: number | null; value: number | null} {
    const qty = typeof t.quantity === "number" && Number.isFinite(t.quantity) ? t.quantity : 0;
    // ak-alg5 I11: no price → "—", never ₹0.00.
    const rawPx = typeof t.price === "number" && Number.isFinite(t.price)
        ? t.price
        : (typeof t.average_price === "number" && Number.isFinite(t.average_price) ? t.average_price : null);
    return {qty, px: rawPx, value: rawPx === null ? null : qty * rawPx};
}

/**
 * ak-ws2q: Classify a Kite order status chip color. Mirrors the
 * palette convention used in MFOrders / KiteMonitoring.
 *
 * - COMPLETE                       → gain (filled)
 * - CANCELLED / REJECTED           → loss (dead)
 * - OPEN / TRIGGER_PENDING / AMO_… → warn (live / pending)
 * - everything else                → neutral
 */
function orderStatusColor(status: string | undefined): string {
    const s = (status || "").toUpperCase();
    if (s === "COMPLETE") return CLR_GAIN;
    if (s === "CANCELLED" || s === "REJECTED") return CLR_LOSS;
    if (
        s === "OPEN" ||
        s === "TRIGGER_PENDING" ||
        s === "AMO_REQ_RECEIVED" ||
        s === "VALIDATED" ||
        s === "PUT ORDER REQ RECEIVED" ||
        s === "RECEIVED"
    ) return CLR_WARN;
    return "var(--color-neutral-500)";
}

/**
 * ak-ws2q: Read defensive numeric fields from a Kite order row. Every
 * price field can be missing / non-finite per the drift-safe posture
 * of KiteOrder; the UI should never render "NaN" for an edge case.
 */
function readOrderNums(o: KiteOrder): {
    qty: number;
    filled: number;
    pending: number;
    limit: number | null;
    trigger: number | null;
    avg: number | null;
} {
    const num = (v: unknown): number | null =>
        typeof v === "number" && Number.isFinite(v) ? v : null;
    return {
        qty: num(o.quantity) ?? 0,
        filled: num(o.filled_quantity) ?? 0,
        pending: num(o.pending_quantity) ?? 0,
        limit: num(o.price),
        trigger: num(o.trigger_price),
        avg: num(o.average_price),
    };
}

const InvestmentsLanding = () => {
    const navigate = useNavigate();
    const {state, dispatch, globalInvestmentRefresh, fetchAndSetSummary, AllInfoForEpf} = useMSNContext();
    const {state: kiteState, refreshTrades, refreshOrders, beginReconnect} = useKite();
    const [kiteSyncOpen, setKiteSyncOpen] = useState(false);
    const {setPayload} = useMessage();
    const {setCommand: setAgentCommand} = useAgentChatBridge();
    // ak-m49e (N10/N11): per-card dialogs.
    const [uploadFor, setUploadFor] = useState<UploadAsset | null>(null);
    const [ratesFor, setRatesFor] = useState<{key: string; data: unknown} | null>(null);

    useEffect(() => {
        dispatch({type: "ResetCardSelector"});
    }, [dispatch]);

    // ak-2k93: Today's trades section — default collapsed; fetch is LAZY
    // (fires inside the expand handler, not on mount). Hidden entirely
    // when Kite isn't connected per bead spec ("If !kite.connected → hide
    // the section entirely (not a placeholder; nothing to show)").
    const [tradesExpanded, setTradesExpanded] = useState<boolean>(false);
    const handleToggleTrades = useCallback(() => {
        setTradesExpanded((prev) => {
            const next = !prev;
            // Fire the fetch on the OPEN edge only, and only once per
            // session (checked flag). Caller can explicitly refresh via a
            // dedicated button later; for now opening is the trigger.
            // ak-beju (ak-alg5 I5): also retry after a failed load
            // (checked + data null), as the orders section does.
            if (
                next
                && (!kiteState.trades.checked || kiteState.trades.data === null)
                && !kiteState.trades.loading
            ) {
                void refreshTrades(false);
            }
            return next;
        });
    }, [kiteState.trades.checked, kiteState.trades.data, kiteState.trades.loading, refreshTrades]);

    // ak-ws2q: Today's orders section — mirrors the trades pattern
    // (default collapsed, lazy fetch on expand edge, Kite-connected
    // gated). /kite/orders returns every order placed today across
    // every status; /kite/trades only returns FILLED orders — so
    // Today's orders is a STRICT SUPERSET of Today's trades. The two
    // surfaces are both shown because the status chip and
    // filled/pending breakdown are only meaningful on the orders view.
    const [ordersExpanded, setOrdersExpanded] = useState<boolean>(false);
    // ak-ue5q: order drill-down modal. Non-null when open; order_id
    // drives the fetches inside OrderDrillDownModal (scoped to modal
    // lifetime — no context state for a per-id drill-down).
    const [drillOrder, setDrillOrder] = useState<KiteOrder | null>(null);
    // ak-ue5q reviewer MINOR: parent-level reset — auto-close the
    // modal on a mid-view Kite disconnect so the dialog doesn't
    // linger over a disconnected backdrop. The Today's Orders
    // section is gated by `kiteState.isAuthenticated` and unmounts on
    // disconnect (correct), but OrderDrillDownModal is mounted at the
    // landing's top level and would otherwise stay open with stale
    // `drillOrder`. Clearing here keeps parent + modal in sync.
    useEffect(() => {
        if (!kiteState.isAuthenticated && drillOrder) {
            setDrillOrder(null);
        }
    }, [kiteState.isAuthenticated, drillOrder]);
    const handleToggleOrders = useCallback(() => {
        setOrdersExpanded((prev) => {
            const next = !prev;
            // Re-fire on the OPEN edge when we're either (a) never
            // fetched (checked=false) or (b) in the terminal-fail state
            // (checked=true + data=null after SET_ORDERS_FAILED). (b) is
            // what makes the body's "close and reopen to retry" copy
            // actually honest: without it the guard short-circuits on
            // `checked`, the user clicks away and back, and nothing
            // happens — only a Kite disconnect→reconnect would clear
            // the slice. (ak-ws2q reviewer MINOR.)
            if (
                next
                && (!kiteState.orders.checked || kiteState.orders.data === null)
                && !kiteState.orders.loading
            ) {
                void refreshOrders(false);
            }
            return next;
        });
    }, [kiteState.orders.checked, kiteState.orders.data, kiteState.orders.loading, refreshOrders]);

    const [rangeDays, setRangeDays] = useState<number>(90);
    // ak-xaoh: total line, or one line per asset from its own first snapshot.
    const [trendView, setTrendView] = useState<"total" | "assets">("total");
    // ak-52lq review M1: "held" from the live summaries (hooks/useAllAssetTrend).
    const trendData = useAllAssetTrendData(trendFetchDays(rangeDays));
    const trend: AllAssetTrendPoint[] | null = trendData?.points ?? null;
    // ak-8f1u: the previous range's rows are on screen while this range loads.
    const trendLoading = trendData?.stale ?? false;
    // ak-j8tc (ak-cipj companion): open-reconciliation-issue count +
    // dialog open flag for the status-strip tile. Null until first
    // fetch resolves so we can distinguish "not yet checked" from
    // "checked, nothing to review" (0 case suppresses the tile per
    // bead design — same posture as the Home card).
    const [reconIssuesCount, setReconIssuesCount] = useState<number | null>(null);
    const [reconDialogOpen, setReconDialogOpen] = useState<boolean>(false);

    useEffect(() => {
        let cancelled = false;
        // Always fetch the 90d window; client slices per range toggle. Keeps
        // us off a BE multi-range dependency the endpoint doesn't support.
        // ak-j8tc: fetch reconciliation count (CONSUMEd verbatim from
        // BE `response.count`). Failure → null, which suppresses the
        // tile rather than flashing a false 0.
        getReconciliationIssues("open")
            .then((res) => {
                if (!cancelled) setReconIssuesCount(Number(res?.count) || 0);
            })
            .catch(() => {
                if (!cancelled) setReconIssuesCount(null);
            });
        return () => {
            cancelled = true;
        };
    }, []);

    // ak-s74k: the parent Investments route issues the summary loads
    // (refreshOnMount); this index route only reads the gated totals.
    const {
        readiness: portfolioReadiness,
        totals: portfolioTotals,
        stale: portfolioStale,
        status: summaryStatus,
        retry: retryPortfolio,
    } = useInvestmentSummaries({autoLoad: false});
    // ak-52lq: "Today" from the server (ak-54l6 fetchSummary day change over
    // Stocks + MF + NPS); the per-row list sum is only a fallback for an
    // older BE (it needs every list loaded, which a cold landing never has).
    const serverDay = useMemo(
        () => portfolioDayChange([state.summaries.stocks, state.summaries.mf, state.summaries.nps]),
        [state.summaries.stocks, state.summaries.mf, state.summaries.nps],
    );
    // Review M3: the older-BE fallback is completeness-gated — every MSN list
    // must have loaded, else "—" (never a partial sum).
    const loadedLists = useLoadedMsnLists();
    const listDay = useMemo(() => aggregateDayChange(loadedLists), [loadedLists]);
    const dayChangeKnown = serverDay.present ? serverDay.known : listDay.dayChangeKnown;
    const dayChange = serverDay.present ? (serverDay.amount ?? 0) : listDay.dayChange;
    const dayTitle = serverDay.present
        ? serverDay.known
            ? "Today's move of Stocks, Mutual Funds and NPS (EPF, PPF and Gold don't move daily)"
            : `Unknown, not flat: ${serverDay.unknownCount || "some"} holding${serverDay.unknownCount === 1 ? " has" : "s have"} no previous price yet`
        : dayChangeKnown
            ? "Day change across holdings with a known day basis"
            : "No day basis yet — unknown, not flat";

    const trendSlice = useMemo(() => {
        const pts = trend || [];
        // ak-txsw: calendar-day cutoff rather than point-count slice.
        // Pre-ak-txsw: `pts.slice(-rangeDays)` sliced by array entries,
        // not calendar days. Because the /investment-snapshot/history
        // series is sparse (weekends, holidays, feed outages — the same
        // reason buildTrendPaths has gap-segmentation), the last N
        // POINTS can span ~N+2 to ~N+5 calendar days, so "7D" could
        // show ~9-11 days of trading history. No wrong money / no
        // phantom shape; purely a label-accuracy boundary issue.
        //
        // Fix: filter by `Date.parse(p.date) >= Date.now() - rangeDays*86400000`
        // so "7D" means last 7 calendar days regardless of sparsity. Cold
        // ranges (zero points in-window) still fall through to the
        // existing `trendCold` branch via the `< 2` length check below.
        //
        // ak-8f1u: `.date` is `YYYY-MM-DD` IST, so the cutoff is an IST day
        // string too (calendar years for Y chips) and compared as a string.
        const start = trendRangeStart(rangeOpt(rangeDays));
        return start ? pts.filter((p) => p.date >= start) : pts;
    }, [trend, rangeDays]);

    // ak-glom (M2): the axis labels are formatted money → re-run on the switch.
    const {amountsHidden} = useAmountsHidden();
    const trendPaths = useMemo(
        () => buildTrendPaths(trendSlice),
        [trendSlice, amountsHidden],
    );
    // Review m2: per-asset lines from each asset's own rows, on the total's x range.
    const assetPaths = useMemo(
        () => (trendView === "assets" && trendData && trendSlice.length > 1
            ? buildAssetPaths(trendData.series, trendSlice[0].date, trendSlice[trendSlice.length - 1].date)
            : []),
        [trendData, trendSlice, trendView],
    );
    // ak-xaoh: the backfill is weekly before 2026 — say so when the range shows any of it.
    const trendHasWeekly = trendSlice.length > 0 && trendSlice[0].date < DAILY_SNAPSHOTS_FROM;
    const trendCold = trend !== null && !trendLoading && trendSlice.length < 2;
    // ak-m49e (N4): the chosen range reaches back further than history is
    // recorded (one snapshot a day) — say so instead of implying a full range.
    const trendShort = useMemo(() => {
        const start = trendRangeStart(rangeOpt(rangeDays));
        if (!trendSlice.length || !start) return false;
        return daysBetween(start, trendSlice[0].date) > 7;
    }, [trendSlice, rangeDays]);

    const allocation = useMemo(() => {
        const items: {key: string; label: string; value: number; pct: number; color: string}[] = [];
        let total = 0;
        // ak-s74k: percentages of a partial set would be wrong — wait for all six.
        if (portfolioReadiness !== "ready") return {items, total};
        // ak-rrrr / ak-rtwd: an unpriced type (MSN or gold) makes the split unknown → no slices.
        if (MSN_SUMMARY_KEYS.some((k) => state.summaries[k] && readMsnSummary(state.summaries[k]).currentValue === null)
            || EPG_SUMMARY_KEYS.some((k) => state.summaries[k] && readEpgSummary(state.summaries[k], k).currentValue === null)) {
            return {items, total};
        }
        MSN_SUMMARY_KEYS.forEach((k) => {
            const cv = readMsnSummary(state.summaries[k]).currentValue ?? 0;
            if (cv > 0) {
                items.push({key: k, label: ASSET_LABEL[k], value: cv, pct: 0, color: ASSET_COLOR[k]});
                total += cv;
            }
        });
        EPG_SUMMARY_KEYS.forEach((k) => {
            // ak-rtwd: same reader as the totals (PPF adds unaccounted interest).
            const cv = state.summaries[k] ? readEpgSummary(state.summaries[k], k).currentValue ?? 0 : 0;
            if (cv > 0) {
                items.push({key: k, label: ASSET_LABEL[k], value: cv, pct: 0, color: ASSET_COLOR[k]});
                total += cv;
            }
        });
        items.forEach((item) => {
            item.pct = total > 0 ? (item.value / total) * 100 : 0;
        });
        return {items, total};
    }, [state.summaries, portfolioReadiness]);

    const assetCards = useMemo(() => {
        const summaries = state.summaries as Record<string, unknown>;
        return {
            msn: MSN_SUMMARY_KEYS.map((k) => ({
                key: k,
                label: ASSET_LABEL[k],
                color: ASSET_COLOR[k],
                route:
                    k === "stocks"
                        ? "/investments/stocks"
                        : k === "mf"
                            ? "/investments/mf"
                            : "/investments/nps",
                ...deriveAssetCard(k, summaries),
                loaded: hasSummaryData(summaryStatus[k]),
            })),
            epg: EPG_SUMMARY_KEYS.map((k) => ({
                key: k,
                label: ASSET_LABEL[k],
                color: ASSET_COLOR[k],
                route:
                    k === "epf"
                        ? "/investments/epf"
                        : k === "ppf"
                            ? "/investments/ppf"
                            : "/investments/gold",
                ...deriveAssetCard(k, summaries),
                loaded: hasSummaryData(summaryStatus[k]),
            })),
        };
    }, [state.summaries, summaryStatus]);

    // ── ak-m49e (N10/N11) asset-card actions (design iconsFor / primaryFor) ──
    const refreshAsset = (key: string) => {
        const svc = SERVICE_TYPE[key];
        if (RATES_ASSETS.has(key)) void AllInfoForEpf(svc, true);
        else fetchAndSetSummary(svc, true);
    };
    const openRates = (key: string) => {
        fetchRates(SERVICE_TYPE[key])
            .then((res) => setRatesFor({key, data: res.data.data}))
            .catch(() => setPayload({type: "error", message: "Error while fetching rates. Please try later"}));
    };
    // ak-71dv slice 5: suggested prompts fill the Assistant input; the user sends.
    const askAssistant = (payload: string) => setAgentCommand(draftCommand(payload));

    type CardAction = {icon: string; title: string; onClick: () => void};
    const iconsFor = (key: string): CardAction[] => {
        const out: CardAction[] = [{icon: "ph-arrow-clockwise", title: "Refresh", onClick: () => refreshAsset(key)}];
        if (key === "stocks") {
            if (!kiteState.isAuthenticated) {
                out.push({icon: "ph-link", title: "Connect Kite", onClick: () => void beginReconnect()});
            }
            // ak-52lq: preview → apply (never writes before the user confirms).
            out.push({icon: "ph-cloud-arrow-down", title: "Sync holdings from Kite (preview first)", onClick: () => setKiteSyncOpen(true)});
        }
        if (UPLOAD_ASSETS.has(key)) {
            out.push({icon: "ph-upload-simple", title: "Upload statement", onClick: () => setUploadFor(key as UploadAsset)});
        }
        if (RATES_ASSETS.has(key)) out.push({icon: "ph-percent", title: "Rates", onClick: () => openRates(key)});
        return out;
    };
    const primaryFor = (key: string, route: string): {label: string; icon: string; onClick: () => void} => {
        if (key === "stocks") return {label: "Holdings", icon: "ph-list-bullets", onClick: () => navigate(route)};
        if (key === "epf") return {label: "Upload passbook", icon: "ph-upload-simple", onClick: () => setUploadFor("epf")};
        if (key === "ppf") return {label: "Add deposit", icon: "ph-sparkle", onClick: () => askAssistant("I want to add a new PPF deposit.")};
        return {
            label: "Add purchase",
            icon: "ph-sparkle",
            onClick: () => askAssistant(`I want to add a new ${ASSET_LABEL[key]} purchase.`),
        };
    };
    const renderCardActions = (key: string, label: string) => (
        <div className={style.assetCardActions} role="group" aria-label={`${label} actions`}>
            {iconsFor(key).map((a) => (
                <button
                    key={a.title}
                    type="button"
                    className={`btn btn-icon ${style.assetCardActionBtn}`}
                    title={a.title}
                    aria-label={`${a.title} · ${label}`}
                    onClick={a.onClick}
                >
                    <i className={`ph ${a.icon}`} aria-hidden="true"/>
                </button>
            ))}
        </div>
    );
    const renderCardFooter = (key: string, route: string) => {
        const p = primaryFor(key, route);
        return (
            <div className={style.assetCardFooter}>
                <button type="button" className={`btn btn-ghost ${style.assetCardPrimary}`} onClick={p.onClick}>
                    <i className={`ph ${p.icon}`} aria-hidden="true"/>{p.label}
                </button>
                <span className={style.spacer}/>
                <button type="button" className={style.assetCardOpen} onClick={() => navigate(route)}>
                    Open <i className="ph ph-arrow-right" aria-hidden="true"/>
                </button>
            </div>
        );
    };

    const today = useMemo(
        () =>
            new Intl.DateTimeFormat("en-IN", {
                timeZone: "Asia/Kolkata",
                weekday: "short",
                day: "numeric",
                month: "short",
            }).format(new Date()),
        [],
    );

    // ak-n18d: same path as every other Connect (installed-app window + return watch).
    const openKite = () => void beginReconnect();

    // Split the hero amount into whole and decimal halves — the design
    // puts the paise fraction at a smaller font. We do the split on the
    // formatted string so precision is identical to Nocturne's reveal.
    const splitAmount = (value: number): {whole: string; decimal: string} => {
        const txt = formatCurrency(value);
        const dot = txt.lastIndexOf(".");
        if (dot === -1) return {whole: txt, decimal: ""};
        return {whole: txt.slice(0, dot), decimal: txt.slice(dot)};
    };
    const heroAmt = portfolioTotals ? splitAmount(portfolioTotals.currentValue) : null;

    const realized = state.realizedPnl;
    const fo = state.foSummary;

    return (
        <div className={style.page}>
            {/* ── Hero + trend chart ── */}
            <section className={style.heroRow}>
                <div className={style.heroCol}>
                    <div className={style.heroHeader}>
                        <span className={style.heroKicker}>Total asset value</span>
                        <span className={style.heroDate}>{today}</span>
                        <button
                            type="button"
                            onClick={globalInvestmentRefresh}
                            className={`btn btn-ghost ${style.refreshBtn}`}
                        >
                            <i className="ph ph-arrow-clockwise"/>
                            <span>Refresh all</span>
                        </button>
                    </div>
                    {portfolioTotals && heroAmt ? (
                        <>
                            <div
                                className={style.heroAmount}
                                title={portfolioTotals.partial
                                    ? `At least ₹${formatCurrency(portfolioTotals.currentValue)} · ${partialNote(portfolioTotals)}`
                                    : `₹${formatCurrency(portfolioTotals.currentValue)}`}
                            >
                                {/* ak-rrrr: unpriced holdings → a lower bound, marked "≥". */}
                                <span className={style.heroWhole}>{portfolioTotals.partial ? "≥ " : ""}₹{heroAmt.whole}</span>
                                <span className={style.heroDecimal}>{heroAmt.decimal}</span>
                            </div>
                            {portfolioTotals.partial && (
                                <span className={style.heroNote}>{partialNote(portfolioTotals)}</span>
                            )}
                            {!portfolioTotals.partial && portfolioTotals.staleHoldings > 0 && (
                                <span className={style.heroNote}>{staleNote(portfolioTotals.priceAsOf)}</span>
                            )}
                        </>
                    ) : (
                        // ak-s74k: never a partial sum or the ₹0 placeholder.
                        <div
                            className={style.heroAmount}
                            title={portfolioReadiness === "error"
                                ? "Some holdings failed to load — total unknown"
                                : "Loading holdings…"}
                        >
                            <span className={`${style.heroWhole} ${style.heroUnknown}`}>—</span>
                        </div>
                    )}
                    {portfolioReadiness === "error" && (
                        <div className={style.heroNote}>
                            Couldn't load all holdings ·{" "}
                            <button type="button" className={style.heroRetry} onClick={retryPortfolio}>
                                Retry
                            </button>
                        </div>
                    )}
                    {portfolioTotals && portfolioStale && (
                        <div className={style.heroNote} title="The last refresh failed for at least one asset">
                            <i className="ph ph-warning" aria-hidden/> Refresh failed · showing last loaded values
                        </div>
                    )}
                    <div className={style.heroMetrics}>
                        <div className={style.heroMetric}>
                            <span className={style.heroMetricLabel}>Today</span>
                            <span
                                className={style.heroMetricValue}
                                style={{color: dayChangeKnown ? (moneyColor(dayChange, CLR_GAIN, CLR_LOSS) ?? "var(--color-neutral-500)") : "var(--color-neutral-500)"}}
                                title={dayTitle}
                            >
                                {dayChangeKnown
                                    ? signedMoney(dayChange, {compact: true})
                                    : "—"}
                                {dayChangeKnown && serverDay.present && serverDay.percent !== null && (
                                    <span className={style.heroMetricPct}>
                                        {" "}{serverDay.percent >= 0 ? "+" : "−"}{Math.abs(serverDay.percent).toFixed(2)}%
                                    </span>
                                )}
                                {dayChangeKnown && !serverDay.present && portfolioTotals && !portfolioTotals.partial && portfolioTotals.currentValue > 0 && (
                                    <span className={style.heroMetricPct}>
                                        {" "}{dayChange >= 0 ? "+" : "−"}{Math.abs((dayChange / portfolioTotals.currentValue) * 100).toFixed(2)}%
                                    </span>
                                )}
                            </span>
                        </div>
                        <div className={style.heroMetric}>
                            <span className={style.heroMetricLabel}>Change</span>
                            {portfolioTotals && portfolioTotals.profit !== null && portfolioTotals.profitPct !== null ? (
                                <span
                                    className={style.heroMetricValue}
                                    style={{color: moneyColor(portfolioTotals.profit, CLR_GAIN, CLR_LOSS)}}
                                >
                                    {signedMoney(portfolioTotals.profit)}
                                    <span className={style.heroMetricPct}>
                                        {" "}{portfolioTotals.profit >= 0 ? "+" : "−"}{Math.abs(portfolioTotals.profitPct).toFixed(2)}%
                                    </span>
                                </span>
                            ) : (
                                <span className={`${style.heroMetricValue} ${style.heroUnknown}`}>—</span>
                            )}
                        </div>
                        <div className={style.heroMetric}>
                            <span className={style.heroMetricLabel}>Invested</span>
                            <span className={`${style.heroMetricValue} ${portfolioTotals ? "" : style.heroUnknown}`}>
                                {portfolioTotals ? `${portfolioTotals.investedPartial ? "≥ " : ""}₹${formatCurrency(portfolioTotals.invested)}` : "—"}
                            </span>
                        </div>
                    </div>
                </div>

                <div className={style.trendCol}>
                    <div className={style.trendHeader}>
                        <span className={style.trendTitle}>Portfolio value</span>
                        <span className={style.trendRange}>
                            {trendPaths?.startLabel && trendPaths?.endLabel
                                ? `${trendPaths.startLabel} – ${trendPaths.endLabel} · all assets`
                                : `Last ${RANGE_OPTS.find((r) => r.days === rangeDays)?.label ?? `${rangeDays}D`} · all assets`}
                        </span>
                        <span className={style.spacer}/>
                        <div className={style.trendRangeToggle} role="group" aria-label="Chart view">
                            {([["total", "Total"], ["assets", "By asset"]] as const).map(([v, label]) => (
                                <button
                                    key={v}
                                    type="button"
                                    aria-pressed={trendView === v}
                                    onClick={() => setTrendView(v)}
                                    className={`${style.trendRangeOpt} ${trendView === v ? style.trendRangeOptActive : ""}`}
                                >
                                    {label}
                                </button>
                            ))}
                        </div>
                        <div className={style.trendRangeToggle} role="tablist" aria-label="Range">
                            {RANGE_OPTS.map((r) => (
                                <button
                                    key={r.label}
                                    type="button"
                                    role="tab"
                                    aria-selected={rangeDays === r.days}
                                    aria-busy={rangeDays === r.days && trendLoading}
                                    onClick={() => setRangeDays(r.days)}
                                    className={`${style.trendRangeOpt} ${rangeDays === r.days ? style.trendRangeOptActive : ""} ${rangeDays === r.days && trendLoading ? style.trendRangeOptLoading : ""}`}
                                >
                                    {r.label}
                                </button>
                            ))}
                        </div>
                    </div>
                    {trendShort && !trendCold && !trendLoading && (
                        <span className={style.trendNote}>
                            This range reaches back further than the recorded history, so it shows everything
                            available.
                        </span>
                    )}
                    {trendPaths ? (
                        <>
                            <div
                                className={`${style.trendPlot} ${trendLoading ? style.trendPlotLoading : ""}`}
                                aria-busy={trendLoading}
                            >
                            <svg
                                viewBox="0 0 600 150"
                                preserveAspectRatio="none"
                                className={style.trendSvg}
                            >
                                <defs>
                                    <linearGradient id="feff9r-tg" x1="0" y1="0" x2="0" y2="1">
                                        <stop offset="0" stopColor="var(--color-accent)" stopOpacity="0.28"/>
                                        <stop offset="1" stopColor="var(--color-accent)" stopOpacity="0"/>
                                    </linearGradient>
                                </defs>
                                {trendView === "assets" ? assetPaths.map((a) => (
                                    <g key={a.type} stroke={ASSET_COLOR[SNAPSHOT_ASSET_KEY[a.type]] ?? "var(--color-neutral-400)"} fill="none">
                                        {a.path && (
                                            <path d={a.path} strokeWidth="1.5" vectorEffect="non-scaling-stroke" strokeLinejoin="round"/>
                                        )}
                                        {/* ak-8f1u: a one-point segment shows as a dot. */}
                                        {a.dots && (
                                            <path d={a.dots} strokeWidth="5" vectorEffect="non-scaling-stroke" strokeLinecap="round"/>
                                        )}
                                    </g>
                                )) : (<>
                                <path d={trendPaths.area} fill="url(#feff9r-tg)"/>
                                {trendPaths.gaps && (
                                    <path
                                        d={trendPaths.gaps}
                                        stroke="var(--color-neutral-600)"
                                        strokeWidth="1"
                                        strokeDasharray="2 3"
                                        vectorEffect="non-scaling-stroke"
                                        fill="none"
                                    />
                                )}
                                <path
                                    d={trendPaths.line}
                                    fill="none"
                                    stroke="var(--color-accent)"
                                    strokeWidth="1.75"
                                    vectorEffect="non-scaling-stroke"
                                    strokeLinejoin="round"
                                />
                                {trendPaths.dots && (
                                    <path
                                        d={trendPaths.dots}
                                        fill="none"
                                        stroke="var(--color-accent)"
                                        strokeWidth="5"
                                        vectorEffect="non-scaling-stroke"
                                        strokeLinecap="round"
                                    />
                                )}
                                {trendPaths.joins.map((j) => (
                                    <line
                                        key={j.date}
                                        x1={j.x}
                                        x2={j.x}
                                        y1="0"
                                        y2="150"
                                        stroke="var(--color-neutral-500)"
                                        strokeWidth="1"
                                        vectorEffect="non-scaling-stroke"
                                    />
                                ))}
                                </>)}
                            </svg>
                            {/* Review M1: an asset's first snapshot is a change of composition,
                                not a gain — the line breaks here and says so. ak-cyue: flips to
                                the left of the marker past the middle (was 70%) and wraps within
                                half the plot, so it never runs off a phone-width chart. */}
                            {trendView === "total" && trendPaths.joins.map((j) => (
                                <span
                                    key={j.date}
                                    className={`${style.trendJoinLabel} ${j.x > 300 ? style.trendJoinLabelLeft : ""}`}
                                    style={{left: `${(j.x / 600) * 100}%`}}
                                >
                                    {j.types.map((t) => ASSET_LABEL[SNAPSHOT_ASSET_KEY[t]] ?? t).join(", ")} added from here
                                </span>
                            ))}
                            </div>
                            {trendView === "assets" && assetPaths.length > 0 && (
                                <div className={style.trendAssetLegend}>
                                    {assetPaths.map((a) => {
                                        const key = SNAPSHOT_ASSET_KEY[a.type];
                                        return (
                                            <span key={a.type} className={style.trendAssetLegendItem}>
                                                <span
                                                    className={style.trendAssetSwatch}
                                                    style={{background: ASSET_COLOR[key] ?? "var(--color-neutral-400)"}}
                                                    aria-hidden
                                                />
                                                {ASSET_LABEL[key] ?? a.type}
                                            </span>
                                        );
                                    })}
                                    <span className={style.trendAssetLegendNote}>each from its own first snapshot · scale from ₹0</span>
                                </div>
                            )}
                            {/* ak-woby (ak-yr1w L1): start / end values like the design;
                                the gap note only when the line has a dashed gap. */}
                            <div className={style.trendFooter}>
                                <span className={style.trendFooterEnd}>{trendPaths.startLabel} · ₹{formatCompact(trendPaths.startValue)}</span>
                                <span className={style.trendFooterEnd}>{trendPaths.endLabel} · ₹{formatCompact(trendPaths.endValue)}</span>
                                {(trendPaths.gaps || trendHasWeekly) && (
                                    <span className={style.trendFooterCenter}>
                                        {[trendHasWeekly ? "Weekly points before 2026, daily after" : "", trendPaths.gaps ? TREND_GAP_NOTE : ""]
                                            .filter(Boolean).join(" · ")}
                                    </span>
                                )}
                            </div>
                        </>
                    ) : (
                        <div className={style.trendCold}>
                            {trendData?.failed ? (
                                // ak-alg5 W3: a failed load is not "Building your history".
                                <span role="alert" className={style.trendColdTitle}>
                                    Couldn't load your portfolio history{" "}
                                    <button type="button" className={`btn btn-ghost ${style.trendRetry}`} onClick={trendData.retry}>
                                        Retry
                                    </button>
                                </span>
                            ) : trendCold ? (
                                <>
                                    <span className={style.trendColdTitle}>Building your history</span>
                                    <span className={style.trendColdSub}>{TREND_EMPTY_HINT}</span>
                                </>
                            ) : (
                                <span className={style.trendColdTitle}>Loading…</span>
                            )}
                        </div>
                    )}
                </div>
            </section>

            {/* ── Allocation bar + legend ── */}
            <section className={style.allocation}>
                {/* ak-rrrr (review): say WHY there is no split, not an empty bar. */}
                {portfolioTotals?.partial && allocation.items.length === 0 && (
                    <span className={style.heroNote}>
                        Allocation unknown: {partialNote(portfolioTotals)}.
                    </span>
                )}
                <div className={style.allocationBar}>
                    {allocation.items.map((a) => (
                        <div
                            key={a.key}
                            title={`${a.label}: ${a.pct.toFixed(1)}% · ₹${formatCompact(a.value)}`}
                            className={style.allocationSeg}
                            style={{width: `${a.pct}%`, background: a.color}}
                        />
                    ))}
                </div>
                <div className={style.allocationLegend}>
                    {allocation.items.map((a) => (
                        <div key={a.key} className={style.allocationLegendItem}>
                            <span className={style.allocationLegendSwatch} style={{background: a.color}}/>
                            <span>{a.label}</span>
                            <span className={style.allocationLegendPct}>{a.pct.toFixed(1)}%</span>
                            <span className={style.allocationLegendValue}>₹{formatCompact(a.value)}</span>
                        </div>
                    ))}
                </div>
            </section>

            {/* ── Status strip: Kite / Funds / Reconciliation / Realized ── */}
            <section className={style.statusStrip}>
                <div
                    className={style.statusTile}
                    style={{boxShadow: `inset 0 0 0 1px color-mix(in srgb, ${CLR_WARN} 35%, transparent)`}}
                >
                    <div className={style.statusKicker}>
                        <i className="ph ph-plugs" style={{color: CLR_WARN, fontSize: 15}}/>
                        <span>Kite session</span>
                    </div>
                    <div className={style.statusValue}>
                        {kiteState.isAuthenticated ? "Connected" : "Expired — reconnect"}
                    </div>
                    <div className={style.statusFooter}>
                        <span>Tokens expire daily</span>
                        <button
                            type="button"
                            onClick={openKite}
                            className={`btn btn-primary ${style.statusBtn}`}
                        >
                            {kiteState.isAuthenticated ? "Refresh" : "Reconnect"}
                        </button>
                    </div>
                </div>

                {/* ak-oc5s: live Kite margins wired from /kite/margins
                    (ak-zai2 Bundle 2). Four display states:
                      (a) not connected  → placeholder + hint
                      (b) connected, loading or not checked → '—' + hint
                      (c) connected, data present  → equity-available
                                                     headline + breakdown
                      (d) connected, checked, no equity data → '—' +
                                                     "Margins unavailable" hint
                    All numeric reads are defensive (typeof-number) —
                    the BE pass-through may drop fields silently on Kite
                    drift. */}
                {(() => {
                    const marginsData = kiteState.margins.data;
                    const marginsLoading = kiteState.margins.loading;
                    const marginsChecked = kiteState.margins.checked;
                    const connected = kiteState.isAuthenticated;

                    // Reader helpers — tolerate drift.
                    const n = (v: unknown): number | null =>
                        typeof v === 'number' && Number.isFinite(v) ? v : null;
                    const equity = marginsData?.equity;
                    const commodity = marginsData?.commodity;
                    // ak-71dv slice 3 (L8): shared with the Stocks rail + Digest.
                    const equityAvail = kiteAvailableFunds(equity);
                    const commodityAvail = n(commodity?.available?.live_balance)
                        ?? n(commodity?.available?.cash);
                    const equityUtilised = n(equity?.utilised?.debits);
                    const commodityEnabled = commodity?.enabled === true
                        || typeof commodityAvail === 'number';

                    const notConnected = !connected;
                    const loadingFirst = connected && (marginsLoading || !marginsChecked);
                    const liveData = connected && marginsChecked && equityAvail !== null;
                    // The remaining branch (connected && checked && no equity data)
                    // falls through to the silent-fallback `else` below — now reachable
                    // after SET_MARGINS_FAILED flips checked:true on transport error.

                    let valueNode: React.ReactNode;
                    let valueStyle: React.CSSProperties;
                    let hintNode: React.ReactNode;

                    if (notConnected) {
                        valueNode = '—';
                        valueStyle = {color: 'var(--color-neutral-500)'};
                        hintNode = 'Connect Kite to see available funds';
                    } else if (loadingFirst) {
                        valueNode = '—';
                        valueStyle = {color: 'var(--color-neutral-500)'};
                        hintNode = 'Loading margins…';
                    } else if (liveData) {
                        valueNode = (
                            <span title={`₹${formatCurrency(equityAvail!)}`}>
                                ₹{formatCompact(equityAvail!)}
                            </span>
                        );
                        valueStyle = {};
                        // Hint composition: show commodity if enabled + used (equity)
                        // if non-zero. Keep compact — this tile is narrow.
                        const parts: string[] = [];
                        if (commodityEnabled && commodityAvail !== null && commodityAvail > 0) {
                            parts.push(`Commodity ₹${formatCompact(commodityAvail)}`);
                        }
                        if (equityUtilised !== null && equityUtilised > 0) {
                            parts.push(`Used ₹${formatCompact(equityUtilised)}`);
                        }
                        hintNode = parts.length > 0
                            ? `Equity available · ${parts.join(' · ')}`
                            : 'Equity available · Kite live';
                    } else {
                        // noData — BE unreachable (SET_MARGINS_FAILED path), or
                        // /kite/margins returned without an equity section
                        // (unusual). Fall back silently.
                        valueNode = '—';
                        valueStyle = {color: 'var(--color-neutral-500)'};
                        hintNode = 'Margins unavailable — retry on refresh';
                    }

                    return (
                        <div className={style.statusTile}>
                            <div className={style.statusKicker}>
                                <i className="ph ph-wallet" style={{fontSize: 15}}/>
                                <span>Available funds</span>
                            </div>
                            <div className={style.statusValue} style={valueStyle}>
                                {valueNode}
                            </div>
                            <span className={style.statusHint}>{hintNode}</span>
                        </div>
                    );
                })()}

                {/* ak-j8tc (ak-cipj companion): real-data Reconciliation
                    tile. Suppressed when `reconIssuesCount` is null
                    (not-yet-checked / transport failure) OR zero
                    (nothing to review) — honest empty state per bead
                    design. Click opens the review drawer in place
                    instead of navigating. */}
                {/* ak-m49e (N8): design status card — shown whenever the count
                    is KNOWN (0 included, "All matched"); null (not fetched /
                    failed) still shows nothing rather than a false 0. */}
                {reconIssuesCount !== null && (
                    <button
                        type="button"
                        onClick={() => setReconDialogOpen(true)}
                        className={`${style.statusTile} ${style.statusTileButton}`}
                    >
                        <div className={style.statusKicker}>
                            <i className="ph ph-arrows-left-right" style={{fontSize: 15}}/>
                            <span>Reconciliation</span>
                        </div>
                        <div className={style.statusValue}>
                            {reconIssuesCount === 0 ? "All matched" : `${reconIssuesCount} open`}
                        </div>
                        <span className={style.statusHint} style={{color: "var(--color-accent-300)"}}>
                            Zerodha vs statement{reconIssuesCount > 0 ? " · Review →" : ""}
                        </span>
                    </button>
                )}

                <div className={style.statusTile}>
                    <div className={style.statusKicker}>
                        <i className="ph ph-receipt" style={{fontSize: 15}}/>
                        <span>Realized gains</span>
                    </div>
                    <div className={style.statusLine}>
                        <span>
                            Equity P&amp;L{" "}
                            <span className={style.statusLineCount}>
                                {realized?.tradeCount ?? "—"}
                            </span>
                            {/* ak-gatr: sales with an unknown cost are not in this total. */}
                            {unknownCostCount(realized) > 0 && (
                                <span className={style.statusLineCount} title={unknownCostNote(unknownCostCount(realized))}>
                                    {" "}+ {unknownCostCount(realized)} cost unknown
                                </span>
                            )}
                        </span>
                        {/* ak-71dv slice 3 (L10): "—" until loaded (was a green
                            +₹0.00), and a zero reads neutral with no sign. */}
                        <span style={{color: moneyColorOrNeutral(knownRealizedPnL(realized), CLR_GAIN, CLR_LOSS)}}>
                            {/* ak-gatr: all sales cost-unknown means no known total, so a dash, not 0. */}
                            {signedMoneyOrDash(knownRealizedPnL(realized))}
                        </span>
                    </div>
                    <div className={style.statusLine}>
                        <span>
                            {/* ak-mawy (BE ak-qo35): realised only; open positions are on the Stocks F&O tab. */}
                            {FO_PNL_LABEL}{" "}
                            <span className={style.statusLineCount}>
                                {fo?.tradeCount ?? "—"}
                            </span>
                        </span>
                        <span style={{color: moneyColorOrNeutral(fo?.netPnL, CLR_GAIN, CLR_LOSS)}}>
                            {signedMoneyOrDash(fo?.netPnL)}
                        </span>
                    </div>
                </div>
            </section>

            {/* ── Today's Kite trades (ak-2k93) ──
                Hidden entirely when Kite isn't connected — not a placeholder,
                nothing to show. When connected: default-collapsed; expanding
                lazily fires /kite/trades (fetch only on OPEN edge; checked
                flag prevents re-fetch while section is already loaded).
                Table matches MSNList row pattern (compact, Nocturne tokens).
                BUY/SELL chip tinted with the shared oklch green/red triple. */}
            {kiteState.isAuthenticated && (() => {
                const tradesState = kiteState.trades;
                const trades = tradesState.data ?? [];
                // ak-beju (I5): a failed load is unknown, not "0".
                const countLabel = tradesState.checked && tradesState.data !== null ? String(trades.length) : "—";
                return (
                    <section className={style.tradesSection}>
                        <button
                            type="button"
                            onClick={handleToggleTrades}
                            aria-expanded={tradesExpanded}
                            className={style.tradesHeader}
                        >
                            <h4 className={style.sectionTitle}>Today's trades</h4>
                            <span className={style.tradesCount}>{countLabel}</span>
                            <span className={style.spacer}/>
                            <i
                                className={`ph ${tradesExpanded ? "ph-caret-up" : "ph-caret-down"}`}
                                style={{fontSize: 16, color: "var(--color-neutral-400)"}}
                            />
                        </button>
                        {tradesExpanded && (
                            <div className={style.tradesBody}>
                                {tradesState.loading ? (
                                    <div className={style.tradesEmpty}>Loading trades…</div>
                                ) : !tradesState.checked ? (
                                    // Pre-fetch state (shouldn't normally hit because
                                    // the toggle fires the fetch, but defensive).
                                    <div className={style.tradesEmpty}>—</div>
                                ) : tradesState.data === null ? (
                                    <div className={style.tradesEmpty}>
                                        Trades unavailable.{" "}
                                        {/* ak-beju review n2: an explicit retry. */}
                                        <button
                                            type="button"
                                            className="btn btn-ghost"
                                            onClick={() => void refreshTrades(false)}
                                        >
                                            Retry
                                        </button>
                                    </div>
                                ) : trades.length === 0 ? (
                                    <div className={style.tradesEmpty}>No trades today.</div>
                                ) : (
                                    <ScrollFade className={style.tradesTableWrap}>
                                        <table className={`${style.tradesTable} ${style.tradesCards}`}>
                                            <thead>
                                                <tr>
                                                    <th>Time</th>
                                                    <th>Symbol</th>
                                                    <th>Side</th>
                                                    <th className={style.tradesTh_num}>Qty</th>
                                                    <th className={style.tradesTh_num}>Price</th>
                                                    <th className={style.tradesTh_num}>Value</th>
                                                </tr>
                                            </thead>
                                            <tbody>
                                                {trades.map((t, i) => {
                                                    const {qty, px, value} = readTradeNums(t);
                                                    const side = (t.transaction_type || "").toUpperCase();
                                                    const isBuy = side === "BUY";
                                                    const isSell = side === "SELL";
                                                    const sideColor = isBuy ? CLR_GAIN : isSell ? CLR_LOSS : "var(--color-neutral-400)";
                                                    const ts = t.fill_timestamp
                                                        || t.exchange_timestamp
                                                        || t.order_timestamp
                                                        || "";
                                                    const rowKey = t.trade_id ?? `trade-${i}`;
                                                    return (
                                                        <tr key={rowKey}>
                                                            <td>{formatTradeTime(ts)}</td>
                                                            <td>
                                                                <span className={style.tradesSymbol}>
                                                                    {t.tradingsymbol ?? "—"}
                                                                </span>
                                                                {t.exchange && (
                                                                    <span className={style.tradesExch}>
                                                                        {" · "}{t.exchange}
                                                                    </span>
                                                                )}
                                                            </td>
                                                            <td>
                                                                <span
                                                                    className={style.sideChip}
                                                                    style={{
                                                                        color: sideColor,
                                                                        boxShadow: `inset 0 0 0 1px color-mix(in srgb, ${sideColor} 35%, transparent)`,
                                                                    }}
                                                                >
                                                                    {side || "—"}
                                                                </span>
                                                            </td>
                                                            <td className={style.tradesTd_num} data-label="Qty">{qty}</td>
                                                            <td className={style.tradesTd_num} data-label="@">
                                                                {px === null ? "—" : `₹${formatCurrency(px)}`}
                                                            </td>
                                                            <td className={style.tradesTd_num}>
                                                                {value === null ? "—" : `₹${formatCompact(value)}`}
                                                            </td>
                                                        </tr>
                                                    );
                                                })}
                                            </tbody>
                                        </table>
                                    </ScrollFade>
                                )}
                            </div>
                        )}
                    </section>
                );
            })()}

            {/* ── ak-ws2q: Today's orders (/kite/orders — ak-zi54 BE) ──
                Full order book across all statuses (OPEN / COMPLETE /
                CANCELLED / REJECTED / TRIGGER_PENDING), strict superset
                of Today's trades (filled only). Mirrors the trades
                section pattern: default-collapsed, LAZY fetch on expand
                edge, hidden entirely when !kite.isAuthenticated,
                silent transport errors (SET_ORDERS_FAILED flips the
                `checked` flag so the body renders "Orders unavailable"
                instead of a spinner). */}
            {kiteState.isAuthenticated && (() => {
                const ordersState = kiteState.orders;
                const orders = ordersState.data ?? [];
                const countLabel = ordersState.checked && ordersState.data !== null ? String(orders.length) : "—";
                return (
                    <section className={style.tradesSection}>
                        <button
                            type="button"
                            onClick={handleToggleOrders}
                            aria-expanded={ordersExpanded}
                            className={style.tradesHeader}
                        >
                            <h4 className={style.sectionTitle}>Today's orders</h4>
                            <span className={style.tradesCount}>{countLabel}</span>
                            <span className={style.spacer}/>
                            <i
                                className={`ph ${ordersExpanded ? "ph-caret-up" : "ph-caret-down"}`}
                                style={{fontSize: 16, color: "var(--color-neutral-400)"}}
                            />
                        </button>
                        {ordersExpanded && (
                            <div className={style.tradesBody}>
                                {ordersState.loading ? (
                                    <div className={style.tradesEmpty}>Loading orders…</div>
                                ) : !ordersState.checked ? (
                                    <div className={style.tradesEmpty}>—</div>
                                ) : ordersState.data === null ? (
                                    <div className={style.tradesEmpty}>
                                        Orders unavailable. Retry by closing and reopening this section.
                                    </div>
                                ) : orders.length === 0 ? (
                                    <div className={style.tradesEmpty}>No orders today.</div>
                                ) : (
                                    <ScrollFade className={style.tradesTableWrap}>
                                        <table className={`${style.tradesTable} ${style.ordersCards}`}>
                                            <thead>
                                                <tr>
                                                    <th>Time</th>
                                                    <th>Symbol</th>
                                                    <th>Side</th>
                                                    <th>Type</th>
                                                    <th>Status</th>
                                                    <th className={style.tradesTh_num}>Qty</th>
                                                    <th className={style.tradesTh_num}>Price</th>
                                                </tr>
                                            </thead>
                                            <tbody>
                                                {orders.map((o, i) => {
                                                    const {qty, filled, pending, limit, trigger, avg} = readOrderNums(o);
                                                    const side = (o.transaction_type || "").toUpperCase();
                                                    const isBuy = side === "BUY";
                                                    const isSell = side === "SELL";
                                                    const sideColor = isBuy ? CLR_GAIN : isSell ? CLR_LOSS : "var(--color-neutral-400)";
                                                    const status = (o.status || "—").toUpperCase();
                                                    const statusColor = orderStatusColor(o.status);
                                                    const ts = o.order_timestamp
                                                        || o.exchange_timestamp
                                                        || o.exchange_update_timestamp
                                                        || "";
                                                    const rowKey = o.order_id ?? `order-${i}`;
                                                    // Prefer avg_price (when FILLED gives a real fill price),
                                                    // else the limit price, else the trigger (for SL / SL-M
                                                    // orders where there's no limit set). Never NaN.
                                                    const displayPx =
                                                        avg !== null ? avg :
                                                        limit !== null && limit !== 0 ? limit :
                                                        trigger !== null ? trigger :
                                                        null;
                                                    // Qty breakdown: "N" for fully-matched, "F/N" when partial,
                                                    // to surface progress at a glance for OPEN orders.
                                                    const qtyLabel =
                                                        filled > 0 && filled < qty
                                                            ? `${filled}/${qty}`
                                                            : qty > 0 ? String(qty) : (filled || pending || "—").toString();
                                                    // ak-ue5q: order rows are clickable → drill-down
                                                    // modal. Guarded by order_id presence (Kite rows
                                                    // without an id can't be drilled). Keyboard-
                                                    // accessible via tabIndex + Enter/Space handler.
                                                    const drillable = typeof o.order_id === "string" && o.order_id.length > 0;
                                                    const openDrill = () => {
                                                        if (drillable) setDrillOrder(o);
                                                    };
                                                    return (
                                                        <tr
                                                            key={rowKey}
                                                            className={drillable ? style.rowDrillable : undefined}
                                                            tabIndex={drillable ? 0 : undefined}
                                                            role={drillable ? "button" : undefined}
                                                            aria-label={
                                                                drillable
                                                                    ? `Open drill-down for order ${o.order_id}`
                                                                    : undefined
                                                            }
                                                            onClick={drillable ? openDrill : undefined}
                                                            onKeyDown={
                                                                drillable
                                                                    ? (ev) => {
                                                                        if (ev.key === "Enter" || ev.key === " ") {
                                                                            ev.preventDefault();
                                                                            openDrill();
                                                                        }
                                                                    }
                                                                    : undefined
                                                            }
                                                        >
                                                            <td>{formatTradeTime(ts)}</td>
                                                            <td>
                                                                <span className={style.tradesSymbol}>
                                                                    {o.tradingsymbol ?? "—"}
                                                                </span>
                                                                {o.exchange && (
                                                                    <span className={style.tradesExch}>
                                                                        {" · "}{o.exchange}
                                                                    </span>
                                                                )}
                                                            </td>
                                                            <td>
                                                                <span
                                                                    className={style.sideChip}
                                                                    style={{
                                                                        color: sideColor,
                                                                        boxShadow: `inset 0 0 0 1px color-mix(in srgb, ${sideColor} 35%, transparent)`,
                                                                    }}
                                                                >
                                                                    {side || "—"}
                                                                </span>
                                                            </td>
                                                            <td className={style.orderTypeCell}>
                                                                {o.order_type ?? "—"}
                                                            </td>
                                                            <td>
                                                                <span
                                                                    className={style.sideChip}
                                                                    style={{
                                                                        color: statusColor,
                                                                        boxShadow: `inset 0 0 0 1px color-mix(in srgb, ${statusColor} 35%, transparent)`,
                                                                    }}
                                                                    title={o.status_message || undefined}
                                                                >
                                                                    {status}
                                                                </span>
                                                            </td>
                                                            <td className={style.tradesTd_num} data-label="Qty">{qtyLabel}</td>
                                                            <td className={style.tradesTd_num}>
                                                                {displayPx !== null ? `₹${formatCurrency(displayPx)}` : "—"}
                                                            </td>
                                                        </tr>
                                                    );
                                                })}
                                            </tbody>
                                        </table>
                                    </ScrollFade>
                                )}
                            </div>
                        )}
                    </section>
                );
            })()}

            {/* ── Market-linked (Stocks / MF / NPS) ── */}
            <section className={style.cardsSection}>
                <div className={style.sectionHeader}>
                    <h4 className={style.sectionTitle}>Market-linked</h4>
                    <span className={style.sectionSub}>Stocks, mutual funds, NPS · priced daily</span>
                </div>
                <div className={style.cardsGrid}>
                    {assetCards.msn.map((c) => (
                        <div key={c.key} className={style.assetCard}>
                            <div className={style.assetCardHead}>
                                <span className={style.assetCardSwatch} style={{background: c.color}}/>
                                <button type="button" className={style.assetCardName} onClick={() => navigate(c.route)}>
                                    {c.label}
                                </button>
                                <span className={style.assetCardCount}>
                                    {c.loaded && c.count ? `${c.count} holdings` : ""}
                                </span>
                                <span className={style.spacer}/>
                                {renderCardActions(c.key, c.label)}
                            </div>
                            <span
                                className={style.assetCardValue}
                                title={c.loaded && c.currentValue === null ? unpricedNote(c.unpricedCount) : undefined}
                            >
                                {c.loaded && c.currentValue !== null ? `₹${formatCompact(c.currentValue)}` : "—"}
                            </span>
                            {c.loaded && c.currentValue === null && (
                                <span className={style.assetCardNote}>{unpricedNote(c.unpricedCount)}</span>
                            )}
                            {c.loaded && c.currentValue !== null && c.staleCount > 0 && (
                                <span className={style.assetCardNote}>{staleNote(c.priceAsOf)}</span>
                            )}
                            {c.loaded && (
                            <div className={style.assetCardGrid}>
                                <div className={style.assetCardCell}>
                                    <span className={style.assetCardCellLabel}>Invested</span>
                                    <span className={style.assetCardCellValue}>
                                        {c.invested === null ? "—" : `₹${formatCompact(c.invested)}`}
                                    </span>
                                </div>
                                <div className={style.assetCardCell}>
                                    <span className={style.assetCardCellLabel}>Change</span>
                                    <span
                                        className={style.assetCardCellValue}
                                        style={c.change === null ? undefined : {color: moneyColor(c.change, CLR_GAIN, CLR_LOSS)}}
                                    >
                                        {c.change === null ? "—" : signedMoney(c.change, {compact: true})}
                                    </span>
                                </div>
                                <div className={style.assetCardCell}>
                                    <span className={style.assetCardCellLabel}>Change %</span>
                                    <span
                                        className={style.assetCardCellValue}
                                        style={c.changePct === null ? undefined : {color: c.changePct >= 0 ? CLR_GAIN : CLR_LOSS}}
                                    >
                                        {c.changePct === null ? "—" : `${c.changePct >= 0 ? "+" : "−"}${Math.abs(c.changePct).toFixed(2)}%`}
                                    </span>
                                </div>
                            </div>
                            )}
                            {renderCardFooter(c.key, c.route)}
                        </div>
                    ))}
                </div>
            </section>

            {/* ── Kite monitoring (ak-166j) ──
                GTT + Alerts card wiring /kite/gtts + /kite/alerts +
                /kite/alerts/<uuid>/history. Hidden entirely when Kite
                isn't connected (handled inside KiteMonitoring). Lazy
                fetches per sub-tab activation. */}
            <KiteMonitoring/>

            {/* ── Watchlist (ak-i0zq / ak-05af BE / ak-v55t BE) ──
                Persistent symbol list with 30s LTP polling. ak-9dy3: shown
                with or without a Kite session (BE prices it from NSE /
                Upstox / Yahoo / bhavcopy); Kite-only GTT + alerts stay
                gated inside KiteMonitoring above. */}
            <Watchlist/>

            {/* ── Fixed-return & physical (EPF / PPF / Gold) ── */}
            <section className={style.cardsSection}>
                <div className={style.sectionHeader}>
                    <h4 className={style.sectionTitle}>Fixed-return &amp; physical</h4>
                    <span className={style.sectionSub}>EPF, PPF, gold · accrual and compounded growth</span>
                </div>
                <div className={style.cardsGrid}>
                    {assetCards.epg.map((c) => {
                        // ak-m49e (N11): the design's CAGR (EPF/PPF) / Return (Gold)
                        // — the SAME derivation the asset page hero uses.
                        const hero = deriveHero(c.key as EpgAssetKey, state.summaries[c.key] as EPGResponse | undefined);
                        // ak-52lq: BE XIRR when sent; the old CAGR/Return is the fallback.
                        const ret = epgReturnMetric(c.key as EpgAssetKey, state.summaries[c.key], hero.changePercent);
                        return (
                        <div key={c.key} className={`${style.assetCard} ${style.assetCardEpg}`}>
                            <div className={style.assetCardHead}>
                                <span className={style.assetCardSwatch} style={{background: c.color}}/>
                                <button type="button" className={style.assetCardName} onClick={() => navigate(c.route)}>
                                    {c.label}
                                </button>
                                <span className={style.spacer}/>
                                {renderCardActions(c.key, c.label)}
                            </div>
                            <div className={style.assetCardEpgBody}>
                                <span
                                    className={style.assetCardValue}
                                    title={c.loaded && c.currentValue === null ? epgUnknownTitle(c.key as EpgAssetKey, c.unpricedCount, hero.employerMissing) : undefined}
                                >
                                    {c.loaded && c.currentValue !== null ? `₹${formatCompact(c.currentValue)}` : "—"}
                                </span>
                                {/* ak-rtwd / ak-m4k2: unpriced gold or a missing EPF/PPF rate → value unknown, cost still known. */}
                                {c.loaded && c.currentValue === null && (
                                    <span className={style.assetCardNote}>
                                        {epgUnknownShort(c.key as EpgAssetKey, hero.employerMissing)} · invested {c.invested === null ? "—" : `₹${formatCompact(c.invested)}`}
                                    </span>
                                )}
                                {c.loaded && hero.hasData && (
                                <span
                                    className={style.assetCardEpgPct}
                                    style={{color: ret.percent === null ? "var(--color-neutral-500)" : ret.percent >= 0 ? CLR_GAIN : CLR_LOSS}}
                                    title={ret.title}
                                >
                                    {ret.percent === null ? "—" : `${ret.percent >= 0 ? "+" : "−"}${Math.abs(ret.percent).toFixed(2)}%`}
                                    <span className={style.assetCardEpgPctLabel}>{ret.label}</span>
                                </span>
                                )}
                            </div>
                            <div className={style.assetCardEpgBar} aria-hidden="true">
                                <div
                                    className={style.assetCardEpgBarFill}
                                    style={{
                                        width: c.currentValue !== null && c.currentValue > 0 && c.invested !== null
                                            ? `${Math.min(100, (c.invested / c.currentValue) * 100)}%`
                                            : "0%",
                                    }}
                                />
                                {/* ak-woby (yr1w L7): the earned part in the asset colour, as in the design. */}
                                {c.currentValue !== null && c.invested !== null && c.currentValue > c.invested && (
                                    <div className={style.assetCardEpgBarEarned} style={{background: c.color}}/>
                                )}
                            </div>
                            {c.loaded && (
                            <div className={style.assetCardEpgMeta}>
                                <span>Invested {c.invested === null ? "—" : `₹${formatCompact(c.invested)}`}</span>
                                <span>Earned {signedMoneyOrDash(c.change, {compact: true})}</span>
                            </div>
                            )}
                            {renderCardFooter(c.key, c.route)}
                        </div>
                        );
                    })}
                </div>
            </section>

            {/* ak-ue5q: per-order drill-down modal. Opened from a
                clickable row in Today's orders. Renders null when
                closed; parent discards the order object on close so
                the next open re-fetches history + trades from scratch
                (same no-cache drill-down posture as AlertHistoryModal). */}
            {/* ak-m49e: card dialogs (upload: ak-qjdw dialog; rates: shared modal). */}
            <KiteSyncDialog
                open={kiteSyncOpen}
                onClose={() => setKiteSyncOpen(false)}
                onApplied={() => refreshAsset("stocks")}
            />
            {uploadFor && (
                <FileUploadDialog open onClose={() => setUploadFor(null)} asset={uploadFor}/>
            )}
            <RatesModal
                open={ratesFor !== null}
                onClose={() => setRatesFor(null)}
                data={ratesFor?.data}
                title={ratesFor?.key ?? ""}
            />
            <OrderDrillDownModal
                open={drillOrder !== null}
                order={drillOrder}
                onClose={() => setDrillOrder(null)}
            />

            {/* ak-j8tc: reconciliation review drawer. Opened from the
                status-strip Reconciliation tile above. onResolved
                decrements the local count so the tile updates
                without a round-trip; auto-disappears at 0 per the
                "honest empty state" design. */}
            <ReconciliationDialog
                open={reconDialogOpen}
                onClose={() => setReconDialogOpen(false)}
                onResolved={() => {
                    setReconIssuesCount((prev) =>
                        prev === null ? null : Math.max(0, prev - 1),
                    );
                }}
            />
        </div>
    );
};

export default InvestmentsLanding;
