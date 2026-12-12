// ak-9dy3 (BE ak-fvaj E): watchlist off Kite instruments.
//
// Symbol search reads GET /watchlist/symbols (NSE's daily equity list);
// prices from GET /watchlist/ltp may be stale ("as of" an earlier session)
// or missing (last_price null, never 0). Pure helpers; no axios.

import type {WatchlistLtpTick, WatchlistSymbol} from "./interfaces";

/** Outcome of one symbol search, as the picker should show it. */
export type SymbolSearchOutcome =
    | {kind: "results"; results: WatchlistSymbol[]}
    /** BE still loading the daily NSE list: results are empty for now. */
    | {kind: "loading"}
    /** Older BE without /watchlist/symbols (404). */
    | {kind: "unavailable"};

const str = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v.trim() : null);

/** Normalise a 200 body from /watchlist/symbols; malformed rows are dropped. */
export function readSymbolSearch(raw: unknown): SymbolSearchOutcome {
    const o = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
    const rows = Array.isArray(o.results) ? o.results : [];
    const results: WatchlistSymbol[] = [];
    for (const r of rows) {
        if (!r || typeof r !== "object") continue;
        const x = r as Record<string, unknown>;
        const symbol = str(x.tradingsymbol);
        if (!symbol) continue;
        results.push({tradingsymbol: symbol, isin: str(x.isin), name: str(x.name), exchange: str(x.exchange) ?? "NSE"});
    }
    if (results.length === 0 && o.loading === true) return {kind: "loading"};
    return {kind: "results", results};
}

/** Status line for the picker (null = nothing to say). */
export function searchStatusText(outcome: SymbolSearchOutcome | "error" | null, hasQuery: boolean): string | null {
    if (!hasQuery || outcome === null) return null;
    if (outcome === "error") return "Could not search symbols. Try again.";
    if (outcome.kind === "unavailable") return "Search unavailable right now.";
    if (outcome.kind === "loading") return "The NSE symbol list is still loading. Try again in a moment.";
    return outcome.results.length === 0 ? "No NSE-listed equity matches." : null;
}

/** POST /watchlist body for a picked symbol (no Kite token needed any more). */
export function addBodyFor(s: WatchlistSymbol): {tradingsymbol: string; exchange: string; isin?: string} {
    return {
        tradingsymbol: s.tradingsymbol,
        exchange: s.exchange || "NSE",
        ...(s.isin ? {isin: s.isin} : {}),
    };
}

const SOURCE_LABEL: Record<string, string> = {
    nse: "NSE live",
    upstox: "Upstox",
    nse_bhavcopy: "NSE closing price (bhavcopy)",
    last_close: "last close",
};

const day = (iso: string): string | null => {
    const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
    if (!m) return null;
    const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
    const mi = Number(m[2]) - 1;
    return mi >= 0 && mi < 12 ? `${Number(m[3])} ${months[mi]} ${m[1]}` : null;
};

export interface LtpView {
    /** null = no price from any source → "—" (a 0 is treated the same: never a price). */
    ltp: number | null;
    stale: boolean;
    /** "as of 12 Dec 2026" when stale and dated; "as of an earlier session" when stale without a date. */
    asOfLabel: string | null;
    /** Tooltip: where the price came from. */
    sourceLabel: string | null;
    /** ltp − previous close; null when either is unknown (never a flat 0 guess). */
    dayChange: number | null;
    dayChangePct: number | null;
    /**
     * Label for the change row (review M1): "Day", or "Day · 12 Dec" when the
     * price is stale, so the change is read as THAT session's, same date as
     * the "as of" chip.
     */
    dayLabel: string;
}

/** How to show one /watchlist/ltp entry. */
export function ltpView(tick: WatchlistLtpTick | null | undefined): LtpView {
    const raw = tick?.last_price;
    const ltp = typeof raw === "number" && Number.isFinite(raw) && raw > 0 ? raw : null;
    const stale = tick?.stale === true && ltp !== null;
    const asOf = typeof tick?.as_of === "string" ? day(tick.as_of) : null;
    const src = typeof tick?.source === "string" && tick.source ? tick.source : null;
    // Review M1: BE fvaj E sends previous_close; older BEs only ohlc.close.
    const pc = typeof tick?.previous_close === "number" ? tick.previous_close : tick?.ohlc?.close;
    const prevClose = typeof pc === "number" && Number.isFinite(pc) && pc > 0 ? pc : null;
    const dayChange = ltp !== null && prevClose !== null ? ltp - prevClose : null;
    const shortDay = asOf ? asOf.replace(/ \d{4}$/, "") : null;
    return {
        ltp,
        stale,
        asOfLabel: stale ? (asOf ? `as of ${asOf}` : "as of an earlier session") : null,
        sourceLabel: src ? `Price source: ${SOURCE_LABEL[src] ?? src}` : null,
        dayChange,
        dayChangePct: dayChange !== null && prevClose !== null ? (dayChange / prevClose) * 100 : null,
        dayLabel: stale ? (shortDay ? `Day · ${shortDay}` : "Last session") : "Day",
    };
}
