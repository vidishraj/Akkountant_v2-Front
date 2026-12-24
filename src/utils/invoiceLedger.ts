// ak-eke8 (BE ak-metr eead7df): invoice payments ledger + receivables ageing.
//
//   GET    freelance/invoices/<invoiceId>/payments              → LedgerSummary
//   DELETE freelance/invoices/<invoiceId>/payments/<paymentId>  {expectedOutstanding}
//          → 200 LedgerSummary | 409 STALE_BALANCE {summary} | 404 PAYMENT_NOT_FOUND / INVOICE_NOT_FOUND
//   GET    freelance/receivables/ageing?as_of=&currency=        → Ageing
//
// Money is consumed verbatim (JSON numbers, 2 dp) with its own currency.
// paid / outstanding / overpaidBy are in `balanceCurrency`: the invoice
// currency normally; INR with balanceApproximate=true when a payment is
// legacy or in another currency (shown "≈"). Readers return null on a
// malformed payload so the UI shows "—", never a guessed 0.

// ak-glom: on-screen ledger / ageing text honours the app-wide Hide amounts
// switch (displayMoney); numeric payloads (undoBody) are untouched.
import {displayMoney} from "./currencySymbol";
import {readPaymentTds, tdsLineText, type PaymentTds} from "./recordPayment";

export interface LedgerPayment {
    id: string;
    receivedDate: string | null;
    originalAmount: number | null;
    originalCurrency: string | null;
    inrAmount: number | null;
    fxRate: number | null;
    fxRateSource: string | null;
    /** Converted at a later day's rate → "≈". */
    approximate: boolean;
    method: string | null;
    notes: string | null;
    /** ak-ehv8 (BE ak-elax): shared bank reference; null = none. */
    bankReference: string | null;
    /** ak-kb2h (BE ak-q2f6): TDS withheld on this (gross) payment, or null. */
    tds: PaymentTds | null;
    /** inrAmount − TDS, from the server (never computed here). */
    bankCreditInr: number | null;
}

export interface LedgerSummary {
    invoiceId: string;
    invoiceNumber: string;
    status: string;
    total: number | null;
    currency: string;
    balanceCurrency: string;
    paid: number | null;
    outstanding: number | null;
    overpaidBy: number | null;
    balanceApproximate: boolean;
    /** BE metr 6a112ed: UNCLAMPED sum of recorded INR payments (undo guard). */
    paidInr: number | null;
    /** BE metr 6a112ed: number of payments (undo guard). */
    paymentCount: number | null;
    payments: LedgerPayment[];
}

const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const str = (v: unknown): string | null => (typeof v === "string" && v.length > 0 ? v : null);

function readPayment(raw: unknown): LedgerPayment | null {
    if (!raw || typeof raw !== "object") return null;
    const o = raw as Record<string, unknown>;
    const id = typeof o.id === "string" || typeof o.id === "number" ? String(o.id) : null;
    if (!id) return null;
    return {
        id,
        receivedDate: str(o.receivedDate),
        originalAmount: num(o.originalAmount),
        originalCurrency: str(o.originalCurrency),
        inrAmount: num(o.inrAmount),
        fxRate: num(o.fxRate),
        fxRateSource: str(o.fxRateSource),
        approximate: o.approximate === true,
        method: str(o.method),
        notes: str(o.notes),
        bankReference: str(o.bankReference),
        tds: readPaymentTds(o.tds),
        bankCreditInr: num(o.bankCreditInr),
    };
}

export function readLedgerSummary(raw: unknown): LedgerSummary | null {
    if (!raw || typeof raw !== "object") return null;
    const o = raw as Record<string, unknown>;
    const invoiceId = typeof o.invoiceId === "string" || typeof o.invoiceId === "number" ? String(o.invoiceId) : null;
    const currency = str(o.currency);
    const balanceCurrency = str(o.balanceCurrency);
    if (!invoiceId || !currency || !balanceCurrency || !Array.isArray(o.payments)) return null;
    return {
        invoiceId,
        invoiceNumber: str(o.invoiceNumber) ?? "",
        status: str(o.status) ?? "",
        total: num(o.total),
        currency,
        balanceCurrency,
        paid: num(o.paid),
        outstanding: num(o.outstanding),
        overpaidBy: num(o.overpaidBy),
        balanceApproximate: o.balanceApproximate === true,
        paidInr: num(o.paidInr),
        paymentCount: typeof o.paymentCount === "number" && Number.isInteger(o.paymentCount) && o.paymentCount >= 0 ? o.paymentCount : null,
        payments: o.payments.map(readPayment).filter((p): p is LedgerPayment => p !== null),
    };
}

