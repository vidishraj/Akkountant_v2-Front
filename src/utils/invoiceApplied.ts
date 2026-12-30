// ak-zs9p (BE ak-b6v7): invoice status is settled in the INVOICE currency.
// Each payment carries what it settled in the invoice currency (appliedAmount,
// frozen when recorded); the invoice carries paidInInvoiceCurrency / balanceDue.
// All additive: absent on an older backend (fall back to the INR fields), null
// when a legacy cross-currency payment has no applied value (shown "—", never 0).
// Values are shown as the server sends them; nothing is converted here.
import {displayMoney} from "./currencySymbol";

/** What the reader got: a number, null (server says unknown) or undefined (field absent). */
export type Maybe = number | null | undefined;

const numOrNull = (v: unknown): Maybe =>
    v === undefined ? undefined : typeof v === "number" && Number.isFinite(v) ? v : null;

/**
 * True when the invoice still owes money, for the bulk "Paid" gate. The
 * invoice-currency balanceDue decides when it is a number; otherwise
 * (older backend, or unknown) the INR balance decides as before.
 */
export function stillOwes(inv: {balanceDue?: unknown; balanceDueINR?: unknown}): boolean {
    const due = numOrNull(inv.balanceDue);
    if (typeof due === "number") return due > 0;
    return typeof inv.balanceDueINR === "number" && inv.balanceDueINR > 0;
}

export interface AppliedInfo {
    /** null = the server has no invoice-currency value for this payment. */
    amount: number | null;
    fxRate: number | null;
    rateSource: string | null;
    approximate: boolean;
}

/** One payment's applied fields; undefined when the backend doesn't send them. */
export function readApplied(raw: unknown): AppliedInfo | undefined {
    if (!raw || typeof raw !== "object") return undefined;
    const o = raw as Record<string, unknown>;
    if (!("appliedAmount" in o)) return undefined;
    const rate = numOrNull(o.appliedFxRate);
    return {
        amount: numOrNull(o.appliedAmount) ?? null,
        fxRate: typeof rate === "number" ? rate : null,
        rateSource: typeof o.appliedRateSource === "string" && o.appliedRateSource ? o.appliedRateSource : null,
        approximate: o.appliedApproximate === true,
    };
}

/** payment id → applied fields, from GET invoice's payments[] (the ledger endpoint doesn't carry them). */
export function appliedById(payments: unknown): Record<string, AppliedInfo> {
    const out: Record<string, AppliedInfo> = {};
    if (!Array.isArray(payments)) return out;
    for (const p of payments) {
        const id = (p as {id?: unknown} | null)?.id;
        const a = readApplied(p);
        if ((typeof id === "string" || typeof id === "number") && a) out[String(id)] = a;
    }
    return out;
}

/**
 * The ledger's extra line for a payment in another currency:
 * "Settles $500.00" / "Settles ≈ $500.00 (today's rate)" / "Settles —".
 * null when the payment is in the invoice currency or the field is absent.
 */
export function appliedText(applied: AppliedInfo | undefined, paymentCurrency: string | null, invoiceCurrency: string): string | null {
    if (!applied || !paymentCurrency || paymentCurrency.toUpperCase() === invoiceCurrency.toUpperCase()) return null;
    if (applied.amount === null) return `Settles ${invoiceCurrency.toUpperCase()} —`;
    const money = displayMoney(applied.amount, invoiceCurrency);
    return applied.approximate ? `Settles ≈ ${money} (today's rate)` : `Settles ${money}`;
}

/**
 * The invoice-currency settlement line under an INR-basis (≈) ledger balance:
 * "In USD: paid $800.00 · due $200.00". null when the backend sends neither
 * field (older backend); a null figure shows "—".
 */
export function invoiceCurrencyBalanceText(inv: {currency?: unknown; paidInInvoiceCurrency?: unknown; balanceDue?: unknown}): string | null {
    const cur = typeof inv.currency === "string" ? inv.currency.toUpperCase() : "";
    const paid = numOrNull(inv.paidInInvoiceCurrency);
    const due = numOrNull(inv.balanceDue);
    if (!cur || (paid === undefined && due === undefined)) return null;
    const show = (v: Maybe) => (typeof v === "number" ? displayMoney(v, cur) : "—");
    return `In ${cur}: paid ${show(paid)} · due ${show(due)}`;
}
