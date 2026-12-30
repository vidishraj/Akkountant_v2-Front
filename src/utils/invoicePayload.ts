// Invoice create/update wire payload (moved from services/freelanceService.ts
// so it can be checked without axios).
import type {InvoiceData} from "./interfaces";
import {wireCustomFields} from "./sellerProfile.ts";

/**
 * ak-ds0q (audit ak-5pas P0-1): a payment with no positive amount is not a
 * payment. The invoice form always carries `payment: {amountReceived: 0, …}`
 * (blank form, invoiceFill), and the backend stored any payment object as a
 * 0-amount InvoicePayment and moved a draft to sent. Only send a payment that
 * carries a positive amount; payments are otherwise recorded via
 * "Record payment" (POST …/payments).
 */
export function isEmptyPayment(payment: InvoiceData["payment"] | null | undefined): boolean {
    if (!payment) return true;
    // Judge only what goes on the wire: invoiceWirePayload strips the
    // server-owned originalAmount/originalCurrency, so `amountReceived` is the
    // amount the BE sees (review minor: be consistent with the payload).
    const v = payment.amountReceived as unknown;
    const n = v === null || v === undefined || v === "" ? NaN : Number(v);
    return !(Number.isFinite(n) && n > 0);
}

/**
 * Strips client-side money math + server-computed settlement/FX fields from
 * an invoice payload before sending it to the backend (ak-lvu Arc A). FE
 * computed `subtotal`, `tax.amount`, `total`, `totalPaidINR`, `balanceDueINR`
 * for preview only; the backend is the source of truth for those values and
 * recomputes them at 2-decimal precision. Similarly, `payment.inrAmount`,
 * `payment.fxRate`, `payment.fxRateSource`, `payment.convertedAt` are
 * server-authored — the FE never sends them back.
 *
 * Kept as a local helper here rather than in the interfaces module because
 * it's a wire-layer concern, not a type concern.
 */
export function invoiceWirePayload(invoiceData: InvoiceData): InvoiceData {
    const {
        // Money fields the server will recompute:
        subtotal: _s,
        total: _t,
        totalPaidINR: _tp,
        balanceDueINR: _bd,
        // ak-zs9p (BE ak-b6v7): read-only; the PUT ignores them anyway.
        paidInInvoiceCurrency: _pic,
        balanceDue: _bdc,
        // ak-8bt3: server-owned identity + signed seal; only POST .../signed
        // and the server's edit rule change them, never a PUT body.
        id: _id,
        signed: _sg,
        signedAt: _sa,
        // Keep tax.rate; drop the client-computed tax.amount so the server
        // recomputes off the rate + line items:
        tax,
        // Server-owned FX audit fields on payment (if present):
        payment,
        ...rest
    } = invoiceData;
    void _s; void _t; void _tp; void _bd; void _pic; void _bdc; void _id; void _sg; void _sa;
    return {
        ...rest,
        // ak-mv9b: the `reserved` flag is FE-only (the server re-derives it).
        ...(rest.customFields ? { customFields: wireCustomFields(rest.customFields) } : {}),
        ...(tax ? { tax: { rate: tax.rate, amount: 0 } } : {}),
        // ak-ds0q: the blank form carries payment {amountReceived: 0}; the BE
        // treated any payment object as real (0-amount row + draft→sent).
        ...(payment && !isEmptyPayment(payment)
            ? {
                  payment: (() => {
                      const {
                          originalAmount: _oa,
                          originalCurrency: _oc,
                          inrAmount: _in,
                          fxRate: _fr,
                          fxRateSource: _fs,
                          convertedAt: _ca,
                          inrCredited: _ic,
                          ...paymentRest
                      } = payment;
                      void _oa; void _oc; void _in; void _fr; void _fs; void _ca; void _ic;
                      // ak-kb2h (BE ak-dbm3): only with a typed INR credited does
                      // the payment carry originalAmount + originalCurrency (the
                      // BE needs them; an amount-only payload may be an echo).
                      const credited = inrCreditedWire(payment, rest.currency);
                      return credited ? {...paymentRest, ...credited} : paymentRest;
                  })(),
              }
            : {}),
    } as InvoiceData;
}

// ── ak-kb2h (BE ak-dbm3): "INR credited" on the invoice form ─────────────

const finitePos = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && v > 0;

/**
 * The payment's amount in the invoice's own currency for the inrCredited
 * write. The form's `amountReceived` reads back as the stored INR (alias);
 * while it still equals that INR, the payment's own originalAmount is the
 * amount. Once the user typed a new amount, that typed amount is it (the BE
 * reads an amount-only `amountReceived` in the invoice currency).
 */
export function formPaymentOriginal(
    payment: InvoiceData["payment"] | null | undefined,
    currency: string,
): number | null {
    if (!payment) return null;
    const typed = Number(payment.amountReceived);
    const sameCur = (payment.originalCurrency || "").toUpperCase() === currency.toUpperCase();
    if (finitePos(payment.originalAmount) && sameCur && finitePos(payment.inrAmount)
        && Number.isFinite(typed) && Math.abs(typed - payment.inrAmount) < 0.005) {
        return payment.originalAmount;
    }
    return Number.isFinite(typed) && typed > 0 ? typed : null;
}

/** {inrCredited, originalAmount, originalCurrency} for a foreign-currency
 *  payment with a typed INR credited; null otherwise (nothing extra sent). */
export function inrCreditedWire(
    payment: InvoiceData["payment"] | null | undefined,
    currency: string | null | undefined,
): {inrCredited: number; originalAmount: number; originalCurrency: string} | null {
    const cur = (currency || "INR").toUpperCase();
    if (!payment || cur === "INR" || !finitePos(payment.inrCredited)) return null;
    const original = formPaymentOriginal(payment, cur);
    if (original === null) return null;
    return {inrCredited: Math.round(payment.inrCredited * 100) / 100, originalAmount: original, originalCurrency: cur};
}

/** ak-kb2h: the invoice save error for the form (BE error_code → text). */
export function invoiceSaveErrorText(code: unknown, serverText: unknown, isEdit: boolean): string {
    if (code === "PAYMENTS_EDIT_CONFLICT") {
        return 'This invoice has several payments, so its payment details can\'t be edited here. Record each payment with "Record payment" instead.';
    }
    if (code === "PAYMENT_HAS_TDS") {
        return "This payment has TDS, so its amount can't be changed here. Undo it in Payments and record it again.";
    }
    if (code === "CURRENCY_LOCKED") {
        // ak-zs9p (BE ak-b6v7): payments are valued in the invoice currency.
        return "This invoice has recorded payments, so its currency can't be changed. Keep the currency, or undo the payments first.";
    }
    if (code === "VALIDATION" && typeof serverText === "string" && serverText.trim()) return serverText;
    return `Failed to ${isEdit ? "update" : "create"} invoice`;
}
