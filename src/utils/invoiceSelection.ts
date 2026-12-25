// ak-texp (audit ak-38wg P1): bulk actions act only on selected invoices
// that are VISIBLE. The selection was cleared only when the page reloaded, so
// after "select all" a browser-side filter (date, currency, amount) hid rows
// that stayed selected, and bulk Delete / Status / Download hit them.

/** Selected invoice numbers that are in the visible (filtered) list, in list order. */
export function visibleSelection(
    selected: ReadonlySet<string>,
    visible: readonly {invoiceNumber: string}[],
): string[] {
    return visible.filter((inv) => selected.has(inv.invoiceNumber)).map((inv) => inv.invoiceNumber);
}
