import {useEffect, useMemo, useState} from "react";
import {ReactSearchAutocomplete} from "react-search-autocomplete";
import MSNList from "./MSNList.tsx";
import MSNDetails from "./MSNDetails.tsx";
import RealizedPnL from "./RealizedPnL.tsx";
import FOSection from "./FOSection.tsx";
import MFOrders from "./MFOrders.tsx";
import MFSips from "./MFSips.tsx";
import ObjectDetailsDialog from "./ObjectDetailsDialog.tsx";
import InvestmentEmails from "../InvestmentEmails/InvestmentEmails.tsx";
import DestructiveConfirmDialog from "../DestructiveConfirmDialog/DestructiveConfirmDialog.tsx";
import {deleteAllSpecFor} from "../../utils/assetDelete.ts";
import {useMSNContext} from "../../contexts/MSNContext.tsx";
import {useKite} from "../../contexts/KiteContext.tsx";
import {useAgentChatBridge} from "../../contexts/AgentChatBridgeContext.tsx";
import AssetDetailShell, {type AssetAction, type HeroMetric} from "../AssetDetail/AssetDetailShell.tsx";
import {fetchSecurityScheme} from "../../services/investmentService.ts";
import {getRowDayChangeAmount} from "../../utils/holdings.ts";
import {formatCompact, formatCurrency} from "../WealthDigest/formatters.ts";
import type {MSNListResponse, MSNSummaryResponse} from "../../utils/interfaces.ts";
import style from "./MSNHome.module.scss";

/**
 * FE-4 (ak-gkqp) Investment detail — MSN variants (Stocks / MF / NPS).
 *
 * Replaces the pre-FE-4 MUI composition with a single Nocturne-native page
 * parameterized by asset type, not forked. Routes mapped by the parent
 * `InvestmentDetail.tsx` from `/investments/:asset` → `state.selectedCard.*`.
 *
 * Preserves EVERY authoritative computation from the pre-FE-4 stack:
 * - Hero day change sums BE-authoritative per-row `getRowDayChangeAmount`
 *   (same discipline as ak-7mru CRITICAL fix + ak-ff9r landing). Strict
 *   `dayChangeKnown`: no holdings → false; any null row → false; every row
 *   finite → true. When false, Today renders '—' with the design's
 *   "No day basis yet — unknown, not flat" title (§23 rule #3).
 * - MSNList / MSNDetails / RealizedPnL / FOSection continue to consume
 *   `getRowCurrentValue` / `getRowInvested` / `getRowUnrealizedPnL` /
 *   `getRowDayChangeAmount` / `isDayChangeKnown` directly on rows — never
 *   re-derive from average × qty (would break Overseer's reconcile
 *   invariant; see `utils/holdings.ts` policy chain).
 *
 * MSNSummary.tsx (EPG uses it for FE-5) is NOT touched here; the hero
 * surface is inlined in this file so EPGHome keeps working untouched until
 * FE-5 lands.
 */

const sortByCaseInsensitive = (a: string, b: string) => a.localeCompare(b);

type MsnAsset = "stocks" | "mf" | "nps";
type MsnView = "holdings" | "equity" | "fo" | "orders" | "sips" | "emails";

/**
 * ak-hbsr: "Look up" links beside the Holdings heading (design replaces the
 * old tab strip). MF keeps its Kite-sourced Orders / SIPs views (ak-ktf4;
 * live-only, no design screen) as look-up links so nothing is lost.
 */
const lookupsFor = (asset: MsnAsset): {key: MsnView; label: string}[] => {
    if (asset === "stocks") {
        return [
            {key: "equity", label: "Equity history"},
            {key: "fo", label: "F&O history"},
            {key: "emails", label: "Emails"},
        ];
    }
    if (asset === "mf") {
        return [
            {key: "orders", label: "Orders"},
            {key: "sips", label: "SIPs"},
            {key: "emails", label: "Emails"},
        ];
    }
    return [{key: "emails", label: "Emails"}];
};

