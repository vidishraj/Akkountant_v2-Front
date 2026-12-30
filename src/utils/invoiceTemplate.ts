// ak-texp (audit ak-38wg P0): a template is the reusable skeleton of an
// invoice. It must never carry the invoice's payment, status, due date or any
// server-owned settlement / identity field. "Save as template" stripped these
// but "Update template" sent the whole form, and loading a template spread
// whatever was stored into the new draft, so a draft could carry a payment
// the user never saw (the Payment section is hidden on drafts) and
// invoiceWirePayload sends any payment with amountReceived > 0.
import type {InvoiceData} from "./interfaces";

/** Keys that belong to one invoice, never to a template. */
export const TEMPLATE_INSTANCE_KEYS = [
    "payment",
    "payments",
    "status",
    "dueDate",
    "invoiceNumber",
    "issueDate",
    "totalPaidINR",
    "balanceDueINR",
    "paidInInvoiceCurrency",
    "balanceDue",
    "id",
    "signed",
    "signedAt",
    "createdAt",
    "updatedAt",
] as const;

const isInstanceKey = (k: string): boolean => (TEMPLATE_INSTANCE_KEYS as readonly string[]).includes(k);

/** The body to store as a template (save and update use the same strip). */
export function templateBody(invoice: InvoiceData): InvoiceData {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(invoice)) if (!isInstanceKey(k)) out[k] = v;
    // dueDate is required by the type; empty means "the next draft sets it".
    return {...(out as unknown as InvoiceData), dueDate: ""};
}

/** A blank payment: what a new draft carries. */
export const blankPayment = (): NonNullable<InvoiceData["payment"]> => ({
    paymentMethod: "",
    amountReceived: 0,
    breakdown: {},
    paymentDate: "",
    notes: "",
});

/**
 * A new draft from `base` (fresh number/date) plus a stored template. The
 * template is stripped again here, so a template saved before this fix that
 * still holds a payment cannot leak it into the draft.
 */
export function draftFromTemplate(
    base: InvoiceData,
    template: Partial<InvoiceData> | null | undefined,
): InvoiceData {
    const body: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(template ?? {})) if (!isInstanceKey(k)) body[k] = v;
    return {
        ...base,
        ...(body as Partial<InvoiceData>),
        invoiceNumber: base.invoiceNumber,
        issueDate: base.issueDate,
        dueDate: base.dueDate,
        status: "draft",
        payment: blankPayment(),
    };
}
