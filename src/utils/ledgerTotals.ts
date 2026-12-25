// ak-beju (ak-alg5 H1): the Home "Ledger net" tile. A failed or malformed
// transactions read is unknown, never a green ₹0.00.

export interface LedgerTotals {
    in: number;
    out: number;
    net: number;
}

const finiteOrNull = (v: unknown): number | null => {
    if (v === null || v === undefined || v === "") return null;
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
};

/** BE `in_sum` / `out_sum` / `net`, verbatim; null unless all three are numbers. */
export const readLedgerTotals = (res: unknown): LedgerTotals | null => {
    const r = (res ?? {}) as {in_sum?: unknown; out_sum?: unknown; net?: unknown};
    const inSum = finiteOrNull(r.in_sum);
    const outSum = finiteOrNull(r.out_sum);
    const net = finiteOrNull(r.net);
    if (inSum === null || outSum === null || net === null) return null;
    return {in: inSum, out: outSum, net};
};

/** What the tile shows when there are no totals: still loading, or the read failed. */
export const ledgerUnknownNote = (failed: boolean): string => (failed ? "Couldn't load" : "Loading…");
