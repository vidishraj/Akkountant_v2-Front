// ak-0und: invoice-form helpers shared by InvoiceFormTab.
// - recalcInvoice: the DISPLAY-ONLY preview math (Arc A / ak-lvu FE-1),
//   moved here unchanged so it can be checked. The backend recomputes the
//   authoritative 2dp values on save; these never persist.
// - fillFromLastInvoice (F21, rule approved by the lead): copy line items
//   (description / qty / rate), currency, tax rate, notes and terms from the
//   customer's latest invoice; new number, issue date = today, due = today +
//   the previous issue→due gap, status draft. Payment, status and the PDF
//   are never copied. Amounts are recomputed with recalcInvoice.
import type {InvoiceData, InvoiceItem} from "./interfaces";

export function recalcInvoice(data: InvoiceData): InvoiceData {
    let subtotal = 0;
    const items = data.items.map((item) => {
        const amount = (item.quantity || 0) * (item.rate || 0);
        subtotal += amount;
        return {...item, amount};
    });
    const taxAmount = data.tax ? subtotal * ((data.tax.rate || 0) / 100) : 0;
    return {
        ...data,
        items,
        subtotal,
        tax: {rate: data.tax?.rate || 0, amount: taxAmount},
        total: subtotal + taxAmount,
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
