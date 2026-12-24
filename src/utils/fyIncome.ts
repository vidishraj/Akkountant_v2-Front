/**
 * ak-kb2h (BE ak-q2f6 TDS + ak-dbm3 GST): reads the FY summary's income
 * split. Every figure is shown exactly as the BE returns it and never
 * recomputed here; a missing or non-numeric figure is null and shows "—".
 */
export interface FyIncome {
    label: string;
    receivedInr: number | null;
    tdsInr: number | null;
    bankCreditedInr: number | null;
    receivedNetInr: number | null;
    taxReceivedInr: number | null;
    invoicedInr: number | null;
    invoicedNetInr: number | null;
    taxInvoicedInr: number | null;
    approximate: boolean;
}

const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);

export function readFyIncome(raw: unknown): FyIncome | null {
    if (!raw || typeof raw !== "object") return null;
    const r = raw as Record<string, unknown>;
    return {
        label: typeof r.label === "string" ? r.label : "This FY",
        receivedInr: num(r.receivedInr),
        tdsInr: num(r.tdsInr),
        bankCreditedInr: num(r.bankCreditedInr),
        receivedNetInr: num(r.receivedNetInr),
        taxReceivedInr: num(r.taxReceivedInr),
        invoicedInr: num(r.invoicedInr),
        invoicedNetInr: num(r.invoicedNetInr),
        taxInvoicedInr: num(r.taxInvoicedInr),
        approximate: r.approximate === true,
    };
}

/** Label + key rows of the card, in display order. */
export const FY_RECEIVED_ROWS: ReadonlyArray<[string, keyof FyIncome]> = [
    ["Gross received", "receivedInr"],
    ["TDS deducted (claimable)", "tdsInr"],
    ["Credited to bank", "bankCreditedInr"],
    ["Income (net of GST)", "receivedNetInr"],
    ["GST collected", "taxReceivedInr"],
];
export const FY_INVOICED_ROWS: ReadonlyArray<[string, keyof FyIncome]> = [
    ["Net of GST", "invoicedNetInr"],
    ["GST invoiced", "taxInvoicedInr"],
    ["Total incl. GST", "invoicedInr"],
];
