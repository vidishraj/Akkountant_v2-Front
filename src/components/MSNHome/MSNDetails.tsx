import React, {useEffect, useState} from "react";
import {MSNListResponse} from "../../utils/interfaces.ts";
import {useMSNContext} from "../../contexts/MSNContext.tsx";
import {formatDateString} from "../../utils/util.tsx";
import {
    formatCurrency,
    formatQuantity,
    getRowCurrentValue,
    getRowDayChangeDisplay,
    getRowInvestedOrNull,
    getRowUnrealizedPnL,
    getRowStale,
    getT1Quantity,
    isRowUnpriced,
    unpricedReason,
    npsWeekChange,
    toUnits,
    type CostBasisDivergence,
    type PledgeInfo,
} from "../../utils/holdings.ts";
import {staleNote} from "../../utils/portfolioTotals.ts";
import {DELETE_UNCHECKED_LABEL, KITE_UNVERIFIABLE_NOTE} from "../../utils/holdingDelete.ts";
import style from "./MSNDetails.module.scss";
import StockTechnicals from "./StockTechnicals.tsx";
import {TRANSACTIONS_TEXT, transactionDateNote, transactionsTabState} from "../../utils/holdingTransactions.ts";
import {MONEY_DIGITS_MASK, isMoneyMasked, moneyColor, signedMoney} from "../WealthDigest/formatters.ts";
import {stockCaption} from "../../utils/schemeName";


interface MSNDetailsProps {
    details: MSNListResponse;
    /** Name as shown on the table row (scheme name for MF/NPS). */
    displayName: string;
    pledge?: PledgeInfo | null;
    costBasisDivergence?: CostBasisDivergence | null;
    onAsk?: () => void;
    /** ak-b9xp: row "Delete…" (preview → type-DELETE dialog in MSNHome). */
    onDelete?: () => void;
    /** True while the delete preview is loading for this row. */
    deleteBusy?: boolean;
    /** ak-fodt: Kite unreachable → warn and offer the unchecked delete. */
    kiteUnverifiable?: boolean;
    onDeleteUnchecked?: () => void;
}

/**
 * ak-amhf: technicals never print a fake price. Stocks OHLC of 0 / missing
 * is "—" (the feed returns 0.00 when it has nothing); MF/NPS reference
 * NAVs are "—" when absent.
 */
const priceOrDash = (v: unknown, digits = 2): string => {
    const n = typeof v === "number" ? v : Number(v);
    if (v === null || v === undefined || v === "" || !Number.isFinite(n) || n <= 0) return "—";
    if (isMoneyMasked()) return `₹${MONEY_DIGITS_MASK}`; // ak-glom
    return `₹${n.toLocaleString("en-IN", {minimumFractionDigits: digits, maximumFractionDigits: digits})}`;
};
const textOrDash = (v: unknown): string =>
    v === null || v === undefined || String(v).trim() === "" ? "—" : String(v);

export interface Transaction {
    date: string;
    id: number;
    price: string;
    quant: string;
    transactionType: "buy" | "sell";
    securityCode?: string;
    buyId?: string;
    /** ak-z17s: a Kite-synced lot's BUY row, dated the sync day. Absent on older BE. */
    syncedFromKite?: boolean;
    dateNote?: string;
}

/**
 * FE-4 (ak-gkqp) Nocturne-skin pass over the per-row details panel.
 *
 * Preserves EVERY computation + consume-not-recompute discipline from the
 * pre-FE-4 MSNDetails. Only the render surface swaps from MUI to plain
 * divs + Nocturne SCSS. Hero numbers continue to source from
 * `getRowCurrentValue` / `getRowInvested` / `getRowUnrealizedPnL` /
 * `getT1Quantity`, preserving Overseer's reconcile invariant.
 */
