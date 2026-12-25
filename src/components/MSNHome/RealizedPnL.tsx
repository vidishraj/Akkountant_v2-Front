import React, {useMemo, useState} from "react";
import {RealizedTrade} from "../../utils/interfaces";
import {useMSNContext} from "../../contexts/MSNContext.tsx";
import {formatCurrency, moneyColor, signedMoney} from "../WealthDigest/formatters.ts";
import style from "./MSNHome.module.scss";
import {formatUnits, toUnits} from "../../utils/holdings.ts";
import {noRealizedSales, unknownCostCount, unknownCostNote, unknownCostTrades} from "../../utils/unknownCostSells";
import UnknownCostSells from "./UnknownCostSells";

type SortKey = "name" | "pnl" | "trades";

interface GroupedTrade {
    symbol: string;
    trades: RealizedTrade[];
    totalPnl: number;
    totalQty: number;
}

/**
 * FE-4 (ak-gkqp) Nocturne-skin of the realized-gains panel. Preserves the
 * pre-FE-4 grouping (by symbol) + sort + expand pattern byte-for-byte;
 * only the rendering swaps from MUI (Card/Chip/Expand) to plain divs +
 * Nocturne SCSS.
 */
const RealizedPnL: React.FC = () => {
    const {state, fetchAndSetRealizedPnL} = useMSNContext();
    const data = state.realizedPnl;
    const [sortKey, setSortKey] = useState<SortKey>("pnl");
    const [sortAsc, setSortAsc] = useState(false);
    const [expandedSymbol, setExpandedSymbol] = useState<string | null>(null);

    const CLR_GAIN = "oklch(0.80 0.13 155)";
    const CLR_LOSS = "oklch(0.74 0.15 25)";

    const groupedTrades = useMemo((): GroupedTrade[] => {
        if (!data || !data.trades) return [];
        const groups = new Map<string, GroupedTrade>();
        data.trades.forEach((trade) => {
            const existing = groups.get(trade.symbol) || {
                symbol: trade.symbol,
                trades: [],
                totalPnl: 0,
                totalQty: 0,
            };
            existing.trades.push(trade);
            existing.totalPnl += trade.profit;
            existing.totalQty += toUnits(trade.quantity);
            groups.set(trade.symbol, existing);
        });
        return Array.from(groups.values());
    }, [data]);

    const sortedGroups = useMemo(() => {
        const sorted = [...groupedTrades];
        sorted.sort((a, b) => {
            let cmp = 0;
            switch (sortKey) {
                case "name":
                    cmp = a.symbol.localeCompare(b.symbol);
                    break;
                case "pnl":
                    cmp = a.totalPnl - b.totalPnl;
                    break;
                case "trades":
                    cmp = a.trades.length - b.trades.length;
                    break;
            }
            return sortAsc ? cmp : -cmp;
        });
        return sorted;
    }, [groupedTrades, sortKey, sortAsc]);

    const handleSort = (key: SortKey) => {
        if (sortKey === key) {
            setSortAsc(!sortAsc);
        } else {
            setSortKey(key);
            setSortAsc(false);
        }
    };

    const sortOptions: {key: SortKey; label: string}[] = [
        {key: "name", label: "Name"},
        {key: "pnl", label: "P&L"},
        {key: "trades", label: "Trades"},
    ];

    // ak-alg5 I6: a failed load is not "still loading".
    if (data === null && state.historyError.realizedPnl) {
        return (
            <div className={style.emptyPanel} role="alert">
                <span className={style.emptyPrimary}>Couldn't load realized P&amp;L</span>
                <button type="button" className="btn btn-secondary" onClick={() => void fetchAndSetRealizedPnL(true)}>
                    Retry
                </button>
            </div>
        );
    }

    if (data === null) {
        return (
            <div className={style.emptyPanel}>
                <span className={style.spinner}><i className="ph ph-spinner"/></span>
            </div>
        );
    }

    // ak-gatr: unknown-cost sales are listed, never hidden (BE ak-9g5b).
    const unknownSells = unknownCostTrades(data);
    const unknownCount = unknownCostCount(data);
    const unknownSection = (
        <UnknownCostSells sells={unknownSells} count={unknownCount} onSaved={() => fetchAndSetRealizedPnL(true)}/>
    );

    if (noRealizedSales(data)) {
        return (
            <div className={style.emptyPanel}>
                <span className={style.emptyPrimary}>No historical equity trades</span>
                <span className={style.emptySub}>Upload a statement to see realized P&amp;L</span>
            </div>
        );
    }

    if (data.tradeCount === 0) {
        // Every sale has an unknown cost: list them, no "No trades" text.
        return (
            <>
                {unknownSection}
                <span className={style.historyFooter}>No sale with a known cost yet, so there is no realized P&amp;L to show.</span>
            </>
        );
    }

    return (
        <>
            {unknownSection}
            <div className={style.sortBar} role="toolbar" aria-label="Sort realized P&L">
                {sortOptions.map(({key, label}) => {
                    const active = sortKey === key;
                    return (
                        <button
                            key={key}
                            type="button"
                            onClick={() => handleSort(key)}
                            className={`${style.sortChip} ${active ? style.sortChipActive : ""}`}
                            aria-pressed={active}
                        >
                            {label}
                            {active && <i className={`ph ${sortAsc ? "ph-arrow-up" : "ph-arrow-down"}`}/>}
                        </button>
                    );
                })}
            </div>
            <div className={style.scrollContainer}>
                {sortedGroups.map((group) => {
                    const isExpanded = expandedSymbol === group.symbol;
                    return (
                        <React.Fragment key={group.symbol}>
                            <button
                                type="button"
                                className={style.historicalRow}
                                style={{borderLeft: `3px solid ${moneyColor(group.totalPnl, CLR_GAIN, CLR_LOSS) ?? "var(--color-neutral-700)"}`}}
                                onClick={() => setExpandedSymbol(isExpanded ? null : group.symbol)}
                                aria-expanded={isExpanded}
                            >
                                <span className={style.rowSymbol}>{group.symbol}</span>
                                {/* ak-dopp: design one-liner "N trades · Qty N". */}
                                <span className={style.historicalMetaInline}>
                                    {group.trades.length} trade{group.trades.length !== 1 ? "s" : ""} · Qty {formatUnits(group.totalQty)}
                                </span>
                                <span className={style.historicalPnl}>
                                    <span style={{color: moneyColor(group.totalPnl, CLR_GAIN, CLR_LOSS)}}>
                                        {signedMoney(group.totalPnl)}
                                    </span>
                                    <i className={`ph ${isExpanded ? "ph-caret-up" : "ph-caret-down"}`}/>
                                </span>
                            </button>

                            {isExpanded && (
                                <div className={style.expandedTradesContainer}>
                                    {group.trades.map((trade) => (
                                        <div key={trade.sellID} className={style.expandedTradeRow}>
                                            <span>
                                                ₹{formatCurrency(trade.buyPrice)} → ₹{formatCurrency(trade.sellPrice)}
                                            </span>
                                            <span>Qty: {formatUnits(toUnits(trade.quantity))}</span>
                                            <span style={{color: moneyColor(trade.profit, CLR_GAIN, CLR_LOSS)}}>
                                                {signedMoney(trade.profit)}
                                            </span>
                                            <span>{trade.sellDate}</span>
                                        </div>
                                    ))}
                                </div>
                            )}
                        </React.Fragment>
                    );
                })}
            </div>
            {/* ak-dopp: design footer. BE totals — the same numbers as the
                hero "Realized P&L" tile, so the two can't disagree. */}
            <span className={style.historyFooter}>
                Equity P&amp;L{" "}
                <span style={{color: moneyColor(data.netRealizedPnL, CLR_GAIN, CLR_LOSS)}}>
                    {signedMoney(data.netRealizedPnL)}
                </span>{" "}
                across {data.tradeCount.toLocaleString("en-IN")} trade{data.tradeCount !== 1 ? "s" : ""}
                {" · "}{sortedGroups.length} symbol{sortedGroups.length !== 1 ? "s" : ""}
                {unknownCount > 0 && <>{" · "}{unknownCostNote(unknownCount)}</>}
            </span>
        </>
    );
};

export default RealizedPnL;
