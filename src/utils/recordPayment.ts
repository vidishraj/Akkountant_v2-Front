// ak-0und F35 (contract: BE ak-dxh0, POST /freelance/invoices/<id>/payments).
// Pure request building + response mapping for the Record payment dialog.
// The server converts to INR and recomputes the invoice status; the FE
// never computes either.
import {readBankRefInput, type SplitLine} from "./bankReference";
//
// ak-kb2h (BE ak-q2f6, amended): TDS on INR payments. With TDS, the FE sends
// what the bank credited (`bankCredit`) and the TDS actually deducted
// (`tdsAmount`); the server records the gross (their sum) as the settled amount.
// A rate only suggests the TDS; the FE never derives the stored TDS from it.
import {displayMoney} from "./currencySymbol";

export interface PaymentDraft {
    amount: string;       // as typed
    currency: string;     // 3-letter
    receivedDate: string; // YYYY-MM-DD
    inrAmount: string;    // optional, as typed ("" = not given)
    method: string;
    note: string;
    /** ak-ehv8: optional shared bank reference ("" = none). */
    bankReference?: string;
    /** ak-kb2h (q2f6 amend): TDS deducted by the payer (INR payments only).
     *  With TDS on, `amount` is what the bank credited and `tdsAmount` the
     *  TDS actually deducted (as on 26AS); the gross settled is their sum. */
    tdsOn?: boolean;
    tdsAmount?: string;    // INR, as typed
    tdsRate?: string;      // percent, optional; informational / prefill only
    tdsSection?: string;
    tdsCertificateRef?: string;
    /** ak-zs9p (BE ak-b6v7): what this payment settles in the INVOICE currency,
     *  as typed ("" = let the server convert). Only for a payment whose currency
     *  differs from the invoice's; ignored otherwise. */
    appliedAmount?: string;
}

export interface PaymentRequest {
    nonce: string;
    /** Gross. Absent when `bankCredit` is given (exactly one of them). */
    amount?: number;
    bankCredit?: number;
    /** INR TDS actually deducted (q2f6 amend); gross = bankCredit + tdsAmount on the server. */
    tdsAmount?: number;
    /** Informational only: the server never computes from it. */
    tdsRate?: number;
    tdsSection?: string;
    tdsCertificateRef?: string;
    currency: string;
    receivedDate: string;
    inrAmount?: number;
    method?: string;
    note?: string;
    bankReference?: string;
    /** ak-b6v7: the payment in the invoice currency (cross-currency only). */
    appliedAmount?: number;
}

/**
 * ak-zs9p: the "Settles in <invoice currency>" field applies only when the
 * payment's currency differs from the invoice's. An INR invoice takes the
 * INR credited instead (the BE applies the recorded INR), so it is hidden there.
 */
export function showsAppliedAmount(paymentCurrency: string, invoiceCurrency: string | null | undefined): boolean {
    const inv = (invoiceCurrency || "").trim().toUpperCase();
    const pay = (paymentCurrency || "").trim().toUpperCase();
    return /^[A-Z]{3}$/.test(inv) && inv !== "INR" && pay !== inv;
}

/** Validates the draft; returns the request or the first problem.
 *  `invoiceCurrency` (ak-zs9p) enables the optional appliedAmount. */
