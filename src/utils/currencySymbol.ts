// ak-ds0q (audit ak-5pas): one place for invoice currency symbols.
//
// The BE supports USD, EUR, GBP, INR, CAD, AUD and JPY (models CurrencyEnum),
// but three local maps knew only five and fell back to "$", so a CAD or JPY
// invoice was shown in dollars, and the currency select/filter lacked both
// (editing a CAD invoice showed USD). An unknown code is shown as the code
// itself, never a guessed "$".

/** Invoice currencies the backend accepts (CurrencyEnum), in display order. */
export const INVOICE_CURRENCIES = ["USD", "INR", "GBP", "EUR", "AUD", "CAD", "JPY"] as const;

const SYMBOL: Record<string, string> = {
    USD: "$", INR: "₹", GBP: "£", EUR: "€", AUD: "A$", CAD: "C$", JPY: "¥",
};

// jsPDF's built-in Helvetica can't draw ₹ (or reliably €/£/¥), so the PDF
// keeps its ASCII-safe forms.
const PDF_SYMBOL: Record<string, string> = {
    USD: "$", INR: "Rs.", GBP: "GBP ", EUR: "EUR ", AUD: "A$", CAD: "C$", JPY: "JPY ",
};

const norm = (code: string | null | undefined): string => (code || "").trim().toUpperCase();
const own = (m: Record<string, string>, k: string) => (Object.prototype.hasOwnProperty.call(m, k) ? m[k] : undefined);

/** "$", "₹", "C$", "¥"…; an unknown code → "SGD "; no code → "" (never a guessed "$"). */
export function currencySymbol(code: string | null | undefined): string {
    const c = norm(code);
    if (!c) return "";
    return own(SYMBOL, c) ?? `${c} `;
}

/** ASCII-safe symbol for jsPDF Helvetica ("Rs.", "EUR ", "C$"…). */
export function pdfCurrencySymbol(code: string | null | undefined): string {
    const c = norm(code);
    if (!c) return "";
    return own(PDF_SYMBOL, c) ?? `${c} `;
}

/** Label for a currency <option>: "CAD (C$)". */
export function currencyOptionLabel(code: string): string {
    return `${code} (${currencySymbol(code).trim()})`;
}
