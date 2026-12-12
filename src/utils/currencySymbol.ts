import {isMoneyMasked, MONEY_DIGITS_MASK} from "../components/WealthDigest/formatters.ts";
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

// ── Shared money formatter (ak-ds0q review M2 / minor 1) ───────────────────
// Lakh/crore grouping for INR only; thousands for every other currency
// ("$1,00,000.00" misreads a USD amount). JPY has no minor unit → 0 decimals.

/** Minor-unit digits for a currency (JPY 0, everything else 2). */
export function currencyDecimals(code: string | null | undefined): number {
    return norm(code) === "JPY" ? 0 : 2;
}

function groupedDigits(amount: number, code: string): string {
    const d = currencyDecimals(code);
    return Math.abs(amount).toLocaleString(code === "INR" ? "en-IN" : "en-US", {
        minimumFractionDigits: d,
        maximumFractionDigits: d,
    });
}

/** "$100,000.00" / "₹1,00,000.00" / "¥12,000" / "SGD 5.00"; "—" when not a number. */
export function formatMoney(amount: number | null | undefined, code: string | null | undefined): string {
    if (typeof amount !== "number" || !Number.isFinite(amount)) return "—";
    const c = norm(code);
    return `${amount < 0 ? "−" : ""}${currencySymbol(c)}${groupedDigits(amount, c)}`;
}

/**
 * ak-glom: formatMoney for ON-SCREEN views that honour the app-wide Hide
 * amounts switch ("$••••", no sign). formatMoney itself stays raw: the invoice
 * form, PDF preview and payloads must show the real figure.
 */
export function displayMoney(amount: number | null | undefined, code: string | null | undefined): string {
    if (typeof amount !== "number" || !Number.isFinite(amount)) return "—";
    return isMoneyMasked() ? `${currencySymbol(norm(code))}${MONEY_DIGITS_MASK}` : formatMoney(amount, code);
}

/** Same, ASCII-safe for jsPDF Helvetica ("Rs. 1,00,000.00", "EUR 5.00", "-$3.00"). */
export function formatPdfMoney(amount: number | null | undefined, code: string | null | undefined): string {
    if (typeof amount !== "number" || !Number.isFinite(amount)) return "-";
    const c = norm(code);
    return `${amount < 0 ? "-" : ""}${pdfCurrencySymbol(c)}${groupedDigits(amount, c)}`;
}