/**
 * Balance money in balanceCurrency; "—" when unknown. `fxDependent` marks the
 * figures that depend on today's rate (outstanding / overpaid on an INR
 * basis); Paid is the sum of booked amounts and is never "≈" (review m4).
 */
export function balanceText(s: LedgerSummary, v: number | null, fxDependent = false): string {
    if (v === null) return "—";
    return `${fxDependent && s.balanceApproximate ? "≈ " : ""}${displayMoney(v, s.balanceCurrency)}`;
}

/** Overpayment this small on an INR (≈) basis may just be exchange-rate drift. */
export const FX_DRIFT_TOLERANCE = 0.02;

/** True when the overpayment is within FX tolerance of what was paid on an approximate basis. */
export function overpaidMayBeFxDrift(s: LedgerSummary): boolean {
    if (!s.balanceApproximate || !isOverpaid(s) || s.paid === null || s.paid <= 0) return false;
    return (s.overpaidBy as number) <= s.paid * FX_DRIFT_TOLERANCE;
}

/** True when the invoice received more than its total (overpaidBy > 0). */
export function isOverpaid(s: LedgerSummary): boolean {
    return (s.overpaidBy ?? 0) > 0;
}

/**
 * One payment line: "$500.00 · ₹41,250.00 @ 82.5000 (source)", with "≈" on
 * the INR part when converted at a later day's rate. A legacy row with no
 * original amount shows its INR amount alone.
 */
export function paymentAmountText(p: LedgerPayment): string {
    const inr = p.inrAmount !== null ? `${p.approximate ? "≈ " : ""}${displayMoney(p.inrAmount, "INR")}` : null;
    if (p.originalAmount === null || !p.originalCurrency) return inr ?? "—";
    const orig = displayMoney(p.originalAmount, p.originalCurrency);
    if (p.originalCurrency === "INR" || inr === null) return orig;
    const rate = p.fxRate !== null ? ` @ ${p.fxRate.toFixed(4)}` : "";
    const src = p.fxRateSource ? ` (${p.fxRateSource})` : "";
    return `${orig} · ${inr}${rate}${src}`;
}

/** ak-kb2h: "TDS ₹1,000.00 (10% · 194J) · ₹9,000.00 credited · Form 16A ABC123",
 *  or null for a payment with no TDS. The amount line above stays GROSS. */
export function paymentTdsText(p: LedgerPayment): string | null {
    const base = tdsLineText(p.tds, p.bankCreditInr);
    if (!base) return null;
    return p.tds?.certificateRef ? `${base} · Form 16A ${p.tds.certificateRef}` : base;
}

/**
 * The undo body (review M1, BE metr 6a112ed). `expectedPaid` (REQUIRED by the
 * BE) echoes the summary's `paidInr`: the UNCLAMPED INR sum of recorded
 * payments, known even without an FX rate. (Outstanding is max(total − paid,
 * 0), so on a paid or overpaid invoice it was always 0 and a concurrent extra
 * payment slipped through.) paymentCount and outstanding ride along as extra
 * guards when known. null when paidInr is unknown: the UI offers no Undo.
 */
export function undoBody(s: LedgerSummary): {expectedPaid: number; expectedPaymentCount?: number; expectedOutstanding?: number} | null {
    if (s.paidInr === null) return null;
    return {
        expectedPaid: s.paidInr,
        ...(s.paymentCount !== null ? {expectedPaymentCount: s.paymentCount} : {}),
        ...(s.outstanding !== null ? {expectedOutstanding: s.outstanding} : {}),
    };
}

/** User-facing text for an undo failure (ak-metr error codes). */
export function undoErrorMessage(code: string | null): string {
    switch (code) {
        case "STALE_BALANCE":
            return "The balance changed since this was shown, so nothing was undone. The payments list has been refreshed; check it and try again.";
        case "PAYMENT_NOT_FOUND":
            return "That payment no longer exists. The list has been refreshed.";
        case "INVOICE_NOT_FOUND":
            return "That invoice no longer exists.";
        case "AMBIGUOUS_INVOICE":
            return "More than one invoice has this number, so nothing was undone.";
        default:
            return "Couldn't undo the payment. Nothing was changed.";
    }
}

// ── Ageing ──────────────────────────────────────────────────────────────────

export const AGEING_BUCKETS = ["not_due", "1_30", "31_60", "61_90", "over_90"] as const;
export type AgeingBucket = (typeof AGEING_BUCKETS)[number];

