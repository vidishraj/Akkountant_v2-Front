import React, {useMemo, useState} from "react";
import {FOContract} from "../../utils/interfaces";
import {useMSNContext} from "../../contexts/MSNContext.tsx";
import {formatCurrency, moneyColor, signedMoney} from "../WealthDigest/formatters.ts";
import {FO_EXPIRED_NOTE, FO_PNL_LABEL, hasExpired, openContracts, openTotals, realisedContracts, realisedQty, showTotal} from "../../utils/foPositions.ts";
import style from "./MSNHome.module.scss";

type SortKey = "name" | "pnl" | "contracts";

interface GroupedContract {
    underlying: string;
    contracts: FOContract[];
    totalPnl: number;
    contractCount: number;
}

/**
 * FE-4 (ak-gkqp) Nocturne-skin of the F&O P&L panel. Preserves the pre-FE-4
 * grouping (by underlying) + sort + expand pattern byte-for-byte; only the
 * rendering swaps from MUI to plain divs + Nocturne SCSS.
 *
 * ak-mawy (BE ak-qo35): the list is REALISED P&L, so only contracts with a
 * closed or expired qty; open positions are listed below at cost.
 */
const FOSection: React.FC = () => {
    const {state, fetchAndSetFOSummary} = useMSNContext();
    const data = state.foSummary;
    const [sortKey, setSortKey] = useState<SortKey>("pnl");
    const [sortAsc, setSortAsc] = useState(false);
    const [expandedUnderlying, setExpandedUnderlying] = useState<string | null>(null);

    const CLR_GAIN = "oklch(0.80 0.13 155)";
    const CLR_LOSS = "oklch(0.74 0.15 25)";

    const groupedContracts = useMemo((): GroupedContract[] => {
        if (!data || !data.contracts) return [];
        const groups = new Map<string, GroupedContract>();
        realisedContracts(data.contracts).forEach((contract) => {
            const existing = groups.get(contract.underlying) || {
                underlying: contract.underlying,
                contracts: [],
                totalPnl: 0,
                contractCount: 0,
            };
            existing.contracts.push(contract);
            existing.totalPnl += contract.pnl;
            existing.contractCount++;
            groups.set(contract.underlying, existing);
        });
        return Array.from(groups.values());
    }, [data]);

    const open = useMemo(() => openContracts(data), [data]);
    const anyExpired = useMemo(() => hasExpired(realisedContracts(data?.contracts)), [data]);
    const totals = openTotals(data, open);

    const sortedGroups = useMemo(() => {
        const sorted = [...groupedContracts];
        sorted.sort((a, b) => {
            let cmp = 0;
            switch (sortKey) {
                case "name":
                    cmp = a.underlying.localeCompare(b.underlying);
                    break;
                case "pnl":
                    cmp = a.totalPnl - b.totalPnl;
                    break;
                case "contracts":
                    cmp = a.contractCount - b.contractCount;
                    break;
            }
            return sortAsc ? cmp : -cmp;
        });
        return sorted;
    }, [groupedContracts, sortKey, sortAsc]);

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
        {key: "contracts", label: "Contracts"},
    ];

    // ak-alg5 I6: a failed load is not "still loading".
    if (data === null && state.historyError.fo) {
        return (
            <div className={style.emptyPanel} role="alert">
                <span className={style.emptyPrimary}>Couldn't load F&amp;O history</span>
                <button type="button" className="btn btn-secondary" onClick={() => void fetchAndSetFOSummary(true)}>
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

    if (data.tradeCount === 0) {
        return (
            <div className={style.emptyPanel}>
                <span className={style.emptyPrimary}>No F&amp;O trades</span>
                <span className={style.emptySub}>Upload a statement to see F&amp;O P&amp;L</span>
            </div>
        );
    }

    return (
        <>
            <div className={style.sortBar} role="toolbar" aria-label="Sort F&O P&L">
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
                {sortedGroups.length === 0 && (
                    <span className={style.emptySub}>No closed or expired contracts yet.</span>
                )}
                {sortedGroups.map((group) => {
                    const isExpanded = expandedUnderlying === group.underlying;
                    return (
                        <React.Fragment key={group.underlying}>
                            <button
                                type="button"
                                className={style.historicalRow}
                                style={{borderLeft: `3px solid ${moneyColor(group.totalPnl, CLR_GAIN, CLR_LOSS) ?? "var(--color-neutral-700)"}`}}
                                onClick={() => setExpandedUnderlying(isExpanded ? null : group.underlying)}
                                aria-expanded={isExpanded}
                            >
                                <span className={style.rowSymbol}>{group.underlying}</span>
                                <span className={style.historicalMeta}>
                                    <span>{group.contractCount} contract{group.contractCount !== 1 ? "s" : ""}</span>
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
                                    {group.contracts.map((contract, idx) => (
                                        <div
                                            key={`${contract.symbol}_${contract.expiry_date}_${idx}`}
                                            className={style.expandedTradeRow}
                                        >
                                            <span>
                                                {contract.strike_price}{" "}
                                                <span
                                                    style={{
                                                        color: contract.option_type === "CE" ? CLR_GAIN : CLR_LOSS,
                                                        fontWeight: 600,
                                                    }}
                                                >
                                                    {contract.option_type}
                                                </span>
                                            </span>
                                            <span>{contract.expiry_date}</span>
                                            <span>Qty: {realisedQty(contract) ?? contract.buy_qty}</span>
                                            <span style={{color: moneyColor(contract.pnl, CLR_GAIN, CLR_LOSS)}}>
                                                {signedMoney(contract.pnl)}
                                            </span>
                                        </div>
                                    ))}
                                </div>
                            )}
                        </React.Fragment>
                    );
                })}
            </div>
            {/* ak-dopp: design footer, from the BE totals that feed the hero
                "F&O P&L" tile (ak-mawy: realised only). */}
            <span className={style.historyFooter}>
                {FO_PNL_LABEL}{" "}
                <span style={{color: moneyColor(data.netPnL, CLR_GAIN, CLR_LOSS)}}>
                    {signedMoney(data.netPnL)}
                </span>{" "}
                across {data.tradeCount.toLocaleString("en-IN")} trade{data.tradeCount !== 1 ? "s" : ""}
            </span>
            {/* ak-mawy review m1: say how expired legs entered the realised P&L. */}
            {anyExpired && <span className={style.emptySub}>{FO_EXPIRED_NOTE}</span>}

            {/* ak-mawy: open positions at cost — not in the realised P&L above. */}
            {open.length > 0 && (
                <section className={style.foOpen} aria-label="Open F&O positions">
                    <div className={style.foOpenHead}>
                        <span className={style.foOpenTitle}>
                            Open positions <span className={style.foOpenCount}>{totals.count}</span>
                        </span>
                        <span className={style.foOpenNote}>at cost · not in realized P&amp;L</span>
                    </div>
                    {open.map((c, idx) => (
                        <div key={`${c.symbol}_${c.expiry_date}_${idx}`} className={style.foOpenRow}>
                            <span className={style.foOpenSymbol}>
                                {c.underlying} {c.strike_price}{" "}
                                <span style={{color: c.option_type === "CE" ? CLR_GAIN : CLR_LOSS, fontWeight: 600}}>
                                    {c.option_type}
                                </span>
                            </span>
                            <span className={style.foOpenMeta}>
                                {c.expiry_date} · {c.position === "short" ? "Short" : "Long"} {c.open_qty}
                            </span>
                            <span className={style.foOpenCost}>
                                {typeof c.open_cost === "number" && Number.isFinite(c.open_cost)
                                    ? `₹${formatCurrency(c.open_cost)}`
                                    : "—"}
                            </span>
                        </div>
                    ))}
                    {(showTotal(totals.longCost) || showTotal(totals.shortPremium)) && (
                        <span className={style.historyFooter}>
                            {showTotal(totals.longCost) && <>Premium paid on open longs ₹{formatCurrency(totals.longCost)}</>}
                            {showTotal(totals.longCost) && showTotal(totals.shortPremium) && " · "}
                            {showTotal(totals.shortPremium) && <>{showTotal(totals.longCost) ? "received" : "Premium received"} on open shorts ₹{formatCurrency(totals.shortPremium)}</>}
                        </span>
                    )}
                </section>
            )}
        </>
    );
};

export default FOSection;
