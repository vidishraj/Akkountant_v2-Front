// ak-gatr (pairs with BE ak-9g5b): stock sales whose buy cost is unknown
// (a tradebook sell with no earlier buy, e.g. an IPO allotment, or the part
// of a sell beyond the shares held). Overseer 12-25: they are listed for him
// to fill in, and an unknown cost is NEVER shown as a 0 cost or 0 P&L.
import type {RealizedPnLResponse, UnknownCostTrade} from "./interfaces";
import {toUnits} from "./holdings.ts";

// Numbers may arrive as strings (Decimal columns); coerce, don't drop the row.
const num = (v: unknown): number | null => {
    const n = toUnits(v);
    return Number.isFinite(n) ? n : null;
};

/** The unknown-cost sales of a realized-P&L read; malformed rows are skipped. */
export function unknownCostTrades(data: RealizedPnLResponse | null | undefined): UnknownCostTrade[] {
    const raw = (data as {unknownCostTrades?: unknown} | null | undefined)?.unknownCostTrades;
    if (!Array.isArray(raw)) return [];
    const out: UnknownCostTrade[] = [];
    for (const r of raw) {
        if (!r || typeof r !== "object") continue;
        const o = r as Record<string, unknown>;
        const sellID = num(o.sellID);
        const quantity = num(o.quantity);
        const sellPrice = num(o.sellPrice);
        if (sellID === null || quantity === null || sellPrice === null || typeof o.symbol !== "string") continue;
        out.push({
            sellID,
            symbol: o.symbol,
            buyID: o.buyID === null || o.buyID === undefined ? null : String(o.buyID),
            sellDate: typeof o.sellDate === "string" ? o.sellDate : "",
            quantity,
            sellPrice,
            buyPrice: null,
            profit: null,
        });
    }
    return out;
}

/** How many sales have an unknown cost: the server count, else the list length. */
export function unknownCostCount(data: RealizedPnLResponse | null | undefined): number {
    const n = num((data as {unknownCostCount?: unknown} | null | undefined)?.unknownCostCount);
    return n !== null && n >= 0 ? n : unknownCostTrades(data).length;
}

/**
 * The realized total to show, or null for a dash: when every sale has an
 * unknown cost there is no known total, and a 0 would be fake.
 */
export function knownRealizedPnL(data: RealizedPnLResponse | null | undefined): number | null | undefined {
    if (!data) return undefined;
    if (data.tradeCount === 0 && unknownCostCount(data) > 0) return null;
    return data.netRealizedPnL;
}

/** True when there is nothing at all to show: no known AND no unknown-cost sale. */
export function noRealizedSales(data: RealizedPnLResponse): boolean {
    return data.tradeCount === 0 && unknownCostCount(data) === 0;
}

/**
 * A typed cost per share, as the server accepts it: a number > 0 with at most
 * 2 decimals. Returns the number, or the message to show.
 */
export function parseCost(input: string): {ok: true; value: number} | {ok: false; error: string} {
    const t = input.trim();
    if (t === "") return {ok: false, error: "Enter the cost per share"};
    if (!/^\d+(\.\d{1,2})?$/.test(t)) return {ok: false, error: "Use a number with at most 2 decimals"};
    const value = Number(t);
    if (!(value > 0)) return {ok: false, error: "The cost must be more than 0"};
    return {ok: true, value};
}

/** The message for a failed save (BE ak-9g5b statuses). */
export function costSaveError(status: number | undefined, code?: string): string {
    if (status === 409 || code === "COST_ALREADY_KNOWN") return "This sale already has a cost. Refreshing the list.";
    if (status === 404) return "This sale wasn't found. Refreshing the list.";
    if (status === 400) return "The server didn't accept that cost. Use a number above 0 with at most 2 decimals.";
    return "Couldn't save the cost. Try again.";
}

/** Footer / tile note for sales left out of the totals. "" when none. */
export function unknownCostNote(count: number): string {
    if (count <= 0) return "";
    return `${count} sale${count === 1 ? "" : "s"} with unknown cost not included`;
}
