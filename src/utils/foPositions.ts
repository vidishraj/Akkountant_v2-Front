// ak-mawy (FE pair for BE ak-qo35): /fetchFOSummary's netPnL and
// contracts[].pnl are REALISED only. contracts[] still lists open contracts
// (pnl = realised so far: 0 for an untouched open leg), and openContracts[]
// repeats those with open_qty > 0. So:
//   - the P&L list keeps only contracts with realised qty (closed + expired);
//   - open positions are listed separately, at cost (no mark-to-market).
// A partly closed lot shows in both. An older BE without the qty fields keeps
// the old behaviour (every contract in the P&L list, no open list).
import type {FOContract, FOSummaryResponse} from "./interfaces";

const n = (v: unknown): number | null => {
    const x = typeof v === "string" && v.trim() !== "" ? Number(v) : v;
    return typeof x === "number" && Number.isFinite(x) ? x : null;
};

/** True when the BE sends the ak-qo35 per-contract quantities. */
export function hasRealisedSplit(c: FOContract): boolean {
    return n(c.closed_qty) !== null || n(c.expired_qty) !== null || c.status !== undefined;
}

/** Quantity that produced realised P&L (closed + expired), or null on an older BE. */
export function realisedQty(c: FOContract): number | null {
    if (!hasRealisedSplit(c)) return null;
    return (n(c.closed_qty) ?? 0) + (n(c.expired_qty) ?? 0);
}

/** Contracts for the realised P&L list: realised qty > 0 (all of them on an older BE). */
export function realisedContracts(contracts: FOContract[] | null | undefined): FOContract[] {
    return (contracts ?? []).filter((c) => {
        const q = realisedQty(c);
        return q === null || q > 0;
    });
}

/** Open positions: the BE's openContracts[], else open rows of contracts[]. */
export function openContracts(summary: FOSummaryResponse | null | undefined): FOContract[] {
    if (!summary) return [];
    const list = Array.isArray(summary.openContracts)
        ? summary.openContracts
        : (summary.contracts ?? []).filter((c) => c.status === "open");
    return list.filter((c) => (n(c.open_qty) ?? 0) > 0);
}

export interface OpenTotals {
    count: number;
    /** Premium paid for open longs; null when the BE didn't send it. */
    longCost: number | null;
    /** Premium received for open shorts; null when the BE didn't send it. */
    shortPremium: number | null;
}

/** The BE's open totals (never re-summed here; the count falls back to the list length). */
export function openTotals(summary: FOSummaryResponse | null | undefined, open: FOContract[]): OpenTotals {
    return {
        count: n(summary?.openContractCount) ?? open.length,
        longCost: n(summary?.openLongCost),
        shortPremium: n(summary?.openShortPremium),
    };
}

/** True when any listed contract has quantity that expired (ak-qo35 settles it at 0). */
export function hasExpired(contracts: FOContract[]): boolean {
    return contracts.some((c) => (n(c.expired_qty) ?? 0) > 0);
}

/** A footer side is shown only for a real, non-zero BE value. */
export function showTotal(v: number | null): v is number {
    return v !== null && v !== 0;
}

export const FO_EXPIRED_NOTE = "Expired positions are settled at ₹0.";

export const FO_PNL_LABEL = "F&O realized P&L";
