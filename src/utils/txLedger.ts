/**
 * ak-71dv slice 8 (tx-ledger-polish): ledger header sorting and month option
 * labels per Transactions.dc.html.
 *
 * Sorting is server-side: the column name goes to the BE as
 * Filter.sorted.column and must be a real Transactions column
 * (date / details / amount / tag); anything else is ignored there.
 */

export type SortDirection = "asc" | "desc";
export interface LedgerSort {
    sortBy: string;
    sortDirection: SortDirection;
}

/** Header-sortable ledger columns → BE column names. */
export const LEDGER_SORT_COLUMNS = {
    description: "details",
    category: "tag",
    date: "date",
    amount: "amount",
} as const;

/** Text columns start A → Z; date and amount start newest / largest first. */
const TEXT_COLUMNS = new Set<string>([LEDGER_SORT_COLUMNS.description, LEDGER_SORT_COLUMNS.category]);

/** Clicking a header: a new column starts at its natural order; the same column flips. */
export function nextLedgerSort(current: LedgerSort, column: string): LedgerSort {
    if (current.sortBy === column) {
        return {sortBy: column, sortDirection: current.sortDirection === "desc" ? "asc" : "desc"};
    }
    return {sortBy: column, sortDirection: TEXT_COLUMNS.has(column) ? "asc" : "desc"};
}

/** aria-sort for a column header. */
export function ariaSortFor(current: LedgerSort, column: string): "ascending" | "descending" | "none" {
    if (current.sortBy !== column) return "none";
    return current.sortDirection === "asc" ? "ascending" : "descending";
}

/** Phosphor arrow for the active column; "" when the column is not the sort. */
export function sortIconFor(current: LedgerSort, column: string): string {
    if (current.sortBy !== column) return "";
    return current.sortDirection === "asc" ? "ph-arrow-up" : "ph-arrow-down";
}

const MONTHS = ["January", "February", "March", "April", "May", "June", "July",
    "August", "September", "October", "November", "December"];

/**
 * Month option label: "December, 2026" (the filter value, which also drives
 * the date range) → "Dec 2026". Unknown shapes are returned unchanged.
 */
export function monthOptionLabel(value: string): string {
    const m = /^([A-Za-z]+), (\d{4})$/.exec(value.trim());
    if (!m) return value;
    const idx = MONTHS.findIndex((name) => name.toLowerCase() === m[1].toLowerCase());
    if (idx < 0) return value;
    return `${MONTHS[idx].slice(0, 3)} ${m[2]}`;
}
