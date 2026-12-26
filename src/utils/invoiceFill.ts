// ak-0und: invoice-form helpers shared by InvoiceFormTab.
// - recalcInvoice: the DISPLAY-ONLY preview math (Arc A / ak-lvu FE-1).
//   The backend recomputes the authoritative 2dp values on save; these
//   never persist. They do print on the create-preview PDF, so (ak-38wg #9)
//   they follow the backend's rule exactly instead of raw floats.
// - fillFromLastInvoice (F21, rule approved by the lead): copy line items
//   (description / qty / rate), currency, tax rate, notes and terms from the
//   customer's latest invoice; new number, issue date = today, due = today +
//   the previous issue→due gap, status draft. Payment, status and the PDF
//   are never copied. Amounts are recomputed with recalcInvoice.
import type {InvoiceData, InvoiceItem} from "./interfaces";

/** A finite number as an exact decimal (digits × 10^-scale), read from its
 *  shortest repr, as the backend's money() does (Decimal(str(float))). */
function exactDecimal(n: number): {digits: bigint; scale: number} {
    const m = Number.isFinite(n) ? /^(-?)(\d+)(?:\.(\d+))?(?:e([+-]?\d+))?$/i.exec(String(n)) : null;
    if (!m) return {digits: 0n, scale: 0};
    const frac = m[3] ?? "";
    let scale = frac.length - Number(m[4] ?? 0);
    let digits = BigInt(m[2] + frac);
    if (scale < 0) {
        digits *= 10n ** BigInt(-scale);
        scale = 0;
    }
    return {digits: m[1] ? -digits : digits, scale};
}

/** digits × 10^-scale rupees → integer paise, ROUND_HALF_UP (ties away from zero), like the backend's q2(). */
function paiseHalfUp(digits: bigint, scale: number): bigint {
    if (scale <= 2) return digits * 10n ** BigInt(2 - scale);
    const unit = 10n ** BigInt(scale - 2);
    const abs = digits < 0n ? -digits : digits;
    const paise = (abs + unit / 2n) / unit;
    return digits < 0n ? -paise : paise;
}

const toPaise = (n: number): bigint => {
    const d = exactDecimal(n);
    return paiseHalfUp(d.digits, d.scale);
};
/** Paise → rupees via its decimal string, so the result is the double nearest the exact 2dp value. */
const rupees = (paise: bigint): number => {
    const abs = (paise < 0n ? -paise : paise).toString().padStart(3, "0");
    return Number(`${paise < 0n ? "-" : ""}${abs.slice(0, -2)}.${abs.slice(-2)}`);
};

/**
 * Same rule as the backend's recompute_invoice_totals (services/money_utils.py):
 * each line = q2(q2(qty) × q2(rate)) (ak-9l4x: qty and rate are stored at 2dp,
 * so the line is computed from the stored values; 1.005 × 100 bills 101.00);
 * subtotal = Σ rounded lines (so the printed lines
 * foot to the printed subtotal); tax = q2(subtotal × q2(rate) / 100);
 * total = subtotal + tax. Exact decimal arithmetic, no float drift.
 */
export function recalcInvoice(data: InvoiceData): InvoiceData {
    let subtotal = 0n;
    const items = data.items.map((item) => {
        // paise × paise → scale 4 rupees, rounded half-up back to paise.
        const line = paiseHalfUp(toPaise(item.quantity || 0) * toPaise(item.rate || 0), 4);
        subtotal += line;
        return {...item, amount: rupees(line)};
    });
    const rate = data.tax?.rate || 0;
    // subtotal (paise, scale 2) × rate (hundredths of a percent, scale 2) / 100 → scale 6 rupees.
    const tax = data.tax ? paiseHalfUp(subtotal * toPaise(rate), 6) : 0n;
    return {
        ...data,
        items,
        subtotal: rupees(subtotal),
        tax: {rate, amount: rupees(tax)},
        total: rupees(subtotal + tax),
    };
}

const DAY = 86_400_000;
const ymdUtc = (s: string | null | undefined): number | null => {
    const m = s ? /^(\d{4})-(\d{2})-(\d{2})/.exec(s) : null;
    return m ? Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : null;
};
const fmtUtc = (t: number): string => new Date(t).toISOString().slice(0, 10);

/** Whole days from issue to due on the source invoice; null if either is missing/invalid or due < issue. */
export function dueGapDays(issueDate: string | null | undefined, dueDate: string | null | undefined): number | null {
    const a = ymdUtc(issueDate);
    const b = ymdUtc(dueDate);
    if (a === null || b === null || b < a) return null;
    return Math.round((b - a) / DAY);
}

export function fillFromLastInvoice(
    current: InvoiceData,
    last: InvoiceData,
    opts: {today: string; newNumber: string},
): InvoiceData {
    const items: InvoiceItem[] = (last.items || []).map((it) => ({
        description: it.description || "",
        quantity: Number(it.quantity) || 0,
        rate: Number(it.rate) || 0,
        amount: 0,
    }));
    const gap = dueGapDays(last.issueDate, last.dueDate);
    const todayT = ymdUtc(opts.today);
    return recalcInvoice({
        ...current,
        invoiceNumber: opts.newNumber,
        issueDate: opts.today,
        dueDate: gap !== null && todayT !== null ? fmtUtc(todayT + gap * DAY) : "",
        currency: last.currency || current.currency,
        items: items.length > 0 ? items : current.items,
        tax: {rate: last.tax?.rate || 0, amount: 0},
        notes: last.notes || "",
        terms: last.terms || "",
        status: "draft",
        payment: {paymentMethod: "", amountReceived: 0, breakdown: {}, paymentDate: "", notes: ""},
    });
}

/** The latest invoice by issue date, skipping `excludeNumber` (the one being edited). */
export function latestInvoice<T extends {issueDate?: string; invoiceNumber?: string}>(
    invoices: T[],
    excludeNumber?: string,
): T | null {
    let best: T | null = null;
    for (const inv of invoices) {
        if (excludeNumber && inv.invoiceNumber === excludeNumber) continue;
        if (!inv.issueDate) continue;
        if (!best || (inv.issueDate > (best.issueDate || ""))) best = inv;
    }
    return best;
}
