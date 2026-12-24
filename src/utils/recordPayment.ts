// ak-0und F35 (contract: BE ak-dxh0, POST /freelance/invoices/<id>/payments).
// Pure request building + response mapping for the Record payment dialog.
// The server converts to INR and recomputes the invoice status; the FE
// never computes either.
import {readBankRefInput} from "./bankReference";

export interface PaymentDraft {
    amount: string;       // as typed
    currency: string;     // 3-letter
    receivedDate: string; // YYYY-MM-DD
    inrAmount: string;    // optional, as typed ("" = not given)
    method: string;
    note: string;
    /** ak-ehv8: optional shared bank reference ("" = none). */
    bankReference?: string;
}

export interface PaymentRequest {
    nonce: string;
    amount: number;
    currency: string;
    receivedDate: string;
    inrAmount?: number;
    method?: string;
    note?: string;
    bankReference?: string;
}

/** Validates the draft; returns the request or the first problem. */
export function buildPaymentRequest(d: PaymentDraft, nonce: string, today: string): {ok: true; body: PaymentRequest} | {ok: false; error: string} {
    if (!nonce || nonce.length < 8 || nonce.length > 100) return {ok: false, error: "Internal: bad request id"};
    const amount = Number(d.amount);
    if (!d.amount.trim() || !Number.isFinite(amount) || amount <= 0) return {ok: false, error: "Enter the amount received"};
    const currency = (d.currency || "").trim().toUpperCase();
    if (!/^[A-Z]{3}$/.test(currency)) return {ok: false, error: "Pick a currency"};
    if (!/^\d{4}-\d{2}-\d{2}$/.test(d.receivedDate)) return {ok: false, error: "Pick the date it was received"};
    if (d.receivedDate > today) return {ok: false, error: "The received date can't be in the future"};
    const body: PaymentRequest = {nonce, amount, currency, receivedDate: d.receivedDate};
    if (d.inrAmount.trim()) {
        const inr = Number(d.inrAmount);
        if (!Number.isFinite(inr) || inr <= 0) return {ok: false, error: "INR received must be a positive number"};
        if (currency !== "INR") body.inrAmount = inr;
    }
    if (d.method.trim()) body.method = d.method.trim().slice(0, 100);
    if (d.note.trim()) body.note = d.note.trim().slice(0, 2000);
    // ak-ehv8: omitted when blank (no reference); the BE rejects anything else that breaks its rule.
    const ref = readBankRefInput(d.bankReference ?? "");
    if (!ref.ok) return {ok: false, error: ref.error};
    if (ref.value !== null) body.bankReference = ref.value;
    return {ok: true, body};
}

export interface PaymentOutcome {
    tone: "success" | "error" | "info";
    message: string;
    /** Close the dialog and refresh the lists. */
    done: boolean;
    /** Mint a new nonce before the next attempt (409 NONCE_REUSED). */
    newNonce: boolean;
}

export function paymentOutcome(status: number | undefined, body: unknown, invoiceNo: string): PaymentOutcome {
    const b = (body && typeof body === "object" ? body : {}) as {
        duplicate?: unknown; error?: unknown; error_code?: unknown;
        payment?: {fxApproximate?: unknown}; invoice?: {status?: unknown};
    };
    if (status === 200 || status === 201) {
        const st = typeof b.invoice?.status === "string" ? b.invoice.status.replace(/_/g, " ") : null;
        const approx = b.payment?.fxApproximate === true
            ? " INR is approximate (today's rate); enter the INR received for an exact figure."
            : "";
        return {
            tone: "success",
            message: `${b.duplicate === true ? "Already recorded" : "Payment recorded"} for ${invoiceNo}${st ? ` · now ${st}` : ""}.${approx}`,
            done: true,
            newNonce: false,
        };
    }
    const code = typeof b.error_code === "string" ? b.error_code : "";
    const err = typeof b.error === "string" ? b.error : "";
    switch (code) {
        case "NONCE_REUSED":
            // ak-jd7i (review MAJOR): this request id already recorded a
            // payment (e.g. the first POST timed out, then the form was
            // edited). NEVER re-POST with a new nonce, which would record
            // it twice: close and refresh so the real state shows.
            return {tone: "info", message: `A payment from this attempt was already recorded for ${invoiceNo}. Showing the latest state.`, done: true, newNonce: false};
        case "FX_UNAVAILABLE":
            return {tone: "error", message: "Exchange-rate service is down. Enter the INR received, or try again shortly.", done: false, newNonce: false};
        case "NOT_FOUND":
            return {tone: "error", message: `${invoiceNo} wasn't found. It may have been deleted.`, done: true, newNonce: false};
        case "VALIDATION":
            return {tone: "error", message: err || "Some fields are invalid.", done: false, newNonce: false};
    }
    if (status === 404) return {tone: "error", message: "Recording payments isn't available on the server yet.", done: false, newNonce: false};
    return {tone: "error", message: "Couldn't record the payment. Please try again.", done: false, newNonce: false};
}

// ── Pre-fill (ak-jd7i, review MAJOR) ───────────────────────────────────────
// Accepting a pre-filled FULL total on a partially paid invoice overpays.
// Pre-fill only what is provably outstanding; otherwise leave it empty.

export interface PrefillSource {
    currency?: string | null;
    total?: number | null;
    /** INR still owed (BE balanceDueINR). */
    balanceDueINR?: number | null;
    /** INR already received (BE totalPaidINR). */
    totalPaidINR?: number | null;
    /** Legacy single payment amount, if any. */
    legacyAmountReceived?: number | null;
}

export function prefillAmount(src: PrefillSource): number | undefined {
    const cur = (src.currency || "INR").toUpperCase();
    const pos = (v: number | null | undefined): v is number => typeof v === "number" && Number.isFinite(v) && v > 0;
    // INR invoice with a BE balance: that IS the outstanding amount.
    if (cur === "INR" && typeof src.balanceDueINR === "number" && Number.isFinite(src.balanceDueINR)) {
        return src.balanceDueINR > 0 ? Math.round(src.balanceDueINR * 100) / 100 : undefined;
    }
    // Nothing received yet → the full total is outstanding.
    if (!pos(src.totalPaidINR) && !pos(src.legacyAmountReceived) && pos(src.total)) return src.total;
    // Partly paid in a foreign currency: the native remainder isn't known here.
    return undefined;
}