export function buildPaymentRequest(d: PaymentDraft, nonce: string, today: string, invoiceCurrency?: string | null): {ok: true; body: PaymentRequest} | {ok: false; error: string} {
    if (!nonce || nonce.length < 8 || nonce.length > 100) return {ok: false, error: "Internal: bad request id"};
    const amount = Number(d.amount);
    if (!d.amount.trim() || !Number.isFinite(amount) || amount <= 0) return {ok: false, error: "Enter the amount received"};
    const currency = (d.currency || "").trim().toUpperCase();
    if (!/^[A-Z]{3}$/.test(currency)) return {ok: false, error: "Pick a currency"};
    if (!/^\d{4}-\d{2}-\d{2}$/.test(d.receivedDate)) return {ok: false, error: "Pick the date it was received"};
    if (d.receivedDate > today) return {ok: false, error: "The received date can't be in the future"};
    const body: PaymentRequest = {nonce, amount, currency, receivedDate: d.receivedDate};
    // Review m1: TDS is INR-only; a stale tdsOn on a non-INR draft (fields
    // hidden) is ignored rather than blocking the save with a hidden error.
    if (d.tdsOn && currency === "INR") {
        const tds = readTdsFields(d, currency, amount);
        if (!tds.ok) return tds;
        if (tds.value) {
            // TDS mode: bankCredit + tdsAmount, never amount (BE 400s on both).
            delete body.amount;
            Object.assign(body, {bankCredit: amount}, tds.value);
        }
    }
    if (d.inrAmount.trim()) {
        const inr = Number(d.inrAmount);
        if (!Number.isFinite(inr) || inr <= 0) return {ok: false, error: "INR received must be a positive number"};
        if (currency !== "INR") body.inrAmount = inr;
    }
    // ak-zs9p: sent only for a cross-currency payment (the BE 400s it for the
    // invoice's own currency); a stale value after switching back is ignored.
    const appliedText = (d.appliedAmount ?? "").trim();
    if (appliedText && showsAppliedAmount(currency, invoiceCurrency)) {
        const applied = Number(appliedText);
        const inv = (invoiceCurrency as string).trim().toUpperCase();
        if (!Number.isFinite(applied) || applied <= 0) return {ok: false, error: `Amount settled in ${inv} must be a positive number`};
        if (Math.round(applied * 100) !== Math.round(applied * 1e6) / 1e4) return {ok: false, error: `Amount settled in ${inv} can have at most 2 decimals`};
        body.appliedAmount = applied;
    }
    if (d.method.trim()) body.method = d.method.trim().slice(0, 100);
    if (d.note.trim()) body.note = d.note.trim().slice(0, 2000);
    // ak-ehv8: omitted when blank (no reference); the BE rejects anything else that breaks its rule.
    const ref = readBankRefInput(d.bankReference ?? "");
    if (!ref.ok) return {ok: false, error: ref.error};
    if (ref.value !== null) body.bankReference = ref.value;
    return {ok: true, body};
}

// ── TDS fields (BE ak-q2f6 freelanceTds.parse_*) ──────────────────────────
export const TDS_SECTION_RE = /^[A-Za-z0-9()]{1,10}$/;

/** "10" / "7.5" → 10 / 7.5: 0 < r < 100, at most 2 decimals. */
export function parseTdsRate(text: string): {ok: true; value: number} | {ok: false; error: string} {
    const t = (text || "").trim();
    if (!/^\d{1,2}(\.\d{1,2})?$/.test(t)) return {ok: false, error: "TDS rate must be a percent like 10 or 7.5 (at most 2 decimals)"};
    const r = Number(t);
    if (!(r > 0 && r < 100)) return {ok: false, error: "TDS rate must be above 0 and below 100"};
    return {ok: true, value: r};
}

/** "1000" / "1000.5" → paise, at most 2 decimals; null when not money-shaped. */
function toPaise(text: string): number | null {
    const t = (text || "").trim();
    if (!/^\d{1,12}(\.\d{1,2})?$/.test(t)) return null;
    const [whole, frac = ""] = t.split(".");
    return Number(whole) * 100 + Number((frac + "00").slice(0, 2));
}

type TdsWire = Pick<PaymentRequest, "tdsAmount" | "tdsRate" | "tdsSection" | "tdsCertificateRef">;

