// ak-o1xo: what the holding detail's Transactions tab shows.
// Kite-synced lots (buyID "CUSTOM-…") are created without any transaction
// rows, so an empty list there is expected, not a failure; a failed fetch
// must say so (it used to render the same empty table, plus an unrelated
// "Error fetching EPG" toast).

export const KITE_LOT_PREFIX = "CUSTOM-";

export type TransactionsTabState = "rows" | "loading" | "error" | "empty-kite" | "empty";

export function transactionsTabState(input: {
    rowCount: number;
    loading: boolean;
    error: boolean;
    buyId: unknown;
    /** Review m1: only Stocks lots come from Kite; never label MF/NPS that way. */
    isStocks: boolean;
}): TransactionsTabState {
    if (input.rowCount > 0) return "rows";
    if (input.error) return "error";
    if (input.loading) return "loading";
    return input.isStocks && typeof input.buyId === "string" && input.buyId.startsWith(KITE_LOT_PREFIX)
        ? "empty-kite"
        : "empty";
}

export const TRANSACTIONS_TEXT: Record<Exclude<TransactionsTabState, "rows">, string> = {
    loading: "Loading transactions…",
    error: "Couldn't load transactions.",
    "empty-kite": "Synced from Kite — no trade history recorded.",
    empty: "No transactions on record for this holding.",
};

// ak-nfma (BE ak-z17s): a Kite-synced lot's BUY row is dated the day of the
// sync, at the Kite average price; Kite doesn't say when the shares were
// bought. Rows carrying syncedFromKite:true show a note in the Date column
// instead of that date. Rows without the field (older BE) show their date.
// The BE flags by buyId, so a later SELL of a Kite lot carries the flag too;
// its date is real, so only BUY rows get the note.
export const KITE_DATE_NOTE = "Synced from Kite, real buy date unknown";

export function transactionDateNote(row: {
    syncedFromKite?: unknown;
    dateNote?: unknown;
    transactionType?: unknown;
}): string | null {
    if (row.syncedFromKite !== true) return null;
    if (String(row.transactionType ?? "").toLowerCase() !== "buy") return null;
    const note = typeof row.dateNote === "string" ? row.dateNote.trim() : "";
    if (!note) return KITE_DATE_NOTE;
    return note.charAt(0).toUpperCase() + note.slice(1);
}
