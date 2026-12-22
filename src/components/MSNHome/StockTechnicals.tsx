import React, {useEffect, useState} from "react";
import style from "./MSNDetails.module.scss";
import {fetchStockCandles, fetchStockIndicators} from "../../services/stockTechnicalsService.ts";
import {
    buildClosePath,
    CANDLE_RANGES,
    indicatorRows,
    sessionRows,
    type StockCandle,
    type StockIndicators,
    type TechFormatters,
    type TechRow,
} from "../../utils/stockTechnicals.ts";
import {useAmountsHidden} from "../../contexts/PrivacyContext.tsx";
import {MONEY_DIGITS_MASK} from "../WealthDigest/formatters.ts";

interface Props {
    /** Trading symbol (row buyCode). */
    symbol: string;
    /** The live feed's session values (0 / missing when it has none). */
    live: {open: unknown; close: unknown; dayHigh: unknown; dayLow: unknown};
}

const dateFmt = new Intl.DateTimeFormat("en-IN", {timeZone: "UTC", day: "numeric", month: "short", year: "numeric"});
/** Review m2: dates are validated on read; still never throw on a bad one. */
const fmtDate = (d: string) => {
    const t = Date.parse(`${d}T00:00:00Z`);
    return Number.isFinite(t) ? dateFmt.format(new Date(t)) : d;
};

/**
 * ak-0baa: Stocks Technicals — the design's Open / Close / Day High / Day Low
 * grid, filled from the stored last session when the live feed has nothing,
 * plus indicators and a close-price chart from the stored NSE daily candles
 * (BE ak-fvaj D, split/bonus adjusted). "—" means not enough stored history.
 */
const StockTechnicals: React.FC<Props> = ({symbol, live}) => {
    const {amountsHidden} = useAmountsHidden();
    const [ind, setInd] = useState<StockIndicators | null | undefined>(undefined);
    const [range, setRange] = useState<string>("1y");
    // Review m4: candles carry the symbol + range they were fetched for.
    const [candles, setCandles] = useState<{symbol: string; range: string; rows: StockCandle[] | null} | null>(null);

    useEffect(() => {
        let active = true;
        setInd(undefined);
        fetchStockIndicators(symbol).then((r) => {
            if (active) setInd(r);
        });
        return () => {
            active = false;
        };
    }, [symbol]);

    useEffect(() => {
        let active = true;
        fetchStockCandles(symbol, range).then((rows) => {
            if (active) setCandles({symbol, range, rows});
        });
        return () => {
            active = false;
        };
    }, [symbol, range]);

    const fmt: TechFormatters = {
        price: (n) => (amountsHidden
            ? `₹${MONEY_DIGITS_MASK}`
            : `₹${n.toLocaleString("en-IN", {minimumFractionDigits: 2, maximumFractionDigits: 2})}`),
        date: fmtDate,
    };
    const loadingInd = ind === undefined;
    const session = sessionRows(live, ind ?? null, fmt);
    const indRows = indicatorRows(ind ?? null, fmt);
    const chartLoading = candles === null || candles.range !== range || candles.symbol !== symbol;
    // Never draw another symbol's history under this row.
    const path = candles?.rows && candles.symbol === symbol ? buildClosePath(candles.rows) : null;

    const notes: string[] = [];
    if (session.fromCandle) {
        notes.push(`Open / Close / High / Low are the last stored session (${fmtDate(session.fromCandle)}) — the live feed reported none.`);
    } else if (session.rows.some((r) => r.missing)) {
        notes.push("Not reported by the feed for this holding.");
    }
    if (ind === null) {
        notes.push("Indicators couldn't be loaded right now.");
    } else if (ind) {
        const asOf = ind.asOf ? ` as of ${fmtDate(ind.asOf)}` : "";
        notes.push(
            ind.candlesUsed === 0
                ? "No stored daily candles for this symbol yet, so indicators are unavailable."
                : `Indicators from ${ind.candlesUsed} stored NSE daily candles${asOf}; split/bonus adjusted, not comparable to your buy price. “—” = not enough history yet.`,
        );
    }

    const cell = (r: TechRow) => (
        <div className={style.techCell} key={r.k}>
            <span className={style.techLabel}>{r.k}</span>
            <span className={r.missing ? style.techValueMissing : style.techValue}>
                {loadingInd && r.missing ? "…" : r.v}
            </span>
            {r.sub && <span className={style.techSub}>{r.sub}</span>}
        </div>
    );

    return (
        <div className={style.stockTech}>
            <div className={style.techGrid}>{session.rows.map(cell)}</div>

            <div className={style.candleCard} aria-busy={chartLoading}>
                <div className={style.candleHead}>
                    <span className={style.techLabel}>Close price · adjusted</span>
                    <div className={style.candleRanges} role="group" aria-label="Chart range">
                        {CANDLE_RANGES.map((r) => (
                            <button
                                key={r.range}
                                type="button"
                                aria-pressed={range === r.range}
                                onClick={() => setRange(r.range)}
                                className={`${style.candleRange} ${range === r.range ? style.candleRangeActive : ""}`}
                            >
                                {r.label}
                            </button>
                        ))}
                    </div>
                </div>
                {path ? (
                    <div className={chartLoading ? style.candleLoading : undefined}>
                        <svg viewBox="0 0 600 120" preserveAspectRatio="none" className={style.candleSvg} role="img"
                             aria-label={`${symbol} close price, ${fmtDate(path.first)} to ${fmtDate(path.last)}`}>
                            <defs>
                                <linearGradient id="ak0baa-cg" x1="0" y1="0" x2="0" y2="1">
                                    <stop offset="0" stopColor="var(--color-accent)" stopOpacity="0.22"/>
                                    <stop offset="1" stopColor="var(--color-accent)" stopOpacity="0"/>
                                </linearGradient>
                            </defs>
                            <path d={path.area} fill="url(#ak0baa-cg)"/>
                            <path d={path.line} fill="none" stroke="var(--color-accent)" strokeWidth="1.5"
                                  vectorEffect="non-scaling-stroke" strokeLinejoin="round"/>
                        </svg>
                        <div className={style.candleFoot}>
                            <span>{fmtDate(path.first)}</span>
                            <span>Low {fmt.price(path.min)} · High {fmt.price(path.max)}</span>
                            <span>{fmtDate(path.last)}</span>
                        </div>
                    </div>
                ) : (
                    <div className={style.candleEmpty}>
                        {chartLoading
                            ? "Loading…"
                            : candles?.rows === null
                                ? "The price history couldn't be loaded right now."
                                : "Not enough stored daily candles for this range yet."}
                    </div>
                )}
            </div>

            <div className={style.techGrid}>{indRows.map(cell)}</div>
            {notes.map((n) => (
                <span key={n} className={style.footNote}>{n}</span>
            ))}
        </div>
    );
};

export default StockTechnicals;