/** null value = TDS of 0, i.e. a plain payment of the bank credit. */
function readTdsFields(d: PaymentDraft, currency: string, credit: number):
    {ok: true; value: TdsWire | null} | {ok: false; error: string} {
    if (currency !== "INR") return {ok: false, error: "TDS applies to INR payments only"};
    if (toPaise(String(credit)) === null) return {ok: false, error: "The bank credit can have at most 2 decimals"};
    const tdsPaise = toPaise(d.tdsAmount ?? "");
    if (tdsPaise === null) return {ok: false, error: "Enter the TDS deducted in rupees (at most 2 decimals), or 0"};
    const section = (d.tdsSection ?? "").trim();
    const cert = (d.tdsCertificateRef ?? "").trim();
    if (tdsPaise === 0) {
        if (section || cert) return {ok: false, error: "A TDS section or Form 16A reference needs a TDS amount above 0"};
        return {ok: true, value: null};
    }
    const value: TdsWire = {tdsAmount: tdsPaise / 100};
    if ((d.tdsRate ?? "").trim()) {
        const rate = parseTdsRate(d.tdsRate ?? "");
        if (!rate.ok) return rate;
        value.tdsRate = rate.value;
    }
    if (section) {
        if (!TDS_SECTION_RE.test(section)) return {ok: false, error: "TDS section must be up to 10 letters or digits (e.g. 194J)"};
        value.tdsSection = section.toUpperCase();
    }
    if (cert) {
        if (cert.length > 50) return {ok: false, error: "Form 16A reference is at most 50 characters"};
        value.tdsCertificateRef = cert;
    }
    return {ok: true, value};
}

/**
 * ak-kb2h (q2f6 per-client TDS base): the query for GET
 * freelance/invoices/<id>/tds-suggestion, or null when the inputs can't give
 * one. The SERVER computes the suggestion on the customer's base (before GST
 * by default), so the FE never re-derives the invoice tax. A blank rate is
 * omitted (the server then uses the customer's default rate).
 */
export function tdsSuggestionQuery(creditText: string, rateText: string): {bankCredit: string; tdsRate?: string} | null {
    const credit = toPaise(creditText);
    if (credit === null || credit <= 0) return null;
    const q: {bankCredit: string; tdsRate?: string} = {bankCredit: (credit / 100).toFixed(2)};
    if ((rateText || "").trim()) {
        const r = parseTdsRate(rateText);
        if (!r.ok) return null;
        q.tdsRate = String(r.value);
    }
    return q;
}

export type TdsBase = "taxable" | "gross";

export interface TdsSuggestion {
    suggestedTds: number | null;
    tdsRate: number | null;
    tdsRateSource: "given" | "customer_default" | null;
    tdsBase: TdsBase | null;
}

export function readTdsSuggestion(raw: unknown): TdsSuggestion | null {
    if (!raw || typeof raw !== "object") return null;
    const o = raw as Record<string, unknown>;
    const src = o.tdsRateSource === "given" || o.tdsRateSource === "customer_default" ? o.tdsRateSource : null;
    const base = o.tdsBase === "taxable" || o.tdsBase === "gross" ? o.tdsBase : null;
    return {suggestedTds: numOrNull(o.suggestedTds), tdsRate: numOrNull(o.tdsRate), tdsRateSource: src, tdsBase: base};
}

/** The editable field's prefill ("10000.00"), or null for no suggestion. */
export function suggestionFieldText(s: TdsSuggestion | null): string | null {
    return s && s.suggestedTds !== null && s.suggestedTds >= 0 ? s.suggestedTds.toFixed(2) : null;
}

/** Hint under the TDS field, e.g. "Suggested ₹10,000.00 at 10% of the amount before GST (client default rate)." */
export function tdsSuggestionText(s: TdsSuggestion | null): string | null {
    if (!s || s.suggestedTds === null || s.tdsRate === null) return null;
    const base = s.tdsBase === "gross" ? "the amount incl. GST" : "the amount before GST";
    const src = s.tdsRateSource === "customer_default" ? " (client default rate)" : "";
    return `Suggested ${displayMoney(s.suggestedTds, "INR")} at ${s.tdsRate}% of ${base}${src}.`;
}

/** Preview of the gross this payment settles (credit + TDS, exact in paise), or null. */
export function tdsGrossPreview(creditText: string, tdsText: string): number | null {
    const c = toPaise(creditText);
    const t = toPaise(tdsText);
    if (c === null || t === null || c <= 0) return null;
    return (c + t) / 100;
}

/** ak-kb2h: the server's TDS on a payment (read shape), or null. */
export interface PaymentTds {
    rate: number | null;
    amountInr: number | null;
    section: string | null;
    certificateRef: string | null;
}