// Design `ADD` prompts — "Add purchase" hands off to the Investment
// Assistant, which shows a permission card before anything is written.
const ADD_PROMPT: Partial<Record<MsnAsset, string>> = {
    mf: "I want to add a new Mutual Fund investment.",
    nps: "I want to add a new NPS investment.",
};

/**
 * Hero summary aggregation — MSN only (stocks/mf/nps). Reads the active
 * asset's summary + list, derives the day change from per-row helpers.
 */
function deriveMsnHero(
    summary: MSNSummaryResponse | undefined,
    list: MSNListResponse[] | undefined,
): {
    currentValue: number;
    invested: number;
    profit: number;
    profitPct: number;
    dayChange: number;
    dayChangeKnown: boolean;
    count: number;
} {
    const currentValue = Number(summary?.currentValue) || 0;
    const invested = Number(summary?.totalValue) || 0;
    const profit = Number(summary?.changeAmount) || 0;
    const profitPct = invested !== 0 ? (profit / invested) * 100 : 0;
    const count = Number(summary?.count) || 0;

    let dayChange = 0;
    let anyRows = false;
    let anyUnknown = false;
    (list || []).forEach((row) => {
        anyRows = true;
        const amt = getRowDayChangeAmount(row);
        if (amt === null) {
            anyUnknown = true;
            return;
        }
        dayChange += amt;
    });
    const dayChangeKnown = anyRows && !anyUnknown;
    if (!dayChangeKnown) dayChange = 0;

    return {currentValue, invested, profit, profitPct, dayChange, dayChangeKnown, count};
}

