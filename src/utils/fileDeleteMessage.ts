// ak-nqvt: deleting a statement file also removes the transfer links that
// paired its transactions with rows in OTHER accounts; those rows then count
// as ordinary spend/income again. BE adds `transfer_links_removed` (int) to
// the delete response. Older servers omit it: no note then.

/** Count of removed transfer links, or 0 when absent/invalid. */
export function transferLinksRemoved(data: unknown): number {
    const n = (data as {transfer_links_removed?: unknown} | null | undefined)?.transfer_links_removed;
    return typeof n === "number" && Number.isInteger(n) && n > 0 ? n : 0;
}

/** Success toast for a file delete, with the transfer-pairing note when any were removed. */
export function fileDeletedMessage(data: unknown): string {
    const n = transferLinksRemoved(data);
    if (n === 0) return "File deleted successfully.";
    return `File deleted successfully. ${n} transfer pairing${n === 1 ? "" : "s"} removed; the matching entries in other accounts now show as regular transactions.`;
}
