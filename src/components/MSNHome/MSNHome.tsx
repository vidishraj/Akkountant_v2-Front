import {useEffect, useMemo, useRef, useState} from "react";
import {FO_PNL_LABEL} from "../../utils/foPositions.ts";
import MSNList from "./MSNList.tsx";
import RealizedPnL from "./RealizedPnL.tsx";
import FOSection from "./FOSection.tsx";
import MFOrders from "./MFOrders.tsx";
import MFSips from "./MFSips.tsx";
import ObjectDetailsDialog from "./ObjectDetailsDialog.tsx";
import StocksRail from "./StocksRail.tsx";
import FileUploadDialog, {type UploadAsset} from "../FileUploadComponent/FileUpload.tsx";
import InvestmentEmails from "../InvestmentEmails/InvestmentEmails.tsx";
import DestructiveConfirmDialog from "../DestructiveConfirmDialog/DestructiveConfirmDialog.tsx";
import {deleteAllSpecFor, ASSET_SERVICE_TYPE} from "../../utils/assetDelete.ts";
import {
    deleteRowBody,
    deleteRowTitle,
    errorCodeOf,
    holdingDeleteErrorMessage,
    isAlreadyDeleted,
    isKiteUnverifiable,
    txnCountLabel,
    type HoldingDeletePreview,
} from "../../utils/holdingDelete.ts";
import {useMessage} from "../../contexts/MessageContext.tsx";
import {useMSNContext} from "../../contexts/MSNContext.tsx";
import {useAgentChatBridge} from "../../contexts/AgentChatBridgeContext.tsx";
import AssetDetailShell, {type AssetAction, type HeroMetric} from "../AssetDetail/AssetDetailShell.tsx";
import {confirmHoldingDelete, fetchSecurityScheme, previewHoldingDelete} from "../../services/investmentService.ts";
import {getRowDayChangeAmount, isRowUnpriced} from "../../utils/holdings.ts";
import {assetHeroGate, readMsnSummary, staleNote, unpricedNote} from "../../utils/portfolioTotals.ts";
import {readDayChange} from "../../utils/serverInvestments.ts";
import {unknownCostCount, unknownCostNote} from "../../utils/unknownCostSells";
import StaleFeedBanner from "../DataFreshness/StaleFeedBanner.tsx";
import KiteSyncDialog from "../KiteSync/KiteSyncDialog.tsx";
import {formatCurrency, isMoneyMasked, signedMoney} from "../WealthDigest/formatters.ts";
import type {MSNListResponse, MSNSummaryResponse} from "../../utils/interfaces.ts";
import {HOLDINGS_SORT_OPTIONS, holdingRowKey, type HoldingsSortKey} from "./holdingsSort.ts";
import style from "./MSNHome.module.scss";
import {draftCommand} from "../../utils/agentDraft";
import {useAppResume} from "../../hooks/useAppResume.ts";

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
 * The hero surface is inlined in this file.
 */

const sortByCaseInsensitive = (a: string, b: string) => a.localeCompare(b);

type MsnAsset = "stocks" | "mf" | "nps";

/** Scheme-master entry as mapped by MSNContext.fetchAndSetSearchItems. */
type SearchItem = {id: number; name?: string; code?: string | number};

/**
 * ak-66fe: the scheme-master list repeats the same symbol several times
 * (no exchange disambiguation) — keep one per case-insensitive name + code.
 */
