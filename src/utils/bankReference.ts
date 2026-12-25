// ak-ehv8 (contract: BE ak-elax). A shared bank reference groups the payments
// that came from ONE bank credit, across invoices; a read-only oldest-due-first
// split suggestion helps record that credit against several invoices.
//
//   POST /freelance/invoices/<id>/payments                  + optional bankReference
//   PUT  /freelance/invoices/<id>/payments/<pid>/bank-reference {bankReference|null}
//   GET  /freelance/payments/by-reference?ref=
//   GET  /freelance/payments/split-suggestion?customerId=&amount=&currency=
//
// Money is consumed verbatim (2 dp JSON numbers); the FE never re-allocates.
// The BE works in integer paise (Σ suggested == allocatedTotal; allocated +
// unallocated == amount). There is no sum check: a split may record less
// than the credit (the user unticks a line).

// ── Reference text ─────────────────────────────────────────────────────────

const REF_CHARS = /^[A-Za-z0-9 \-_/.:#]+$/;
export const BANK_REF_MAX = 100;

/**
 * The BE rule: trimmed, 1-100 characters of letters, digits, space and
 * - _ / . : #. Blank → null (no reference). Returns the trimmed value.
 */
export function readBankRefInput(raw: string): {ok: true; value: string | null} | {ok: false; error: string} {
    const v = raw.trim();
    if (!v) return {ok: true, value: null};
    if (v.length > BANK_REF_MAX) return {ok: false, error: `Bank reference can be at most ${BANK_REF_MAX} characters`};
    if (!REF_CHARS.test(v)) return {ok: false, error: "Bank reference can use letters, digits, spaces and - _ / . : # only"};
    return {ok: true, value: v};
}

/** Same folding as the BE match (case-insensitive, spaces collapsed): the storage key. */
export const bankRefKey = (ref: string): string => ref.trim().replace(/\s+/g, " ").toLowerCase();

// ── GET by-reference ───────────────────────────────────────────────────────

export interface RefPayment {
    paymentId: string;
    invoiceId: string;
    invoiceNumber: string;
    customer: string | null;
    receivedDate: string | null;
    originalAmount: number | null;
    originalCurrency: string | null;
    inrAmount: number | null;
    method: string | null;
}

export interface RefGroup {
    bankReference: string;
    paymentCount: number;
    invoiceCount: number;
    /** Sum of each payment's stored INR (never re-converted). null = not reported. */
    totalInr: number | null;
    byCurrency: {currency: string; amount: number}[];
    payments: RefPayment[];
}

const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const str = (v: unknown): string | null => (typeof v === "string" && v.length > 0 ? v : null);
const id = (v: unknown): string | null => (typeof v === "string" && v ? v : typeof v === "number" ? String(v) : null);
const count = (v: unknown): number => (typeof v === "number" && Number.isInteger(v) && v >= 0 ? v : 0);
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === "object" ? (v as Record<string, unknown>) : {});

export function readRefGroup(raw: unknown): RefGroup | null {
    const o = obj(raw);
    const ref = str(o.bankReference);
    if (!ref || !Array.isArray(o.payments)) return null;
    const payments: RefPayment[] = [];
    for (const p of o.payments) {
        const x = obj(p);
        const paymentId = id(x.paymentId);
        const invoiceId = id(x.invoiceId);
        if (!paymentId || !invoiceId) continue;
        payments.push({
            paymentId,
            invoiceId,
            invoiceNumber: str(x.invoiceNumber) ?? invoiceId,
            customer: str(x.customer),
            receivedDate: str(x.receivedDate),
            originalAmount: num(x.originalAmount),
            originalCurrency: str(x.originalCurrency),
            inrAmount: num(x.inrAmount),
            method: str(x.method),
        });
    }
    const byCurrency = Array.isArray(o.byCurrency)
        ? o.byCurrency
            .map((c) => obj(c))
            .map((c) => ({currency: str(c.currency) ?? "", amount: num(c.amount)}))
            .filter((c): c is {currency: string; amount: number} => !!c.currency && c.amount !== null)
        : [];
    return {
        bankReference: ref,
        paymentCount: count(o.paymentCount),
        invoiceCount: count(o.invoiceCount),
        totalInr: num(o.totalInr),
        byCurrency,
        payments,
    };
}

// ── GET split-suggestion ───────────────────────────────────────────────────

export interface SplitLine {
    invoiceId: string;
    invoiceNumber: string;
    issueDate: string | null;
    dueDate: string | null;
    status: string;
    outstanding: number;
    /** The BANK CREDIT share for this invoice. */
    suggested: number;
    /** ak-kb2h (q2f6): TDS pre-fill at the plan's rate on the customer's base (0 without a rate). */
    suggestedTds: number;
}

export interface SplitSuggestion {
    customerId: string;
    amount: number;
    currency: string;
    allocations: SplitLine[];
    allocatedTotal: number;
    unallocated: number;
    skipped: {invoiceId: string; invoiceNumber: string; reason: string}[];
    /** ak-kb2h: the rate the TDS pre-fills use; null = a plain split. */
    tdsRate: number | null;
    tdsBase: "taxable" | "gross" | null;
}

