// ak-texp (audit ak-38wg P1): the CA export's receipts. "Amount Received"
// read only the legacy `payment` object, which the server fills from the
// FIRST payment only, so every later payment recorded through Record payment
// was missing and the export understated receipts. The server already sends
// the settled total (totalPaidINR), the balance (balanceDueINR) and every
// payment (payments[], oldest first); the export now carries those as sent.
// No money math here: the numbers are the server's, verbatim.
import type {InvoiceData} from "./interfaces";

type Cell = string | number;

const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const str = (v: unknown): string => (typeof v === "string" ? v : "");

/** payments[] as the list/detail read sends it (ak-dxh0); unknown shapes are skipped. */
function paymentList(inv: InvoiceData): Record<string, unknown>[] {
    const raw = (inv as unknown as {payments?: unknown}).payments;
    return Array.isArray(raw) ? raw.filter((p): p is Record<string, unknown> => !!p && typeof p === "object") : [];
}

/** The receipt columns of the Invoices sheet. Blank (not 0) when the server sent nothing. */
export function receiptColumns(inv: InvoiceData): Record<string, Cell> {
    const paid = num(inv.totalPaidINR);
    const balance = num(inv.balanceDueINR);
    return {
        "Paid (INR)": paid ?? "",
        "Balance Due (INR)": balance ?? "",
        "Payments Recorded": paymentList(inv).length,
    };
}

/**
 * TDS on one payment, in INR (BE ak-q2f6 / ak-6408): the flat tdsInr, else
 * tds.amountInr. null when the server sent neither (no TDS, or an older read).
 */
function paymentTdsInr(p: Record<string, unknown>): number | null {
    const flat = num(p.tdsInr);
    if (flat !== null) return flat;
    const tds = p.tds;
    return tds && typeof tds === "object" ? num((tds as Record<string, unknown>).amountInr) : null;
}

/**
 * One row per recorded payment, for the Payments sheet. "Amount (INR)" is the
 * GROSS the invoice is settled by; "TDS (INR)" + "Bank Credit (INR)" split it
 * (tdsInr + bankCreditInr == inrAmount on the server). Add up either the gross
 * or the two parts, never all three.
 */
export function paymentRows(inv: InvoiceData): Record<string, Cell>[] {
    return paymentList(inv).map((p, i) => ({
        "Invoice #": inv.invoiceNumber,
        "Payment #": i + 1,
        "Received Date": str(p.receivedDate),
        "Amount": num(p.amount) ?? "",
        "Currency": str(p.currency) || inv.currency,
        "Amount (INR)": num(p.inrAmount) ?? "",
        "TDS (INR)": paymentTdsInr(p) ?? "",
        "Bank Credit (INR)": num(p.bankCreditInr) ?? "",
        "Method": str(p.method),
        "Bank Reference": str(p.bankReference),
        "Note": str(p.note),
    }));
}