function dedupeSearchItems(items: readonly SearchItem[]): SearchItem[] {
    const seen = new Set<string>();
    const out: SearchItem[] = [];
    for (const it of items) {
        const name = String(it.name ?? "").trim();
        if (!name) continue;
        const key = `${name.toLowerCase()}|${it.code ?? ""}`;
        if (seen.has(key)) continue;
        seen.add(key);
        out.push({...it, name});
    }
    return out;
}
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
    currentValue: number | null;
    invested: number;
    profit: number | null;
    profitPct: number | null;
    dayChange: number;
    dayChangeKnown: boolean;
    dayUnknownCount: number;
    count: number;
    unpricedCount: number;
    staleCount: number;
    priceAsOf: string | null;
} {
    // ak-rrrr (BE ak-0qi7): an unpriced holding makes value / change / %
    // UNKNOWN (null), never ₹0 / −100%.
    const v = readMsnSummary(summary);
    const currentValue = v.currentValue;
    const invested = v.invested;
    const profit = v.change;
    const profitPct = v.changePct ?? (profit !== null && invested !== 0 ? (profit / invested) * 100 : profit === null ? null : 0);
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
    let dayChangeKnown = anyRows && !anyUnknown;
    if (!dayChangeKnown) dayChange = 0;
    let dayUnknownCount = 0;
    // ak-52lq: prefer the server's day change (ak-54l6); the per-row sum is
    // the fallback for an older BE.
    const server = readDayChange(summary);
    if (server.present) {
        dayChangeKnown = server.known;
        dayChange = server.amount ?? 0;
        dayUnknownCount = server.unknownCount;
    }

    return {
        currentValue, invested, profit, profitPct, dayChange, dayChangeKnown, dayUnknownCount, count,
        unpricedCount: v.unpricedCount, staleCount: v.staleCount, priceAsOf: v.priceAsOf,
    };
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
        fetchTransactions,
    } = useMSNContext();
    const {setPayload} = useMessage();
    const {setCommand} = useAgentChatBridge();

    const [searchItems, setSearchItems] = useState<SearchItem[]>([]);
    // ak-amhf: inline row expansion (replaces the full-page detail swap).
    const [openKey, setOpenKey] = useState<string | null>(null);
    const [sortKey, setSortKey] = useState<HoldingsSortKey>("pnl");
    const [sortAsc, setSortAsc] = useState(false);
    const [query, setQuery] = useState("");
    const [objectDialogOpen, setObjectDialogOpen] = useState(false);
    const [schemeData, setSchemeData] = useState<any>({});
    const [deleteConfirmation, setDeleteConfirmation] = useState(false);
    // ak-b9xp: per-row delete. Preview (server names the holding and counts
    // what goes) → type-DELETE dialog → confirm with the single-use token.
    const [deletingKey, setDeletingKey] = useState<string | null>(null);
    // Guards a double click on Delete: confirm must be sent at most once.
    const confirmingRef = useRef(false);
    const [rowDelete, setRowDelete] = useState<
        {preview: HoldingDeletePreview; serviceType: string; rowName: string; rowKey: string; allowUnchecked: boolean} | null
    >(null);
    // ak-fodt: row whose Stocks delete hit kite_unverifiable (shows the opt-out).
    const [kiteUnverifiableKey, setKiteUnverifiableKey] = useState<string | null>(null);
    // ak-qjdw: statement upload (design: Stocks + NPS; MF has no upload).
    const [uploadOpen, setUploadOpen] = useState(false);
    const [view, setView] = useState<MsnView>("holdings");
    const [kiteSyncOpen, setKiteSyncOpen] = useState(false);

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
            .then((response) => setSearchItems(response as unknown as SearchItem[]))
            .catch(() => setSearchItems([]));
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    // ak-84mp: back from a long hide → this asset's holdings, uncached (the
    // Investments shell refetches the summaries, F&O and realized P&L).
    useAppResume(() => {
        void fetchAndSetUserSecurities(true);
    });

    useEffect(() => {
        // Stocks-only history fetches.
        if (state.selectedCard.stocks) {
            fetchAndSetRealizedPnL();
            fetchAndSetFOSummary();
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [state.selectedCard.stocks]);

    // Reset view / expansion / search when the asset changes under us.
    useEffect(() => {
        setView("holdings");
        setOpenKey(null);
        setKiteUnverifiableKey(null);
        setQuery("");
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

    const handleViewChange = (key: string) => {
        setOpenKey(null);
        setView(key as MsnView);
    };

    const handleSort = (key: HoldingsSortKey) => {
        if (sortKey === key) {
            setSortAsc(!sortAsc);
        } else {
            setSortKey(key);
            setSortAsc(false);
        }
    };

    // ak-71dv slice 5: suggested prompts fill the Assistant input; the user sends.
    const askAssistant = (text: string) => setCommand(draftCommand(text));

    const handleRowDelete = async (row: MSNListResponse, rowName: string, allowUnchecked = false) => {
        if (deletingKey) return;
        const serviceType = getServiceType();
        const key = holdingRowKey(row);
        setDeletingKey(key);
        try {
            const res = await previewHoldingDelete(serviceType, row.buyID, allowUnchecked);
            setKiteUnverifiableKey(null);
            setRowDelete({preview: res.data, serviceType, rowName, rowKey: key, allowUnchecked});
        } catch (e) {
            const code = errorCodeOf(e);
            if (isKiteUnverifiable(code)) {
                // Shown inline on the row with "Delete without the Kite check".
                setKiteUnverifiableKey(key);
            } else {
                setPayload({type: "error", message: holdingDeleteErrorMessage(code, "preview")});
            }
        } finally {
            setDeletingKey(null);
        }
    };

    const handleRowDeleteConfirm = async () => {
        if (!rowDelete || confirmingRef.current) return;
        confirmingRef.current = true;
        const {preview, serviceType, rowName, rowKey, allowUnchecked} = rowDelete;
        setRowDelete(null);
        const name = preview.name || rowName;
        try {
            await confirmHoldingDelete(serviceType, preview.buyId, preview.confirm_token, allowUnchecked);
            const txns = txnCountLabel(preview.txn_count);
            setPayload({
                type: "success",
                message: `Deleted ${name}${txns ? ` and ${txns}` : ""}.`,
            });
            setOpenKey(null);
            setKiteUnverifiableKey(null);
        } catch (e) {
            const code = errorCodeOf(e);
            if (isAlreadyDeleted(code)) {
                // ak-fodt: another confirm removed it first: the outcome the user asked for.
                setPayload({type: "success", message: `${name} was already deleted.`});
                setOpenKey(null);
                setKiteUnverifiableKey(null);
            } else if (isKiteUnverifiable(code)) {
                // Kite went down between preview and confirm: nothing deleted; offer the opt-out.
                setKiteUnverifiableKey(rowKey);
            } else {
                setPayload({type: "error", message: holdingDeleteErrorMessage(code, "confirm")});
            }
        } finally {
            confirmingRef.current = false;
            // Re-read the list, totals and transactions either way: after an
            // unknown failure the holding may or may not still be there.
            fetchAndSetSummary(serviceType, true);
            fetchAndSetUserSecurities(true);
            fetchTransactions(serviceType, true);
        }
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

    // ak-amhf: "Find a holding / scheme" — held matches first (opens the
    // row inline); when nothing held matches, offer scheme-master matches
    // (the existing look-up dialog) and point at the assistant.
    const q = query.trim().toLowerCase();
    const holdingName = (r: MSNListResponse): string =>
        assetKey === "nps" ? r.info?.name || r.buyCode : assetKey === "mf" ? r.info?.companyName || r.buyCode : r.buyCode;
    // ak-66fe: unique by holding name (a symbol bought in several lots used
    // to appear once per row).
    const heldResults = useMemo(
        () => {
            if (!q) return [];
            const seen = new Set<string>();
            return (list || [])
                .filter((r) => {
                    const n = holdingName(r).toLowerCase();
                    if (!n.includes(q) || seen.has(n)) return false;
                    seen.add(n);
                    return true;
                })
                .slice(0, 8);
        },
        // eslint-disable-next-line react-hooks/exhaustive-deps
        [q, list, assetKey],
    );
    const masterResults = useMemo(
        () =>
            q && heldResults.length === 0
                ? dedupeSearchItems(searchItems)
                    .filter((it) => String(it.name || "").toLowerCase().includes(q))
                    .sort((a, b) => sortByCaseInsensitive(a.name || "", b.name || ""))
                    .slice(0, 6)
                : [],
        [q, heldResults.length, searchItems],
    );

    if (!summary || !list || !assetKey) return <div className={style.empty}/>;

    // ak-glom (M3): no gain/loss tone while amounts are hidden.
    const toneOf = (v: number) => (isMoneyMasked() ? undefined : v > 0 ? "positive" : v < 0 ? "negative" : undefined) as
        | "positive"
        | "negative"
        | undefined;

    // ── Hero metrics (design: Invested · Change · % Change; Stocks adds
    // Count · Realized P&L · F&O P&L). "Today" is kept from FE-4: it is
    // BE-authoritative and shows "—" when the day basis is unknown.
    const metrics: HeroMetric[] = [
        {label: "Invested", value: `₹${formatCurrency(hero.invested)}`},
        hero.profit === null
            // ak-zzgf n1: no tooltip; the hero note already says why.
            ? {label: "Change", value: "—", tone: "muted"}
            : {label: "Change", value: signedMoney(hero.profit), tone: toneOf(hero.profit)},
        hero.profitPct === null
            ? {label: "% Change", value: "—", tone: "muted"}
            : {
                label: "% Change",
                value: `${hero.profitPct >= 0 ? "+" : "−"}${Math.abs(hero.profitPct).toFixed(2)}%`,
                tone: toneOf(hero.profitPct),
            },
        {
            label: "Today",
            value: hero.dayChangeKnown
                ? `${signedMoney(hero.dayChange, {compact: true})}`
                : "—",
            tone: hero.dayChangeKnown ? toneOf(hero.dayChange) : "muted",
            title: hero.dayChangeKnown
                ? "Day change across holdings with a known day basis"
                : hero.dayUnknownCount > 0
                    ? `Unknown, not flat: ${hero.dayUnknownCount} holding${hero.dayUnknownCount === 1 ? " has" : "s have"} no previous price yet`
                    : "No day basis yet — unknown, not flat",
        },
    ];
    if (assetKey === "stocks") {
        metrics.push({label: "Count", value: String(hero.count)});
        if (state.realizedPnl && state.realizedPnl.tradeCount > 0) {
            // ak-gatr: the BE total covers known-cost sales only; say so.
            const unknown = unknownCostCount(state.realizedPnl);
            metrics.push({
                label: "Realized P&L",
                value: signedMoney(state.realizedPnl.netRealizedPnL),
                tone: toneOf(state.realizedPnl.netRealizedPnL),
                ...(unknown > 0 ? {title: unknownCostNote(unknown)} : {}),
            });
        }
        if (state.foSummary && state.foSummary.tradeCount > 0) {
            metrics.push({
                // ak-mawy (BE ak-qo35): netPnL is realised only.
                label: FO_PNL_LABEL,
                value: signedMoney(state.foSummary.netPnL),
                tone: toneOf(state.foSummary.netPnL),
            });
        }
    }

    // ── Action row (design order). Every button does something real today.
    // ak-qjdw: Upload (Stocks / NPS) opens the statement upload dialog.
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
            title: "Check Kite for holdings you don't have yet, then choose to add them",
            // ak-52lq: preview → apply (never writes before the user confirms).
            onClick: () => setKiteSyncOpen(true),
        });
    }
    const uploadAsset: UploadAsset | null = assetKey === "stocks" || assetKey === "nps" ? assetKey : null;
    if (uploadAsset) {
        actions.push({
            key: "upload",
            icon: "ph-upload-simple",
            label: "Upload",
            title: `Upload a ${assetTitle} statement (PDF, CSV, TXT, XLSX)`,
            onClick: () => setUploadOpen(true),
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
            onClick: () => askAssistant(addPrompt),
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

    // Footer under the holdings (design D13). Stocks: the design's
    // "cost basis is statement-derived; broker averages are a cross-check
    // only" claim is NOT shipped — for Kite-synced rows the BE values
    // holdings at Kite's average_price (StocksService Path A), so it
    // would be untrue. MF NAVs come from mfapi.in (AMFI data); NPS change
    // is computed against last week's NAV (MSNList).
    const holdNote =
        assetKey === "stocks"
            ? `Showing ${list.length} holding${list.length === 1 ? "" : "s"} · “—” means the day basis is unknown, not flat`
            : assetKey === "nps"
                ? "NPS change is measured against last week's NAV."
                : "NAVs from mfapi.in (AMFI data).";

    const sortTools =
        view === "holdings" && list.length > 0 ? (
            <div className={style.segmented} role="toolbar" aria-label="Sort holdings">
                {HOLDINGS_SORT_OPTIONS.map(({key, label}) => {
                    const active = sortKey === key;
                    return (
                        <button
                            key={key}
                            type="button"
                            onClick={() => handleSort(key)}
                            className={`${style.segment} ${active ? style.segmentActive : ""}`}
                            aria-pressed={active}
                        >
                            {label}
                            {active && <i className={`ph ${sortAsc ? "ph-arrow-up" : "ph-arrow-down"}`} aria-hidden/>}
                        </button>
                    );
                })}
            </div>
        ) : undefined;

    const renderView = () => {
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
                        <div className={style.findHost}>
                            <i className={`ph ph-magnifying-glass ${style.findIcon}`} aria-hidden/>
                            <input
                                className={`input ${style.findInput}`}
                                placeholder={assetKey === "stocks" ? "Find a holding" : "Find a scheme"}
                                value={query}
                                onChange={(e) => setQuery(e.target.value)}
                                onKeyDown={(e) => e.key === "Escape" && setQuery("")}
                                aria-label={assetKey === "stocks" ? "Find a holding" : "Find a scheme"}
                            />
                            {q && (
                                <div className={style.findResults} role="listbox">
                                    {heldResults.map((r) => (
                                        <button
                                            key={holdingRowKey(r)}
                                            type="button"
                                            role="option"
                                            aria-selected={false}
                                            className={style.findResult}
                                            onClick={() => {
                                                setOpenKey(holdingRowKey(r));
                                                setQuery("");
                                            }}
                                        >
                                            <span>{holdingName(r)}</span>
                                            <span className={style.findHint}>
                                                {/* ak-hpnu: same rule as the list (a stale last-known price is still priced). */}
                                                {isRowUnpriced(r, state.selectedCard.nps ? r.info?.nav : r.info?.lastPrice) ? "Price unavailable" : "Held"}
                                            </span>
                                        </button>
                                    ))}
                                    {heldResults.length === 0 && masterResults.map((it) => (
                                        <button
                                            key={`${it.id}-${it.name}`}
                                            type="button"
                                            role="option"
                                            aria-selected={false}
                                            className={style.findResult}
                                            onClick={() => {
                                                setQuery("");
                                                void handleOnSelect(it);
                                            }}
                                        >
                                            <span>{it.name}</span>
                                            <span className={style.findHint}>
                                                Not held · {it.code !== undefined && it.code !== "" ? String(it.code) : "look up"}
                                            </span>
                                        </button>
                                    ))}
                                    {heldResults.length === 0 && (
                                        <span className={style.findEmpty}>
                                            No held security matches — ask the assistant to look up the scheme master.
                                            {/* ak-66fe: the line is now actionable. */}
                                            <button
                                                type="button"
                                                className={`btn btn-ghost ${style.findAsk}`}
                                                onClick={() => {
                                                    const text = query.trim();
                                                    setQuery("");
                                                    askAssistant(`Look up "${text}" in the ${assetTitle} scheme master.`);
                                                }}
                                            >
                                                <i className="ph ph-sparkle" aria-hidden="true"/>Ask the assistant
                                            </button>
                                        </span>
                                    )}
                                </div>
                            )}
                        </div>
                        <MSNList
                            list={list || []}
                            asset={assetKey}
                            sortKey={sortKey}
                            sortAsc={sortAsc}
                            openKey={openKey}
                            onToggle={(k) => {
                                setKiteUnverifiableKey(null);
                                setOpenKey((cur) => (cur === k ? null : k));
                            }}
                            onAsk={(name) => askAssistant(`What moved ${name} today?`)}
                            onDelete={(row, name) => void handleRowDelete(row, name)}
                            deletingKey={deletingKey}
                            kiteUnverifiableKey={kiteUnverifiableKey}
                            onDeleteUnchecked={(row, name) => void handleRowDelete(row, name, true)}
                        />
                        {list.length > 0 && <div className={style.holdNote}>{holdNote}</div>}
                    </div>
                );
        }
    };

    // ak-4wg4: zeros until the summary lands (or after it fails) → "—".
    const heroGate = assetHeroGate(state.summaryStatus[assetKey]);

    return (
        <>
            <AssetDetailShell
                asset={assetKey}
                heroGate={heroGate}
                onHeroRetry={handleRefresh}
                kicker={assetKey === "stocks" && heroGate === "ready"
                    ? `Stocks · ${hero.count} holding${hero.count === 1 ? "" : "s"}`
                    : assetTitle}
                heroValue={hero.currentValue}
                // ak-zzgf: the unpriced note is already shown under the value; no tooltip copy.
                heroTitle={hero.currentValue === null ? undefined : `₹${formatCurrency(hero.currentValue)}`}
                heroNote={hero.currentValue === null
                    ? unpricedNote(hero.unpricedCount)
                    : hero.staleCount > 0 ? staleNote(hero.priceAsOf) : undefined}
                metrics={metrics}
                actions={actions}
                primaryView={{key: "holdings", label: "Holdings"}}
                lookups={lookupsFor(assetKey)}
                activeView={view}
                onViewChange={handleViewChange}
                viewTools={sortTools}
                // ak-v6xr: Stocks right rail (Kite · Monitoring · Reconciliation).
                rail={assetKey === "stocks" ? <StocksRail/> : undefined}
            >
                {/* ak-52lq: "not updating since" for this asset's feeds. */}
                <StaleFeedBanner asset={ASSET_SERVICE_TYPE[assetKey]}/>
                {renderView()}
            </AssetDetailShell>

            <KiteSyncDialog
                open={kiteSyncOpen}
                onClose={() => setKiteSyncOpen(false)}
                onApplied={() => {
                    fetchAndSetSummary("Stocks", true);
                    fetchAndSetUserSecurities(true);
                }}
            />
            {uploadAsset && (
                <FileUploadDialog open={uploadOpen} onClose={() => setUploadOpen(false)} asset={uploadAsset}/>
            )}
            <ObjectDetailsDialog
                open={objectDialogOpen}
                onClose={() => setObjectDialogOpen(false)}
                title={schemeData?.companyName || ""}
                data={schemeData}
            />
            {/* ak-b9xp: per-row delete (design DIALOGS · deleteRow). */}
            <DestructiveConfirmDialog
                open={rowDelete !== null}
                title={rowDelete ? deleteRowTitle(rowDelete.preview, rowDelete.rowName) : ""}
                body={rowDelete ? deleteRowBody(rowDelete.preview, rowDelete.serviceType) : ""}
                confirmWord="DELETE"
                onCancel={() => setRowDelete(null)}
                onConfirm={() => void handleRowDeleteConfirm()}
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