/** null on a malformed payload (the dialog shows an error, never a guessed split). */
export function readSplitSuggestion(raw: unknown): SplitSuggestion | null {
    const o = obj(raw);
    const amount = num(o.amount);
    const allocatedTotal = num(o.allocatedTotal);
    const unallocated = num(o.unallocated);
    const currency = str(o.currency);
    if (amount === null || allocatedTotal === null || unallocated === null || !currency || !Array.isArray(o.allocations)) return null;
    const allocations: SplitLine[] = [];
    for (const a of o.allocations) {
        const x = obj(a);
        const invoiceId = id(x.invoiceId);
        const outstanding = num(x.outstanding);
        const suggested = num(x.suggested);
        // A line without both figures can't be recorded safely: drop the whole payload.
        if (!invoiceId || outstanding === null || suggested === null) return null;
        allocations.push({
            invoiceId,
            invoiceNumber: str(x.invoiceNumber) ?? invoiceId,
            issueDate: str(x.issueDate),
            dueDate: str(x.dueDate),
            status: str(x.status) ?? "",
            outstanding,
            suggested,
            // Absent (older BE / no rate) or junk → 0: the line is recorded plain.
            suggestedTds: (() => { const t = num(x.suggestedTds); return t !== null && t > 0 ? t : 0; })(),
        });
    }
    const skipped = Array.isArray(o.skipped)
        ? o.skipped.map((s) => obj(s)).map((s) => ({
            invoiceId: id(s.invoiceId) ?? "",
            invoiceNumber: str(s.invoiceNumber) ?? (id(s.invoiceId) ?? "—"),
            reason: str(s.reason) ?? "",
        }))
        : [];
    const tdsRate = num(o.tdsRate);
    const tdsBase = o.tdsBase === "taxable" || o.tdsBase === "gross" ? o.tdsBase : null;
    return {customerId: id(o.customerId) ?? "", amount, currency, allocations, allocatedTotal, unallocated, skipped,
        tdsRate: tdsRate !== null && tdsRate > 0 ? tdsRate : null, tdsBase};
}

export const SKIP_REASON: Record<string, string> = {
    balance_approximate: "its balance is only known approximately in INR; record it on its own",
};
export const skipReasonText = (reason: string): string => SKIP_REASON[reason] ?? (reason ? reason.replace(/_/g, " ") : "not eligible");

/** Paise-exact sum (no float drift) of the lines the user keeps. */
export function keptTotal(lines: readonly SplitLine[], kept: ReadonlySet<string>): number {
    let paise = 0;
    for (const l of lines) if (kept.has(l.invoiceId) && l.suggested > 0) paise += Math.round(l.suggested * 100);
    return paise / 100;
}

/** The lines that will be recorded: ticked AND a positive suggestion, in the BE's order. */
export const linesToRecord = (lines: readonly SplitLine[], kept: ReadonlySet<string>): SplitLine[] =>
    lines.filter((l) => kept.has(l.invoiceId) && l.suggested > 0);

// ── One nonce per split line, kept across retries and a reload ─────────────
// A retry with the SAME nonce + reference replays (200 duplicate:true), so the
// whole batch can be retried safely. The nonces live in sessionStorage keyed
// by the folded reference, so a reload mid-batch still replays.

export interface NonceStore {
    getItem(k: string): string | null;
    setItem(k: string, v: string): void;
    removeItem(k: string): void;
}

const NONCE_PREFIX = "akk.splitNonces.";

/** The stored nonce for this reference + invoice, or a freshly minted (and saved) one. */
export function lineNonce(store: NonceStore | null, ref: string, invoiceId: string, mint: () => string): string {
    const key = NONCE_PREFIX + bankRefKey(ref);
    let map: Record<string, string> = {};
    try {
        const raw = store?.getItem(key);
        const parsed = raw ? JSON.parse(raw) : null;
        if (parsed && typeof parsed === "object") map = parsed as Record<string, string>;
    } catch {
        map = {};
    }
    const have = map[invoiceId];
    if (typeof have === "string" && have.length >= 8) return have;
    const fresh = mint();
    map[invoiceId] = fresh;
    try {
        store?.setItem(key, JSON.stringify(map));
    } catch {
        // storage full / disabled: the in-memory nonce still covers retries in this session
    }
    return fresh;
}

/** Forget the batch's nonces once every line is recorded. */
export function clearLineNonces(store: NonceStore | null, ref: string): void {
    try {
        store?.removeItem(NONCE_PREFIX + bankRefKey(ref));
    } catch {
        // ignore
    }
}

/** What one line's POST answer means for the batch. */
export type LineResult = "recorded" | "already" | "conflict" | "failed";

export function lineResult(status: number | undefined, body: unknown): LineResult {
    const b = obj(body);
    if (status === 200 || status === 201) return b.duplicate === true ? "already" : "recorded";
    // Same nonce, different details: something was recorded for this line
    // already. Never re-post with a new nonce (that would record it twice).
    if (b.error_code === "NONCE_REUSED") return "conflict";
    return "failed";
}
