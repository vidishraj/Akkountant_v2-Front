// ak-8bt3 (ak-71dv slice 12a): the "signed" seal. Signing happens in the
// browser (signInvoicePDFLocal), so after a real signed download the FE tells
// the server with POST /freelance/invoices/<id>/signed (no body, idempotent).
// Pure helpers, covered by invoiceSigned.check.ts.
import type {InvoiceData} from "./interfaces";

/** Path for the mark call: the stable id when present; the invoice number is
 *  a fallback for an older cached object (it can 409 on duplicate numbers). */
export const signedMarkPath = (inv: Pick<InvoiceData, "id" | "invoiceNumber">): string | null => {
    const key = (typeof inv.id === "string" && inv.id.trim()) || (typeof inv.invoiceNumber === "string" && inv.invoiceNumber.trim()) || "";
    return key ? `freelance/invoices/${encodeURIComponent(key)}/signed` : null;
};

/** Soft warning when the PDF was signed but the seal couldn't be recorded. */
export const signedMarkErrorCopy = (code: unknown): string => {
    if (code === "INVOICE_NOT_FOUND") return "PDF signed, but this invoice wasn't found on the server, so it isn't marked signed.";
    if (code === "AMBIGUOUS_INVOICE") return "PDF signed, but more than one invoice has this number, so it isn't marked signed. Reload and try again.";
    return "PDF signed, but it couldn't be marked signed. Try the download again later.";
};

/** Seal shown on the invoice: only when the server says signed. */
export const signedSeal = (inv: Pick<InvoiceData, "signed" | "signedAt">): {label: string; title: string} | null => {
    if (inv.signed !== true) return null;
    const at = typeof inv.signedAt === "string" ? new Date(inv.signedAt) : null;
    const when = at && !Number.isNaN(at.getTime())
        ? at.toLocaleDateString("en-IN", {day: "numeric", month: "short", year: "numeric"})
        : null;
    return {label: "Signed", title: when ? `Signed PDF made on ${when}` : "Signed PDF made"};
};

/** Same invoice? By id when both sides have one (numbers can repeat). */
export const sameInvoice = (
    a: Pick<InvoiceData, "id" | "invoiceNumber">,
    b: Pick<InvoiceData, "id" | "invoiceNumber">,
): boolean => (a.id && b.id ? a.id === b.id : a.invoiceNumber === b.invoiceNumber);
