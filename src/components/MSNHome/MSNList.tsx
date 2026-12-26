import React, {useMemo} from "react";
import {MSNListResponse} from "../../utils/interfaces.ts";
import {isMoneyMasked, MONEY_DIGITS_MASK, signedMoney} from "../WealthDigest/formatters.ts";
import {useMSNContext} from "../../contexts/MSNContext.tsx";
import {
    formatCurrency,
    formatQuantity,
    getCostBasisDivergence,
    getDayChange,
    getPendingValue,
    getPledgeInfo,
    getRowCurrentValue,
    getRowDayChangeAmount,
    getRowDayChangeDisplay,
    getRowInvested,
    getRowUnrealizedPnL,
    getT1Quantity,
    getTotalQuantity,
    isDayChangeKnown,
    type CostBasisDivergence,
    type DayChange,
    type PledgeInfo,
    getRowStale,
    isRowUnpriced,
    isUnitsUnknown,
    unpricedReason,
    npsRowPricing,
    toUnits,
} from "../../utils/holdings.ts";
import {splitSchemeName} from "../../utils/schemeName.ts";
import type {RowDayChangeDisplay} from "../../utils/holdings.ts";
import {staleNote} from "../../utils/portfolioTotals.ts";
import MSNDetails from "./MSNDetails.tsx";
import {holdingRowKey, type HoldingsSortKey} from "./holdingsSort.ts";
import style from "./HoldingsTable.module.scss";
import {msnListStatus, REFRESHING_LIST_NOTE, STALE_LIST_DETAIL, STALE_LIST_TITLE} from "../../utils/msnListStatus.ts";


interface MSNListProps {
    list: MSNListResponse[];
    asset: "stocks" | "mf" | "nps";
    sortKey: HoldingsSortKey;
    sortAsc: boolean;
    /** Row key (buyCode + buyID) of the inline-expanded holding, or null. */
    openKey: string | null;
    onToggle: (rowKey: string) => void;
    /** "Ask about <name>" in the expansion → Investment Assistant. */
    onAsk: (name: string) => void;
    /** ak-b9xp: row "Delete…" → MSNHome previews and confirms. */
    onDelete?: (row: MSNListResponse, name: string) => void;
    /** Row key whose delete preview is in flight. */
    deletingKey?: string | null;
    /** ak-fodt: row key whose delete hit kite_unverifiable. */
    kiteUnverifiableKey?: string | null;
    onDeleteUnchecked?: (row: MSNListResponse, name: string) => void;
}

interface ComputedStock {
    stock: MSNListResponse;
    buyCode: string;
    lastPrice: number;
    buyQuant: number;
    buyPrice: number;
    pChange: number;
    profit: number;
    profitPercentage: number;
    currentValue: number;
    priceUnavailable: boolean;
    /** ak-owvz: label + tooltip for an unpriced row (price vs share count). */
    unknownReason: {label: string; note: string};
    unitsUnknown: boolean;
    staleInfo: {stale: boolean; priceAsOf: string | null};
    pendingQuant: number;
    pendingValue: number;
    totalQuant: number;
    dayChange: DayChange | null;
    /**
     * False iff BE explicitly reported `day_change_known: false` (ak-4o41).
     * Distinct from "dayChange === null" (no displayable signal from any
     * source): known=false means BE's broker-side computation couldn't
     * run, and rendering ₹0 would conflate unknown with flat.
     */
    dayChangeKnown: boolean;
    /**
     * ak-7lj3: BE-authoritative FOLDED day-change in ₹ for this row
     * (`total_qty × (last_price − close_price)`). CRITICAL: this is the
     * only source that carries T+1 impact — `dayChange.change` from
     * `getDayChange` is PER SHARE, and multiplying by `buyQuant` locally
     * would silently drop the T+1 sliver (T+1 is settled-but-not-moved
     * today, not reflected in `buyQuant`). Null when BE didn't emit the
     * field (MF/NPS rows) OR when `day_change_known: false` — caller
     * falls through to the per-share display in those cases.
     */
    rowDayChangeAmount: number | null;
    /** ak-o8p5: the row's day-change ₹ / % / direction from one source. */
    dayDisplay: RowDayChangeDisplay;
    pledge: PledgeInfo | null;
    costBasisDivergence: CostBasisDivergence | null;
}