const numOrNull = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const strOrNull = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v : null);

export function readPaymentTds(raw: unknown): PaymentTds | null {
    if (!raw || typeof raw !== "object") return null;
    const o = raw as Record<string, unknown>;
    return {rate: numOrNull(o.rate), amountInr: numOrNull(o.amountInr), section: strOrNull(o.section), certificateRef: strOrNull(o.certificateRef)};
}

/** "TDS ₹1,000.00 (10% · 194J) · ₹9,000.00 credited", from the server's figures only. */
export function tdsLineText(tds: PaymentTds | null, bankCreditInr: number | null): string | null {
    if (!tds) return null;
    const amt = tds.amountInr !== null ? displayMoney(tds.amountInr, "INR") : "—";
    const bits = [tds.rate !== null ? `${tds.rate}%` : null, tds.section].filter(Boolean).join(" · ");
    const credited = bankCreditInr !== null ? ` · ${displayMoney(bankCreditInr, "INR")} credited` : "";
    return `TDS ${amt}${bits ? ` (${bits})` : ""}${credited}`;
}

export interface PaymentOutcome {
    tone: "success" | "error" | "info";
    message: string;
    /** Close the dialog and refresh the lists. */
    done: boolean;
    /** Mint a new nonce before the next attempt (409 NONCE_REUSED). */
    newNonce: boolean;
}

/** ak-zs9p: the payment / invoice currencies, for the cross-currency messages. */
export interface PaymentCurrencies {
    paymentCurrency: string;
    invoiceCurrency?: string | null;
}

