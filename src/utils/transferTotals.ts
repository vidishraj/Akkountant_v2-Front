// ak-ops3 (BE ak-qzro): /fetchTransactions leaves own-account transfers
// (BOI sweeps to/from the sweep deposit, linked transfer pairs) out of
// in_sum / out_sum / net and reports them as transfer_in_sum /
// transfer_out_sum: positive magnitudes over the SAME filter, so for any
// filter in_sum + transfer_in_sum = all money in (and likewise out).
//
// The FE never re-derives these; it only reads and labels them so the
// In/Out tiles don't move unexplained.

export interface TransferTotals {
    in: number;
    out: number;
}

const finite = (v: unknown): number | null => {
    if (v === null || v === undefined || v === "") return null;
    const n = typeof v === "number" ? v : Number(v);
    return Number.isFinite(n) ? n : null;
};

/**
 * The response's transfer sums, or null when the BE doesn't send them (a BE
 * without ak-qzro): then In/Out still include transfers and nothing is
 * "excluded", so no label must be shown.
 */
export function readTransferTotals(res: {transfer_in_sum?: unknown; transfer_out_sum?: unknown} | null | undefined): TransferTotals | null {
    const i = finite(res?.transfer_in_sum);
    const o = finite(res?.transfer_out_sum);
    if (i === null && o === null) return null;
    return {in: Math.abs(i ?? 0), out: Math.abs(o ?? 0)};
}

/**
 * "Own transfers excluded · ₹X in / ₹Y out", or null when there is nothing
 * excluded (both zero, or the BE didn't report them).
 */
export function transfersExcludedText(t: TransferTotals | null, format: (n: number) => string): string | null {
    if (!t || (t.in === 0 && t.out === 0)) return null;
    return `Own transfers excluded · ₹${format(t.in)} in / ₹${format(t.out)} out`;
}