/**
 * FE-4 (ak-gkqp) Nocturne-skin pass over the MSN holdings list.
 *
 * Preserves EVERY computation from the pre-FE-4 MSNList byte-for-byte:
 * - Same `ComputedStock` shape
 * - Same CONSUME-not-recompute dispatch through `getRowCurrentValue` /
 *   `getRowInvested` / `getRowUnrealizedPnL` for stocks/mf (BE fold-in)
 *   + fallback for MF/NPS/manual via helpers' internal dispatch
 * - Same broker-source precedence (`getDayChange` / `isDayChangeKnown`)
 * - Same T+1 settlement split via `getT1Quantity` / `getPendingValue` /
 *   `getTotalQuantity`
 * - Same price-unavailable neutral styling when `info.error` truthy
 * - Same strict day_change_known gate (ak-quts byte-identical):
 *     !dayChangeKnown → '—' with neutral styling (NEVER green/red)
 * - Same cost-basis divergence hint pattern
 *
 * Only the rendering surface swaps from MUI (Card/Chip/Box/Typography)
 * to plain divs with Nocturne tokens. Zero semantic drift.
 */
const MSNList: React.FC<MSNListProps> = ({list, asset, sortKey, sortAsc, openKey, onToggle, onAsk, onDelete, deletingKey, kiteUnverifiableKey, onDeleteUnchecked}) => {
    const {state, fetchAndSetUserSecurities} = useMSNContext();

    const computedList = useMemo(() => {
        if (!Array.isArray(list)) return [];
        return list.map((stock): ComputedStock => {
            let lastPrice = 0;
            let buyQuant = 0;
            let buyPrice = 0;
            let pChange = 0;
            let {buyCode} = stock;
            const {info} = stock;
            if (state.selectedCard.stocks || state.selectedCard.mf) {
                if (state.selectedCard.mf && info.companyName) {
                    buyCode = info.companyName;
                }
                // ak-beju (ak-alg5 I2/I3): DECIMAL fields arrive as strings
                // ("123.45000"); coerce once here so the NAV, units and
                // avg cost render. Non-numeric/null → NaN = shown as "—".
                lastPrice = toUnits(info.lastPrice);
                pChange = toUnits(info.pChange);
                buyPrice = toUnits(stock.buyPrice);
                buyQuant = toUnits(stock.buyQuant);
            } else if (state.selectedCard.nps) {
                // ak-4wg4: value from the NAV alone; lastWeek only feeds the 1W %.
                const nps = npsRowPricing(info);
                if (nps.name) buyCode = nps.name;
                lastPrice = nps.price ?? 0;
                buyQuant = toUnits(stock.buyQuant);
                buyPrice = toUnits(stock.buyPrice);
                // NaN = unknown: the day-change helpers ignore it and show "—".
                pChange = nps.weekChangePercent ?? NaN;
            }
            // Backend sets `info.error` (e.g. "API_FAILED") when the live price feed errored.
            // In that case lastPrice is unreliable (often 0) and any P&L derived from it would be misleading
            // (e.g. -100% loss against buyValue). Surface this to the renderer instead of computing fake numbers.
            // ak-rrrr (BE ak-0qi7): also unpriced:true or a null price → unknown, never ₹0.
            const rawPrice = state.selectedCard.nps ? info?.nav : info?.lastPrice;
            const priceUnavailable = isRowUnpriced(stock, rawPrice)
                || (state.selectedCard.nps && npsRowPricing(info).price === null);
            const staleInfo = getRowStale(stock);

            // Value + P&L: CONSUME the BE-emitted fold-in fields for Kite-enriched
            // stock rows (blended, includes T+1 valued at Kite's last_price); fall
            // back to statement compute (lastPrice × buyQuant vs buyPrice × buyQuant)
            // for MF/NPS/manually-added rows via the helpers' automatic dispatch.
            // Re-implementing `average_price × total_qty` locally would break
            // Overseer's reconcile invariant (top-line Change == Σ per-row
            // unrealized_pnl only holds when both sides read the same BE source).
            // See `utils/holdings.ts` rule #2 for the full policy chain.
            const currentValue = priceUnavailable ? 0 : getRowCurrentValue(stock, lastPrice);
            const invested = getRowInvested(stock);
            const profit = priceUnavailable ? 0 : getRowUnrealizedPnL(stock, lastPrice);
            const profitPercentage =
                priceUnavailable || invested === 0 ? 0 : (profit / invested) * 100;

            const pendingQuant = getT1Quantity(stock);
            const pendingValue = getPendingValue(stock, lastPrice);
            const totalQuant = getTotalQuantity(stock);
            const dayChange = getDayChange(stock, pChange);
            const dayChangeKnown = isDayChangeKnown(stock);
            // ak-7lj3: consume BE-folded day_change_amount. Null → fall
            // through to per-share display in the renderer. `getRowDay
            // ChangeAmount` already honors the day_change_known gate.
            const rowDayChangeAmount = getRowDayChangeAmount(stock);
            // ak-o8p5: ONE source for the row's ₹, % and colour.
            const dayDisplay = getRowDayChangeDisplay(stock, pChange);
            const pledge = getPledgeInfo(stock);
            const costBasisDivergence = getCostBasisDivergence(stock);

            return {
                stock,
                buyCode,
                lastPrice,
                buyQuant,
                buyPrice,
                pChange,
                profit,
                profitPercentage,
                currentValue,
                priceUnavailable,
                unknownReason: unpricedReason(stock),
                unitsUnknown: isUnitsUnknown(stock),
                staleInfo,
                pendingQuant,
                pendingValue,
                totalQuant,
                dayChange,
                dayChangeKnown,
                rowDayChangeAmount,
                dayDisplay,
                pledge,
                costBasisDivergence,
            };
        });
    }, [list, state.selectedCard]);

    const sortedList = useMemo(() => {
        const sorted = [...computedList];
        sorted.sort((a, b) => {
            // ak-o8p5: rows with no displayed % (unknown, or % dropped as
            // contradictory) always sort LAST on the Day key, either direction.
            if (sortKey === "dayChange") {
                const aNone = !a.dayDisplay.known || a.dayDisplay.percent === null;
                const bNone = !b.dayDisplay.known || b.dayDisplay.percent === null;
                if (aNone !== bNone) return aNone ? 1 : -1;
            }
            // ak-rrrr (review): unpriced rows have no value / P&L, so they
            // sort LAST in both directions on those keys (their 0 placeholder
            // would otherwise float to the top of a descending sort).
            if ((sortKey === "value" || sortKey === "pnl" || sortKey === "pnlPct")
                && a.priceUnavailable !== b.priceUnavailable) {
                return a.priceUnavailable ? 1 : -1;
            }
            let cmp = 0;
            switch (sortKey) {
                case "name":
                    cmp = a.buyCode.localeCompare(b.buyCode);
                    break;
                case "pnl":
                    cmp = a.profit - b.profit;
                    break;
                case "pnlPct":
                    cmp = a.profitPercentage - b.profitPercentage;
                    break;
                case "value":
                    // ak-amhf: sort on the Value column as displayed. For
                    // Kite-enriched rows BE current_value already includes
                    // T+1, so adding pendingValue double-counted it.
                    cmp = a.currentValue - b.currentValue;
                    break;
                case "dayChange":
                    // ak-o8p5: sort on the same % the row displays.
                    cmp = (a.dayDisplay.percent ?? 0) - (b.dayDisplay.percent ?? 0);
                    break;
            }
            return sortAsc ? cmp : -cmp;
        });
        return sorted;
    }, [computedList, sortKey, sortAsc]);

    // ak-amhf: don't claim "no holdings" while the list is still loading.
    const ctxKey = asset as keyof typeof state.loadingState;
    const listLoading = Boolean(state.loadingState?.[ctxKey]?.list);
    const listStatus = msnListStatus(list.length, listLoading, Boolean(state.loadingState?.[ctxKey]?.listError));
    if (listStatus === "loading") {
        return (
            <div className={style.emptyPanel}>
                <span className={style.emptySub}>Loading holdings…</span>
            </div>
        );
    }
    // ak-4wg4 review: a failed fetch is not "no holdings".
    if (listStatus === "error") {
        return (
            <div className={style.emptyPanel} role="alert">
                <span className={style.emptyPrimary}>Couldn't load holdings</span>
                <button type="button" className="btn btn-secondary" onClick={() => void fetchAndSetUserSecurities(true)}>
                    Retry
                </button>
            </div>
        );
    }
    if (listStatus === "empty") {
        return (
            <div className={style.emptyPanel}>
                <span className={style.emptyPrimary}>No holdings yet</span>
                <span className={style.emptySub}>Upload a statement or add a purchase to get started.</span>
            </div>
        );
    }

    const isStocks = asset === "stocks";
    const colName = isStocks ? "Holding" : "Scheme";
    const colPrice = isStocks ? "LTP" : "NAV";
    // NPS day change is measured against last week's NAV (see MSNList
    // compute above: pChange = (nav − lastWeek) / lastWeek).
    const colDay = asset === "nps" ? "1W" : "Day";

    return (
        <>
        {/* ak-1omn: say when the rows below aren't from the latest load. The
            role="status" span stays mounted (empty when ready) and only its
            text changes, so screen readers announce both the refreshing and
            the stale note; Retry sits outside it so it isn't read out. */}
        <div className={listStatus === "stale" ? style.staleBanner : listStatus === "refreshing" ? style.refreshingNote : style.listStatusIdle}>
            {listStatus === "stale" && <i className="ph ph-warning-circle" aria-hidden />}
            {listStatus === "refreshing" && <i className="ph ph-arrows-clockwise" aria-hidden />}
            <span className={style.staleText} role="status">
                {listStatus === "stale" && <><strong>{STALE_LIST_TITLE}</strong> {STALE_LIST_DETAIL}</>}
                {listStatus === "refreshing" && REFRESHING_LIST_NOTE}
            </span>
            {listStatus === "stale" && (
                <button type="button" className={`btn btn-secondary ${style.staleRetry}`} onClick={() => void fetchAndSetUserSecurities(true)}>
                    Retry
                </button>
            )}
        </div>
        <div className={style.tableScroll}>
            <div className={style.table} role="table" aria-label={`${colName} holdings`}>
                <div className={`${style.gridRow} ${style.head}`} role="row">
                    <span role="columnheader">{colName}</span>
                    <span role="columnheader" className={`${style.num} ${style.wideOnly}`}>{colPrice}</span>
                    <span role="columnheader" className={style.num}>{colDay}</span>
                    <span role="columnheader" className={`${style.num} ${style.wideOnly}`}>Value</span>
                    <span role="columnheader" className={style.num}>P&amp;L</span>
                </div>
                {sortedList.map((item) => {
                    const {
                        stock,
                        buyCode,
                        lastPrice,
                        buyQuant,
                        buyPrice,
                        profit,
                        profitPercentage,
                        currentValue,
                        priceUnavailable,
                        unknownReason,
                        unitsUnknown,
                        staleInfo,
                        pendingQuant,
                        totalQuant,
                        dayDisplay,
                        rowDayChangeAmount,
                    } = item;
                    const rowKey = holdingRowKey(stock);
                    const open = openKey === rowKey;

                    // Quantity shown is the committed position (settled + pending);
                    // the T+1 tag discloses the split.
                    const qtyNumber = pendingQuant > 0 ? totalQuant : buyQuant;
                    // ak-owvz: an unknown share count reads as such, never a
                    // stale pre-split number or "0 qty"; a null never throws.
                    const qtyText = unitsUnknown
                        ? "Share count unknown"
                        : isStocks
                            ? `${formatQuantity(qtyNumber)} qty`
                            : typeof qtyNumber === "number" && Number.isFinite(qtyNumber)
                                ? `${qtyNumber.toLocaleString("en-IN", {minimumFractionDigits: 3, maximumFractionDigits: 3})} units`
                                : "— units";
                    // ak-woby (yr1w S1): "@ ₹X avg" keeps the sub-line to one line on phones.
                    const avgText = unitsUnknown || typeof buyPrice !== "number" || !Number.isFinite(buyPrice)
                        ? ""
                        : ` @ ₹${formatCurrency(buyPrice)}`;
                    // ak-woby (yr1w M1): MF / NPS plan / option on its own line.
                    const scheme = isStocks ? {base: buyCode, plan: null} : splitSchemeName(buyCode);

                    // Day change (ak-o8p5): ₹, % and colour from ONE source;
                    // explicit unknown → "—" + "no basis", never ₹0 (ak-quts).
                    const signChar = dayDisplay.direction < 0 ? "−" : "+";
                    const dayPct = dayDisplay.percent !== null
                        ? `${signChar}${Math.abs(dayDisplay.percent).toFixed(2)}%`
                        : "";
                    const dayMain = !dayDisplay.known
                        ? "—"
                        : dayDisplay.amount !== null
                            ? (isMoneyMasked() ? `₹${MONEY_DIGITS_MASK}` : `${signChar}₹${formatCurrency(Math.abs(dayDisplay.amount))}`)
                            : dayPct || "—";
                    // ak-woby (yr1w M4): an MF / NPS amount without the BE's folded row total
                    // is the feed's per-unit NAV change; say so (the summary "Today" is the row total).
                    const dayPerUnit = !isStocks && dayDisplay.known && dayDisplay.amount !== null && rowDayChangeAmount === null;
                    const daySub = !dayDisplay.known
                        ? "no basis"
                        : dayDisplay.amount !== null
                            ? (dayPerUnit ? [dayPct, "per unit"].filter(Boolean).join(" · ") : dayPct)
                            : "";
                    // ak-glom (M3): no gain/loss colour while amounts are hidden.
                    const dayClass =
                        !dayDisplay.known || dayDisplay.direction === 0 || (isMoneyMasked() && dayDisplay.amount !== null)
                            ? style.muted
                            : dayDisplay.direction > 0
                                ? style.pos
                                : style.neg;
                    const dayTitle = !dayDisplay.known
                        ? "Day basis missing — unknown, not flat"
                        : asset === "nps"
                            ? "Change vs last week"
                            : dayPerUnit ? "Day change per unit (NAV)" : "Day change";

                    const pnlClass = isMoneyMasked() ? "" : profit > 0 ? style.pos : profit < 0 ? style.neg : "";

                    return (
                        <div key={rowKey} className={`${style.rowWrap} ${open ? style.rowWrapOpen : ""}`} role="rowgroup">
                            <button
                                type="button"
                                role="row"
                                className={`${style.gridRow} ${style.row} ${priceUnavailable ? style.rowMuted : ""}`}
                                onClick={() => onToggle(rowKey)}
                                aria-expanded={open}
                            >
                                <span className={style.nameCell} role="cell">
                                    <span className={style.nameLine}>
                                        <span className={isStocks ? style.ticker : style.name} title={buyCode}>{scheme.base}</span>
                                        {pendingQuant > 0 && (
                                            <span
                                                className={style.t1Tag}
                                                data-tap-tip=""
                                                title={`${formatQuantity(buyQuant)} settled · ${formatQuantity(pendingQuant)} pending settlement`}
                                            >
                                                T+1 {formatQuantity(pendingQuant)}
                                            </span>
                                        )}
                                    </span>
                                    {scheme.plan && <span className={style.plan}>{scheme.plan}</span>}
                                    <span className={style.sub}>
                                        {qtyText}{avgText}
                                        {/* ak-woby: the word drops on narrow phones so the line stays one row. */}
                                        {avgText && <span className={style.avgWord}> avg</span>}
                                        {!priceUnavailable && staleInfo.stale && (
                                            <span className={style.staleChip} data-tap-tip="" title={staleNote(staleInfo.priceAsOf)}>
                                                {" "}· stale
                                            </span>
                                        )}
                                    </span>
                                </span>

                                {priceUnavailable ? (
                                    <>
                                        <span
                                            role="cell"
                                            className={`${style.num} ${style.wideOnly} ${style.warn}`}
                                        >
                                            {/* ak-xhhw review n2: only the text is a tip target; the rest of the cell still expands the row. */}
                                            <span data-tap-tip="" title={unknownReason.note}>{unknownReason.label}</span>
                                        </span>
                                        <span role="cell" className={`${style.num} ${style.muted}`}>
                                            <span data-tap-tip="" title={unknownReason.label}>—</span>
                                        </span>
                                        <span role="cell" className={`${style.num} ${style.wideOnly} ${style.muted}`}>—</span>
                                        <span role="cell" className={`${style.num} ${style.muted}`}>—</span>
                                    </>
                                ) : (
                                    <>
                                        <span role="cell" className={`${style.num} ${style.wideOnly}`}>
                                            ₹{formatCurrency(lastPrice)}
                                        </span>
                                        <span role="cell" className={`${style.num} ${style.stack} ${dayClass}`} title={dayTitle}>
                                            <span>
                                                {dayMain}
                                                {dayDisplay.sourcesDisagree && (
                                                    <i
                                                        className={`ph ph-warning ${style.disagree}`}
                                                        data-tap-tip=""
                                                        title="Sources disagree: the market feed's day change points the other way. Showing the broker figure."
                                                        aria-label="Sources disagree"
                                                    />
                                                )}
                                            </span>
                                            {daySub && <span className={style.small}>{daySub}</span>}
                                        </span>
                                        <span role="cell" className={`${style.num} ${style.wideOnly}`}>
                                            ₹{formatCurrency(currentValue)}
                                        </span>
                                        <span role="cell" className={`${style.num} ${style.stack} ${pnlClass}`}>
                                            <span>{signedMoney(profit)}</span>
                                            <span className={style.small}>
                                                {profitPercentage >= 0 ? "+" : "−"}{Math.abs(profitPercentage).toFixed(2)}%
                                            </span>
                                        </span>
                                    </>
                                )}
                            </button>
                            {open && (
                                <MSNDetails
                                    details={stock}
                                    displayName={buyCode}
                                    pledge={item.pledge}
                                    costBasisDivergence={item.costBasisDivergence}
                                    onAsk={() => onAsk(buyCode)}
                                    onDelete={onDelete ? () => onDelete(stock, buyCode) : undefined}
                                    deleteBusy={deletingKey === rowKey}
                                    kiteUnverifiable={kiteUnverifiableKey === rowKey}
                                    onDeleteUnchecked={onDeleteUnchecked ? () => onDeleteUnchecked(stock, buyCode) : undefined}
                                />
                            )}
                        </div>
                    );
                })}
            </div>
        </div>
        </>
    );
};

export default MSNList;
