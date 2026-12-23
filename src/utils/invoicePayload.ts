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
    void _s; void _t; void _tp; void _bd; void _id; void _sg; void _sa;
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
                          ...paymentRest
                      } = payment;
                      void _oa; void _oc; void _in; void _fr; void _fs; void _ca;
                      return paymentRest;
                  })(),
              }
            : {}),
    } as InvoiceData;
}