export const AGEING_LABEL: Record<AgeingBucket, string> = {
    not_due: "Not due",
    "1_30": "1–30 days",
    "31_60": "31–60 days",
    "61_90": "61–90 days",
    over_90: "90+ days",
};

export interface AgeingBucketRow {
    bucket: AgeingBucket;
    count: number;
    outstandingByCurrency: Record<string, number>;
    /** ≈ INR; null when a rate is missing. */
    outstandingInr: number | null;
}

export interface AgeingCustomer {
    customer: string;
    count: number;
    outstandingInr: number | null;
    oldestDaysPastDue: number | null;
}

export interface Ageing {
    asOf: string | null;
    /** BE fx.approximate: INR figures were converted (any non-INR invoice). */
    approximate: boolean;
    buckets: AgeingBucketRow[];
    totalOutstandingInr: number | null;
    totalKnownInr: number | null;
    customers: AgeingCustomer[];
}

const isBucket = (v: unknown): v is AgeingBucket => typeof v === "string" && (AGEING_BUCKETS as readonly string[]).includes(v);

export function readAgeing(raw: unknown): Ageing | null {
    if (!raw || typeof raw !== "object") return null;
    const o = raw as Record<string, unknown>;
    if (!Array.isArray(o.buckets)) return null;
    const byKey = new Map<AgeingBucket, AgeingBucketRow>();
    for (const b of o.buckets) {
        if (!b || typeof b !== "object") continue;
        const r = b as Record<string, unknown>;
        if (!isBucket(r.bucket)) continue;
        const native: Record<string, number> = {};
        if (r.outstandingByCurrency && typeof r.outstandingByCurrency === "object") {
            for (const [k, v] of Object.entries(r.outstandingByCurrency as Record<string, unknown>)) {
                const n = num(v);
                if (n !== null) native[k] = n;
            }
        }
        byKey.set(r.bucket, {
            bucket: r.bucket,
            count: typeof r.count === "number" && Number.isInteger(r.count) && r.count >= 0 ? r.count : 0,
            outstandingByCurrency: native,
            outstandingInr: num(r.outstandingInr),
        });
    }
    // Always the five buckets, in order (an empty bucket is a real 0 count).
    const buckets = AGEING_BUCKETS.map((k) => byKey.get(k) ?? {bucket: k, count: 0, outstandingByCurrency: {}, outstandingInr: 0});
    const customers = Array.isArray(o.customers)
        ? o.customers
            .filter((c): c is Record<string, unknown> => !!c && typeof c === "object")
            .map((c) => ({
                customer: str(c.customer) ?? "—",
                count: typeof c.count === "number" ? c.count : 0,
                outstandingInr: num(c.outstandingInr),
                oldestDaysPastDue: num(c.oldestDaysPastDue),
            }))
        : [];
    const fx = o.fx && typeof o.fx === "object" ? (o.fx as Record<string, unknown>) : null;
    return {
        asOf: str(o.asOf),
        approximate: fx?.approximate === true,
        buckets,
        totalOutstandingInr: num(o.totalOutstandingInr),
        totalKnownInr: num(o.totalKnownInr),
        customers,
    };
}

/** "≈ " when the INR figures were converted (BE fx.approximate), else "" (review m1). */
export const ageingApprox = (a: Ageing): string => (a.approximate ? "≈ " : "");

/**
 * Total outstanding in INR: exact, or "≈" when converted; "≥ ≈ ₹X" when some
 * rates were missing (the known part); "—" when nothing is known, including a
 * known part of 0 (review m2: "≥ ₹0" says nothing).
 */
export function ageingTotalText(a: Ageing): string {
    if (a.totalOutstandingInr !== null) return `${ageingApprox(a)}${displayMoney(a.totalOutstandingInr, "INR")}`;
    if (a.totalKnownInr !== null && a.totalKnownInr > 0) return `≥ ${ageingApprox(a)}${displayMoney(a.totalKnownInr, "INR")}`;
    return "—";
}

/** Native amounts of a bucket, exact: "$1,200.00 + ₹50,000.00"; "—" when none. */
export function bucketNativeText(b: AgeingBucketRow): string {
    const parts = Object.entries(b.outstandingByCurrency)
        .filter(([, v]) => v !== 0)
        .sort(([a], [c]) => a.localeCompare(c))
        .map(([cur, v]) => displayMoney(v, cur));
    return parts.length ? parts.join(" + ") : "—";
}