const MSNHome = () => {
    const {
        state,
        fetchAndSetUserSecurities,
        fetchAndSetSearchItems,
        fetchAndSetSummary,
        deleteComplete,
        getServiceType,
        getContextKey,
        fetchAndSetRealizedPnL,
        fetchAndSetFOSummary,
    } = useMSNContext();
    const {syncHoldings} = useKite();
    const {setCommand} = useAgentChatBridge();

    const [searchItems, setSearchItems] = useState<MSNListResponse[]>([]);
    const [detailState, setDetailState] = useState<MSNListResponse | undefined>(undefined);
    const [showDetails, setShowDetails] = useState(false);
    const [objectDialogOpen, setObjectDialogOpen] = useState(false);
    const [schemeData, setSchemeData] = useState<any>({});
    const [deleteConfirmation, setDeleteConfirmation] = useState(false);
    const [view, setView] = useState<MsnView>("holdings");

    const contextKey = getContextKey();
    const summary = state.summaries[contextKey] as MSNSummaryResponse | undefined;
    const list = state.lists[contextKey] as MSNListResponse[] | undefined;

    // Which MSN asset is active, derived from legacy selectedCard booleans.
    const assetKey: MsnAsset | null = state.selectedCard.stocks
        ? "stocks"
        : state.selectedCard.mf
            ? "mf"
            : state.selectedCard.nps
                ? "nps"
                : null;

    const assetTitle = assetKey === "stocks" ? "Stocks" : assetKey === "mf" ? "Mutual Funds" : "NPS";
    // ak-k9d8: the dialog word and the delete target come from this ONE spec.
    // No resolved asset → no delete (never fall back to a default asset).
    const deleteSpec = assetKey ? deleteAllSpecFor(assetKey) : null;

    useEffect(() => {
        fetchAndSetUserSecurities();
        fetchAndSetSearchItems()
            .then((response) => setSearchItems(response))
            .catch(() => setSearchItems([]));
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    useEffect(() => {
        // Stocks-only history fetches.
        if (state.selectedCard.stocks) {
            fetchAndSetRealizedPnL();
            fetchAndSetFOSummary();
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [state.selectedCard.stocks]);

    // Reset view + details when the asset changes under us.
    useEffect(() => {
        setView("holdings");
        setShowDetails(false);
        setDetailState(undefined);
    }, [assetKey]);

    const hero = useMemo(() => deriveMsnHero(summary, list), [summary, list]);

    const handleOnSelect = async (item: any) => {
        try {
            const code = assetKey === "mf" || assetKey === "nps" ? item.code : item.name;
            const res = await fetchSecurityScheme(getServiceType(), code);
            setSchemeData(res.data);
            setObjectDialogOpen(true);
        } catch (e) {
            console.error("Error fetching security scheme:", e);
        }
    };

    const handleRowClick = (code: string) => {
        if (!list) return;
        const row = list.find((r) =>
            assetKey === "nps"
                ? r.info.name === code
                : assetKey === "mf"
                    ? r.info.companyName === code
                    : r.buyCode === code,
        );
        if (row) {
            setDetailState(row);
            setShowDetails(true);
        }
    };

    const closeDetails = () => {
        setShowDetails(false);
        setDetailState(undefined);
    };

    const handleViewChange = (key: string) => {
        closeDetails();
        setView(key as MsnView);
    };

    const handleRefresh = () => {
        const serviceType = getServiceType();
        fetchAndSetSummary(serviceType, true);
        fetchAndSetUserSecurities(true);
        if (assetKey === "stocks") {
            fetchAndSetRealizedPnL(true);
            fetchAndSetFOSummary(true);
        }
    };

    const emailCategory = "investment_confirmation";
    const emailServiceTypeFilter =
        assetKey === "stocks" ? "Stocks" : assetKey === "mf" ? "Mutual_Funds" : assetKey === "nps" ? "NPS" : undefined;

    // Precompute sorted items for search autocomplete (library expects
    // `{id, name}` shape). Keeps the autocomplete alphabetized.
    const sortedSearchItems = useMemo(
        () => [...searchItems].sort((a, b) => sortByCaseInsensitive((a as any).name || "", (b as any).name || "")),
        [searchItems],
    );

    if (!summary || !list || !assetKey) return <div className={style.empty}/>;

    const signedInr = (v: number) => `${v >= 0 ? "+" : "−"}₹${formatCurrency(Math.abs(v))}`;
    const toneOf = (v: number) => (v > 0 ? "positive" : v < 0 ? "negative" : undefined) as
        | "positive"
        | "negative"
        | undefined;

    // ── Hero metrics (design: Invested · Change · % Change; Stocks adds
    // Count · Realized P&L · F&O P&L). "Today" is kept from FE-4: it is
    // BE-authoritative and shows "—" when the day basis is unknown.
    const metrics: HeroMetric[] = [
        {label: "Invested", value: `₹${formatCurrency(hero.invested)}`},
        {label: "Change", value: signedInr(hero.profit), tone: toneOf(hero.profit)},
        {
            label: "% Change",
            value: `${hero.profitPct >= 0 ? "+" : "−"}${Math.abs(hero.profitPct).toFixed(2)}%`,
            tone: toneOf(hero.profitPct),
        },
        {
            label: "Today",
            value: hero.dayChangeKnown
                ? `${hero.dayChange >= 0 ? "+" : "−"}₹${formatCompact(Math.abs(hero.dayChange))}`
                : "—",
            tone: hero.dayChangeKnown ? toneOf(hero.dayChange) : "muted",
            title: hero.dayChangeKnown
                ? "Day change across holdings with a known day basis"
                : "No day basis yet — unknown, not flat",
        },
    ];
    if (assetKey === "stocks") {
        metrics.push({label: "Count", value: String(hero.count)});
        if (state.realizedPnl && state.realizedPnl.tradeCount > 0) {
            metrics.push({
                label: "Realized P&L",
                value: signedInr(state.realizedPnl.netRealizedPnL),
                tone: toneOf(state.realizedPnl.netRealizedPnL),
            });
        }
        if (state.foSummary && state.foSummary.tradeCount > 0) {
            metrics.push({
                label: "F&O P&L",
                value: signedInr(state.foSummary.netPnL),
                tone: toneOf(state.foSummary.netPnL),
            });
        }
    }

    // ── Action row (design order). Every button does something real today;
    // Upload is omitted until ak-qjdw wires the statement upload flow.
    const actions: AssetAction[] = [
        {
            key: "refresh",
            icon: "ph-arrow-clockwise",
            label: "",
            title: `Refresh ${assetTitle} — re-fetch the summary and holdings`,
            onClick: handleRefresh,
        },
    ];
    if (assetKey === "stocks") {
        actions.push({
            key: "kite-sync",
            icon: "ph-cloud-arrow-down",
            label: "Kite sync",
            title: "Sync holdings from Kite",
            onClick: () => void syncHoldings(),
        });
    }
    const addPrompt = ADD_PROMPT[assetKey];
    if (addPrompt) {
        actions.push({
            key: "add",
            icon: "ph-sparkle",
            label: "Add purchase",
            title: "Opens the Investment Assistant to record a purchase — nothing is saved until you confirm",
            variant: "primary",
            onClick: () => setCommand({type: "send_message", payload: addPrompt, timestamp: Date.now()}),
        });
    }
    if (deleteSpec) {
        actions.push({
            key: "delete-all",
            icon: "ph-trash",
            label: "Delete all…",
            title: `Delete all ${deleteSpec.displayName} data (asks you to type to confirm)`,
            variant: "quiet",
            onClick: () => setDeleteConfirmation(true),
        });
    }

    const renderView = () => {
        if (showDetails && detailState) {
            return <MSNDetails details={detailState}/>;
        }
        switch (view) {
            case "equity":
                return assetKey === "stocks" ? <RealizedPnL/> : null;
            case "fo":
                return assetKey === "stocks" ? <FOSection/> : null;
            case "orders":
                return assetKey === "mf" ? <MFOrders/> : null;
            case "sips":
                return assetKey === "mf" ? <MFSips/> : null;
            case "emails":
                return <InvestmentEmails category={emailCategory} serviceTypeFilter={emailServiceTypeFilter}/>;
            default:
                return (
                    <div className={style.holdingsView}>
                        <div className={style.searchHost}>
                            <ReactSearchAutocomplete
                                styling={{
                                    backgroundColor: "var(--color-surface)",
                                    // ak-c2sy: token-driven; the !important beats the
                                    // library's default input colour.
                                    color: "var(--color-text) !important",
                                    border: "1px solid var(--color-divider)",
                                    iconColor: "var(--color-neutral-400)",
                                    borderRadius: "var(--radius-md)",
                                    lineColor: "var(--color-divider)",
                                    hoverBackgroundColor: "var(--color-bg)",
                                    zIndex: 50,
                                }}
                                resultStringKeyName="name"
                                items={sortedSearchItems}
                                onSelect={handleOnSelect}
                                placeholder={assetKey === "stocks" ? "Look up a security…" : "Look up a scheme…"}
                            />
                        </div>
                        <MSNList list={list || []} onClick={handleRowClick}/>
                    </div>
                );
        }
    };

    return (
        <>
            <AssetDetailShell
                asset={assetKey}
                kicker={assetKey === "stocks" ? `Stocks · ${hero.count} holding${hero.count === 1 ? "" : "s"}` : assetTitle}
                heroValue={hero.currentValue}
                heroTitle={`₹${formatCurrency(hero.currentValue)}`}
                metrics={metrics}
                actions={actions}
                primaryView={{key: "holdings", label: "Holdings"}}
                lookups={lookupsFor(assetKey)}
                activeView={showDetails ? "" : view}
                onViewChange={handleViewChange}
                onBack={showDetails ? closeDetails : undefined}
                backLabel={showDetails ? "Back to holdings" : "Investments"}
            >
                {renderView()}
            </AssetDetailShell>

            <ObjectDetailsDialog
                open={objectDialogOpen}
                onClose={() => setObjectDialogOpen(false)}
                title={schemeData?.companyName || ""}
                data={schemeData}
            />
            {/* ak-eub4: type-to-confirm (was a one-click generic Confirm). */}
            {deleteSpec && (
                <DestructiveConfirmDialog
                    open={deleteConfirmation}
                    title={`Delete all ${deleteSpec.displayName} data?`}
                    body={`This removes every ${deleteSpec.displayName} entry and its transactions. It can't be undone.`}
                    confirmWord={deleteSpec.displayName}
                    onCancel={() => setDeleteConfirmation(false)}
                    onConfirm={() => {
                        setDeleteConfirmation(false);
                        deleteComplete(deleteSpec);
                    }}
                />
            )}
        </>
    );
};

export default MSNHome;
