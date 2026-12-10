// ak-nqvt: deleting a statement file also removes the transfer links on its
// transactions. Both legs can sit in the same file, and a partner row stays
// grouped if it has other links, so the note only says the matching entries
// are no longer paired. BE adds `transfer_links_removed` (int) to the delete
// response. Older servers omit it: no note then.

/** Count of removed transfer links, or 0 when absent/invalid. */
export function transferLinksRemoved(data: unknown): number {
    const n = (data as {transfer_links_removed?: unknown} | null | undefined)?.transfer_links_removed;
    return typeof n === "number" && Number.isInteger(n) && n > 0 ? n : 0;
}

/** Success toast for a file delete, with the transfer-pairing note when any were removed. */
export function fileDeletedMessage(data: unknown): string {
    const n = transferLinksRemoved(data);
    if (n === 0) return "File deleted successfully.";
    return `File deleted successfully. ${n} transfer pairing${n === 1 ? "" : "s"} removed; any matching entries elsewhere are no longer paired.`;
}