export function paymentOutcome(status: number | undefined, body: unknown, invoiceNo: string, cur?: PaymentCurrencies): PaymentOutcome {
    const b = (body && typeof body === "object" ? body : {}) as {
        duplicate?: unknown; error?: unknown; error_code?: unknown;
        payment?: {fxApproximate?: unknown; tds?: unknown; bankCreditInr?: unknown; appliedApproximate?: unknown; currency?: unknown};
        invoice?: {status?: unknown; currency?: unknown};
    };
    const invCur = typeof b.invoice?.currency === "string" ? b.invoice.currency : (cur?.invoiceCurrency || "").toUpperCase();
    if (status === 200 || status === 201) {
        const st = typeof b.invoice?.status === "string" ? b.invoice.status.replace(/_/g, " ") : null;
        const approx = b.payment?.fxApproximate === true
            ? " INR is approximate (today's rate); enter the INR received for an exact figure."
            : "";
        // ak-zs9p (BE ak-b6v7): the amount settled in the invoice currency
        // was converted at today's rate for an earlier received date.
        const appliedApprox = b.payment?.appliedApproximate === true && invCur
            ? ` The amount settled in ${invCur} is approximate (today's rate); undo and record it with the amount settled for an exact figure.`
            : "";
        // ak-kb2h: the TDS line comes from the server's figures, never computed here.
        const tdsLine = tdsLineText(readPaymentTds(b.payment?.tds), numOrNull(b.payment?.bankCreditInr));
        return {
            tone: "success",
            message: `${b.duplicate === true ? "Already recorded" : "Payment recorded"} for ${invoiceNo}${st ? ` · now ${st}` : ""}.${tdsLine ? ` ${tdsLine}.` : ""}${approx}${appliedApprox}`,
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
            // ak-zs9p (BE ak-b6v7): neither figure needs a rate when typed. A
            // foreign payment needs its INR; a cross-currency one also needs
            // what it settles in the invoice currency.
            return {
                tone: "error",
                message: fxUnavailableText(cur),
                done: false,
                newNonce: false,
            };
        case "NOT_FOUND":
            return {tone: "error", message: `${invoiceNo} wasn't found. It may have been deleted.`, done: true, newNonce: false};
        case "TDS_UNAVAILABLE":
            return {tone: "error", message: err || "TDS can't be recorded on the server yet. Record the payment without TDS, or try later.", done: false, newNonce: false};
        case "VALIDATION":
            return {tone: "error", message: err || "Some fields are invalid.", done: false, newNonce: false};
    }
    if (status === 404) return {tone: "error", message: "Recording payments isn't available on the server yet.", done: false, newNonce: false};
    return {tone: "error", message: "Couldn't record the payment. Please try again.", done: false, newNonce: false};
}

/** ak-zs9p: what to type so a payment saves while the exchange-rate service is down. */
export function fxUnavailableText(cur?: PaymentCurrencies): string {
    const pay = (cur?.paymentCurrency || "").toUpperCase();
    const inv = (cur?.invoiceCurrency || "").toUpperCase();
    if (!cur || !showsAppliedAmount(pay, inv)) return "Exchange-rate service is down. Enter the INR received, or try again shortly.";
    const what = pay === "INR" ? `the amount this settles in ${inv}` : `the INR received and the amount this settles in ${inv}`;
    return `Exchange-rate service is down. Enter ${what}, or try again shortly.`;
}

// ── Pre-fill (ak-jd7i, review MAJOR) ───────────────────────────────────────
// Accepting a pre-filled FULL total on a partially paid invoice overpays.
// Pre-fill only what is provably outstanding; otherwise leave it empty.

export interface PrefillSource {
    currency?: string | null;
    total?: number | null;
    /** ak-zs9p (BE ak-b6v7): still owed in the INVOICE currency. A number is
     *  authoritative; null = unknown (a legacy cross-currency payment);
     *  undefined = an older backend that doesn't send it. */
    balanceDue?: number | null;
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
    // ak-zs9p: the server's balance in the invoice currency IS the outstanding amount.
    if (typeof src.balanceDue === "number" && Number.isFinite(src.balanceDue)) {
        return src.balanceDue > 0 ? Math.round(src.balanceDue * 100) / 100 : undefined;
    }
    // INR invoice with a BE balance: that IS the outstanding amount.
    if (cur === "INR" && typeof src.balanceDueINR === "number" && Number.isFinite(src.balanceDueINR)) {
        return src.balanceDueINR > 0 ? Math.round(src.balanceDueINR * 100) / 100 : undefined;
    }
    // Nothing received yet → the full total is outstanding.
    if (!pos(src.totalPaidINR) && !pos(src.legacyAmountReceived) && pos(src.total)) return src.total;
    // Partly paid in a foreign currency: the native remainder isn't known here.
    return undefined;
}

/**
 * ak-kb2h (q2f6, absorbs ak-xnqc): one split line's POST body. A line with a
 * TDS (the user-confirmed figure, pre-filled from the line's suggestedTds) is
 * recorded as {bankCredit: suggested, tdsAmount, tdsRate}; any other line,
 * or a non-INR split, stays a plain {amount}. Same validation as the dialog
 * (buildPaymentRequest / readTdsFields), so the two paths can't drift.
 */
export function splitLineRequest(
    line: Pick<SplitLine, "suggested">,
    ctx: {currency: string; receivedDate: string; method: string; note: string; bankReference: string; tdsRate: number | null},
    tdsText: string,
    nonce: string,
    today: string,
): {ok: true; body: PaymentRequest} | {ok: false; error: string} {
    const tdsOn = ctx.currency.toUpperCase() === "INR" && ctx.tdsRate !== null && tdsText.trim() !== "";
    return buildPaymentRequest({
        amount: (Math.round(line.suggested * 100) / 100).toFixed(2),
        currency: ctx.currency,
        receivedDate: ctx.receivedDate,
        inrAmount: "",
        method: ctx.method,
        note: ctx.note,
        bankReference: ctx.bankReference,
        tdsOn,
        tdsAmount: tdsText,
        tdsRate: tdsOn && ctx.tdsRate !== null ? String(ctx.tdsRate) : "",
    }, nonce, today);
}

/** Sum of typed INR amounts ("1000.50", …) exact in paise; blanks count 0; null if any is malformed. */
export function sumMoneyTexts(texts: readonly string[]): number | null {
    let paise = 0;
    for (const t of texts) {
        if (!t.trim()) continue;
        const p = toPaise(t);
        if (p === null) return null;
        paise += p;
    }
    return paise / 100;
}