const MSNDetails: React.FC<MSNDetailsProps> = ({details, displayName, pledge, costBasisDivergence, onAsk, onDelete, deleteBusy, kiteUnverifiable, onDeleteUnchecked}) => {
    const {state, fetchTransactions, getServiceType, getContextKey} = useMSNContext();
    const isMfOrNps = state.selectedCard.mf || state.selectedCard.nps;
    const [activeTab, setActiveTab] = useState<number>(0);
    // ak-rrrr (BE ak-0qi7): unpriced:true or a null price is unknown too.
    const priceUnavailable = details?.info
        ? isRowUnpriced(details, state.selectedCard.nps ? details.info.nav : details.info.lastPrice)
        : false;
    const rowStale = details ? getRowStale(details) : {stale: false, priceAsOf: null};
    // ak-owvz: price missing vs share count unknown (BE ak-9jnr UNITS_UNKNOWN).
    const unknownReason = details ? unpricedReason(details) : {label: "", note: ""};

    const [financialData, setFinancialData] = useState<Transaction[]>([]);
    const txLoader = state.loadingState?.[getContextKey() as keyof typeof state.loadingState];
    const txState = transactionsTabState({
        rowCount: financialData.length,
        loading: Boolean(txLoader?.transactions),
        error: Boolean(txLoader?.transactionsError),
        buyId: details?.buyID,
        isStocks: state.selectedCard.stocks,
    });

    const CLR_GAIN = "oklch(0.80 0.13 155)";
    const CLR_LOSS = "oklch(0.74 0.15 25)";

    useEffect(() => {
        const selected = getContextKey();
        const allTransactions = state.transactions[selected] || [];
        const securityCodeToMatch = details.buyCode;
        let filteredTransactions = allTransactions;
        if (securityCodeToMatch) {
            filteredTransactions = allTransactions.filter(
                (transaction: Transaction) =>
                    transaction.securityCode === securityCodeToMatch ||
                    String(transaction.securityCode) === String(securityCodeToMatch),
            );
        }
        setFinancialData(filteredTransactions);
    }, [details, state.selectedCard, state.transactions, getContextKey]);

    useEffect(() => {
        if (state.selectedCard.mf || state.selectedCard.nps || state.selectedCard.stocks) {
            fetchTransactions(getServiceType(), false);
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [state.selectedCard]);

    // ak-c2sy: coerce non-finite price to 0 so the current-value / PnL
    // helpers go through their existing `price <= 0 → 0` branch instead
    // of multiplying NaN through to "₹NaN" on screen. getRowCurrentValue
    // / getRowUnrealizedPnL guard with `price <= 0`, which does NOT catch
    // non-finite (NaN <= 0 is false), so we normalize here. Newly
    // reachable with FE-4's unconditional-hero display for NPS; low-
    // probability (NPS rows always carry nav in practice) but free.
    const rawActivePrice =
        state.selectedCard.nps ? Number(details.info.nav) : Number(details.info.lastPrice);
    const activePrice = Number.isFinite(rawActivePrice) ? rawActivePrice : 0;
    // ak-owvz: null (shown "—") when it would rest on a missing quantity.
    const invested = getRowInvestedOrNull(details);
    const currentValue = priceUnavailable ? 0 : getRowCurrentValue(details, activePrice);
    const pnl = priceUnavailable ? 0 : getRowUnrealizedPnL(details, activePrice);
    const t1 = getT1Quantity(details);

    // ak-71dv slice 3 (D9): NPS change is vs LAST WEEK, the same basis as
    // the row's 1W column (was vs yesterday here). null → no change shown.
    const npsChange = state.selectedCard.nps ? npsWeekChange(details.info) : null;

    // ak-7lj3 consume-not-recompute for the per-row day change display:
    // CONSUME the BE-folded `day_change_amount` (carries T+1) when present;
    // fall through to `getDayChange` per-share data for MF/NPS where BE
    // doesn't emit the folded amount. Pre-ak-7lj3 the hero bypassed both
    // helpers and rendered `details.info.change` / `.pChange` directly —
    // per-share from the market feed, no T+1 fold, and no explicit-
    // unknown gate (an ak-4o41 `day_change_known: false` row rendered
    // as "+0.00 (+0.00%)" instead of "—").
    const pChangeForFallback = Number(details.info.pChange);
    // Day-change body rendered next to the hero price. Same source as
    // MSNList (ak-o8p5 getRowDayChangeDisplay) so the two surfaces agree:
    //   1. NPS → npsChange (FE-local compute; ₹ and % share one basis)
    //   2. otherwise the helper: explicit unknown → "—"; BE-folded ₹ with %
    //      on the same basis; else per-share ₹ + helper %; a % whose sign
    //      contradicts the ₹ is dropped. Percent-only rows → "—" here.
    const heroDayChange: {rupee: string; percent: string; positive: boolean; disagree?: boolean} | null = (() => {
        if (state.selectedCard.nps) {
            if (!npsChange) return null;
            return {
                // ak-glom (M2/M3): masked, with no sign, while amounts are hidden.
                rupee: isMoneyMasked() ? `₹${MONEY_DIGITS_MASK}` : `${npsChange.change >= 0 ? "+" : "−"}₹${Math.abs(npsChange.change).toFixed(2)}`,
                percent: `${npsChange.pct.toFixed(2)}%`,
                positive: npsChange.change >= 0,
            };
        }
        // ak-o8p5: ₹, % and colour from ONE source (same helper as MSNList),
        // so the hero can't read "+₹… (−…%)".
        const d = getRowDayChangeDisplay(details, pChangeForFallback);
        if (!d.known || d.amount === null) return null;
        const signChar = d.direction < 0 ? "−" : "+";
        return {
            rupee: isMoneyMasked() ? `₹${MONEY_DIGITS_MASK}` : `${signChar}₹${formatCurrency(Math.abs(d.amount))}`,
            percent: d.percent !== null ? `${signChar}${Math.abs(d.percent).toFixed(2)}%` : "",
            positive: d.direction >= 0,
            disagree: d.sourcesDisagree,
        };
    })();

    const isStocks = !!state.selectedCard.stocks;
    const isNps = !!state.selectedCard.nps;

    // ── Technicals: "—" for anything missing; never a zero-style price.
    let technicalRows: {k: string; v: string; missing: boolean}[] = [];
    let techNote = "";
    if (isStocks) {
        const raw: [string, unknown][] = [
            ["Open", details.info.open],
            ["Close", details.info.close],
            ["Day High", details.info.dayHigh],
            ["Day Low", details.info.dayLow],
        ];
        technicalRows = raw.map(([k, v]) => {
            const shown = priceOrDash(v);
            return {k, v: shown, missing: shown === "—"};
        });
        const missing = technicalRows.filter((r) => r.missing).length;
        const anyZero = raw.some(([, v]) => v !== null && v !== undefined && v !== "" && Number(v) === 0);
        if (missing > 0) {
            techNote = anyZero
                ? "The feed returned 0.00 for open/close/high/low — shown as missing, not as a price."
                : "Not reported by the feed for this holding.";
        }
    } else if (state.selectedCard.mf) {
        technicalRows = [
            {k: "Prev. Close", v: priceOrDash(details.info.previousClose), missing: false},
            {k: "Scheme Type", v: textOrDash(details.info.schemeType), missing: false},
            {k: "Units", v: formatQuantity(toUnits(details.buyQuant)), missing: false},
            {k: "Avg. NAV", v: priceOrDash(details.buyPrice), missing: false},
        ].map((r) => ({...r, missing: r.v === "—"}));
    } else if (isNps) {
        technicalRows = [
            {k: "Yesterday", v: priceOrDash(details.info.yesterday, 4), missing: false},
            {k: "Last Week", v: priceOrDash(details.info.lastWeek, 4), missing: false},
            {k: "6 Months Ago", v: priceOrDash(details.info.sixMonthsAgo, 4), missing: false},
            {k: "Units", v: formatQuantity(toUnits(details.buyQuant)), missing: false},
        ].map((r) => ({...r, missing: r.v === "—"}));
    }
    if (!techNote && technicalRows.some((r) => r.missing)) {
        techNote = "“—” means the feed didn't report this value.";
    }

    // ── Notes under the figures (design order).
    const dayKnown = isNps ? !!npsChange : getRowDayChangeDisplay(details, pChangeForFallback).known;
    const notes: {icon: string; tone: "accent" | "muted" | "warn"; text: string}[] = [];
    if (t1 > 0) {
        notes.push({
            icon: "ph-hourglass-medium",
            tone: "accent",
            text: `${formatQuantity(toUnits(details.buyQuant))} settled · ${formatQuantity(t1)} pending (T+1) · included in the figures above.`,
        });
    }
    if (costBasisDivergence) {
        // ak-amhf: neutral wording. For Kite-synced rows the BE values the
        // holding at Kite's average_price (StocksService Path A), so calling
        // the recorded price "our basis used for all P&L" would be untrue.
        notes.push({
            icon: "ph-info",
            tone: "muted",
            text:
                `Broker average is ₹${formatCurrency(costBasisDivergence.broker)} ` +
                `(${costBasisDivergence.percent >= 0 ? "+" : "−"}${Math.abs(costBasisDivergence.percent).toFixed(2)}% ` +
                `vs the recorded buy price ₹${formatCurrency(costBasisDivergence.ours)}). Informational cross-check.`,
        });
    }
    if (pledge && (pledge.pledged > 0 || pledge.authorised > 0)) {
        const parts: string[] = [];
        if (pledge.pledged > 0) parts.push(`${formatQuantity(pledge.pledged)} pledged`);
        if (pledge.authorised > 0) parts.push(`${formatQuantity(pledge.authorised)} authorised`);
        notes.push({icon: "ph-lock-simple", tone: "muted", text: parts.join(" · ")});
    }
    if (!priceUnavailable && !dayKnown) {
        notes.push({
            icon: "ph-minus-circle",
            tone: "muted",
            text: "Day change unknown — the broker basis is missing, so this is not shown as flat.",
        });
    }
    if (priceUnavailable) {
        notes.push({
            icon: "ph-warning-circle",
            tone: "warn",
            text: `${unknownReason.note} Value and P&L are withheld rather than shown as a loss.`,
        });
    }

    const caption = state.selectedCard.mf
        ? details.info.fundHouse
        : isNps
            ? details.info.pfm_name
            : stockCaption(details.info.companyName, details.info.industry, displayName);
    const askLabel = `Ask about ${(displayName || "").split(" ")[0] || "this holding"}`;

    return (
        <div className={style.container}>
            <div className={style.hero}>
                <div className={style.heroLeft}>
                    <span className={style.heroTitle}>{displayName}</span>
                    {caption && <span className={style.heroSub}>{caption}</span>}
                </div>
                <div className={style.heroRight}>
                    {priceUnavailable ? (
                        <span className={style.priceUnavailable} title={unknownReason.note}>
                            <i className="ph ph-warning"/>
                            <span>{unknownReason.label}</span>
                        </span>
                    ) : (
                        <>
                            <span className={style.heroPrice}>₹{formatCurrency(activePrice)}</span>
                            {rowStale.stale && (
                                <span className={style.staleChip} title={staleNote(rowStale.priceAsOf)}>
                                    {staleNote(rowStale.priceAsOf)}
                                </span>
                            )}
                            {heroDayChange ? (
                                <span
                                    className={style.heroPct}
                                    style={{color: isMoneyMasked() ? undefined : heroDayChange.positive ? CLR_GAIN : CLR_LOSS}}
                                >
                                    {heroDayChange.rupee}
                                    {heroDayChange.percent ? ` (${heroDayChange.percent})` : ""}
                                    {isNps ? " vs last week" : ""}
                                    {heroDayChange.disagree && (
                                        <i
                                            className={`ph ph-warning ${style.sourcesDisagree}`}
                                            title="Sources disagree: the market feed's day change points the other way. Showing the broker figure."
                                            aria-label="Sources disagree"
                                        />
                                    )}
                                </span>
                            ) : (
                                /* ak-7lj3: explicit-unknown → never ₹0. */
                                <span className={`${style.heroPct} ${style.mutedText}`}>Day change unknown</span>
                            )}
                        </>
                    )}
                </div>
            </div>

            <div className={style.ivRow}>
                <div className={style.ivCell}>
                    <span className={style.ivLabel}>Invested</span>
                    {invested === null ? (
                        <span className={style.ivValueMuted}>—</span>
                    ) : (
                        <span className={style.ivValue}>₹{formatCurrency(invested)}</span>
                    )}
                </div>
                <div className={style.ivCell}>
                    <span className={style.ivLabel}>Current</span>
                    {priceUnavailable ? (
                        <span className={style.ivValueMuted}>—</span>
                    ) : (
                        <span className={style.ivValue}>₹{formatCurrency(currentValue)}</span>
                    )}
                </div>
                <div className={style.ivCell}>
                    <span className={style.ivLabel}>P&amp;L</span>
                    {priceUnavailable ? (
                        <span className={style.ivValueMuted}>—</span>
                    ) : (
                        <span className={style.ivValue} style={{color: moneyColor(pnl, CLR_GAIN, CLR_LOSS)}}>
                            {signedMoney(pnl)}
                        </span>
                    )}
                </div>
            </div>

            {notes.map((n) => (
                <div key={n.text} className={style.note}>
                    <i className={`ph ${n.icon} ${style[("noteIcon_" + n.tone) as "noteIcon_muted"]}`} aria-hidden/>
                    <span>{n.text}</span>
                </div>
            ))}

            <div className={style.segmented} role="tablist">
                {["Technicals", "Transactions"].map((label, idx) => (
                    <button
                        key={label}
                        type="button"
                        role="tab"
                        aria-selected={activeTab === idx}
                        onClick={() => setActiveTab(idx)}
                        className={`${style.segment} ${activeTab === idx ? style.segmentActive : ""}`}
                    >
                        {label}
                    </button>
                ))}
            </div>

            {/* ak-0baa: Stocks — session cells fall back to the stored last session,
                plus indicators + close chart from the stored NSE daily candles. */}
            {activeTab === 0 && isStocks && details.buyCode && (
                <StockTechnicals
                    symbol={details.buyCode}
                    live={{open: details.info.open, close: details.info.close, dayHigh: details.info.dayHigh, dayLow: details.info.dayLow}}
                />
            )}
            {activeTab === 0 && !(isStocks && details.buyCode) && (
                <>
                    <div className={style.techGrid}>
                        {technicalRows.map((r) => (
                            <div className={style.techCell} key={r.k}>
                                <span className={style.techLabel}>{r.k}</span>
                                <span className={r.missing ? style.techValueMissing : style.techValue}>{r.v}</span>
                            </div>
                        ))}
                    </div>
                    {techNote && <span className={style.footNote}>{techNote}</span>}
                </>
            )}

            {activeTab === 1 && (
                <div className={style.tableScroll}>
                    <div className={style.table}>
                        <div className={style.tableHead}>
                            <span>Date</span>
                            <span>{isMfOrNps ? "NAV" : "Price"}</span>
                            <span>{isMfOrNps ? "Units" : "Qty"}</span>
                            <span>Total</span>
                            <span>Action</span>
                        </div>
                        {financialData.length > 0 ? (
                            financialData.map((row, index) => {
                                const price = Number(row.price);
                                const quant = Number(row.quant);
                                const total = price * quant;
                                // ak-nfma: never present the Kite sync day as the buy date.
                                const dateNote = state.selectedCard.stocks ? transactionDateNote(row) : null;
                                return (
                                    <div className={style.tableRow} key={index}>
                                        {dateNote ? (
                                            <span className={style.dateNote}>{dateNote}</span>
                                        ) : (
                                            <span>{formatDateString(row.date)}</span>
                                        )}
                                        <span>₹{formatCurrency(price)}</span>
                                        <span>
                                            {quant.toLocaleString("en-IN", {
                                                minimumFractionDigits: isMfOrNps ? 3 : 0,
                                                maximumFractionDigits: isMfOrNps ? 3 : 0,
                                            })}
                                        </span>
                                        <span>₹{formatCurrency(total)}</span>
                                        <span className={row.transactionType === "buy" ? style.buyAction : style.sellAction}>
                                            {row.transactionType.toUpperCase()}
                                        </span>
                                    </div>
                                );
                            })
                        ) : (
                            // ak-o1xo: say WHY it's empty (loading / failed / Kite-synced lot).
                            <div
                                className={style.tableEmpty}
                                role={txState === "error" ? "alert" : undefined}
                                aria-busy={txState === "loading" || undefined}
                            >
                                {TRANSACTIONS_TEXT[txState === "rows" ? "empty" : txState]}
                                {txState === "error" && (
                                    <>
                                        {" "}
                                        <button
                                            type="button"
                                            className="btn btn-ghost"
                                            // Bypass the cache: a failed or empty response must not be reused.
                                            onClick={() => void fetchTransactions(getServiceType(), true)}
                                        >
                                            Retry
                                        </button>
                                    </>
                                )}
                            </div>
                        )}
                    </div>
                </div>
            )}

            {(onAsk || onDelete) && (
                <div className={style.actions}>
                    {onAsk && (
                        <button type="button" className={`btn btn-primary ${style.actionBtn}`} onClick={onAsk}>
                            <i className="ph ph-sparkle" aria-hidden/>
                            {askLabel}
                        </button>
                    )}
                    {onDelete && (
                        <button
                            type="button"
                            className={`btn btn-secondary ${style.actionBtn} ${style.deleteBtn}`}
                            onClick={onDelete}
                            disabled={deleteBusy}
                            aria-busy={deleteBusy || undefined}
                        >
                            <i className="ph ph-trash" aria-hidden/>
                            {deleteBusy ? "Checking…" : "Delete…"}
                        </button>
                    )}
                </div>
            )}
            {kiteUnverifiable && onDeleteUnchecked && (
                <div className={style.kiteWarn} role="alert">
                    <span>
                        <i className="ph ph-warning" aria-hidden/> {KITE_UNVERIFIABLE_NOTE}
                    </span>
                    <button
                        type="button"
                        className={`btn btn-secondary ${style.actionBtn} ${style.deleteBtn}`}
                        onClick={onDeleteUnchecked}
                        disabled={deleteBusy}
                    >
                        <i className="ph ph-trash" aria-hidden/>
                        {DELETE_UNCHECKED_LABEL}
                    </button>
                </div>
            )}
        </div>
    );
};

export default MSNDetails;
