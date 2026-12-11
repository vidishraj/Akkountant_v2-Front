// ak-bgbh: pure display rules for the own-account transfer review (ak-2oln),
// shared by TransferReviewDialog + TransferSection and covered by
// transferPairs.check.ts.
import {maskAccountIds} from "./maskAccountIds.ts";
import {txnAmountText, txnDisplay} from "./txnDirection.ts";

const MEMO_MASK = {memo: true, keepFirst4: true} as const;

/** "Same day" / "1 day apart" / "3 days apart", or null when unknown. */
export function dayGapText(g: number | null | undefined): string | null {
    if (typeof g !== "number" || !Number.isFinite(g) || g < 0) return null;
    if (g === 0) return "Same day";
    return `${g} day${g === 1 ? "" : "s"} apart`;
}

/** BE tier is a number (confidence band); null/garbage → no label. */
export function tierLabel(tier: unknown): string | null {
    const n = typeof tier === "number" ? tier : typeof tier === "string" && tier.trim() !== "" ? Number(tier) : NaN;
    return Number.isFinite(n) ? `Tier ${n}` : null;
}

/** Evidence has no fixed shape: render whatever arrives, masked unless revealed. */
export function evidenceLines(ev: unknown, reveal: boolean): string[] {
    const m = (s: string) => (reveal ? s : maskAccountIds(s, MEMO_MASK));
    if (ev === null || ev === undefined || ev === "") return [];
    if (typeof ev === "string") return [m(ev)];
    if (Array.isArray(ev)) return ev.map((x) => m(typeof x === "string" ? x : JSON.stringify(x)));
    if (typeof ev === "object") {
        return Object.entries(ev as Record<string, unknown>).map(([k, v]) => {
            const val = typeof v === "string" ? v : typeof v === "number" || typeof v === "boolean" ? String(v) : JSON.stringify(v);
            return `${k.replace(/_/g, " ")}: ${m(val)}`;
        });
    }
    return [m(String(ev))];
}

/**
 * True when a leg's ledger sign contradicts its side (gou2: the "out"/debit
 * leg must be amount > 0, the "in"/credit leg amount < 0). Unknown amounts
 * are not flagged (they render "—").
 */
export function legSignMismatch(amount: unknown, side: "out" | "in"): boolean {
    const d = txnDisplay(amount);
    if (!d) return false;
    return side === "out" ? d.direction !== "debit" : d.direction !== "credit";
}

/** Signed "+₹X"/"−₹X", or "₹••••" when the page hides amounts. */
export function legAmountText(amount: unknown, hidden: boolean, format: (n: number) => string): string {
    return hidden ? "₹••••" : txnAmountText(amount, format);
}

// ── ak-2oln error codes → plain language (moved from the service) ──

export type TransferPairErrorCode =
    | "NOT_PENDING"
    | "LEG_ALREADY_PAIRED"
    | "LEG_CHANGED"
    | "LEG_PENDING_REVIEW"
    | "INVALID_PAIR"
    | "NOT_LINKED"
    | "NOT_FOUND"
    | "INVALID_REF"
    | "INVALID_DAYS"
    | "UNAUTHENTICATED";

/** The BE's `error_code` from a failed call, if any. */
export function transferErrorCode(e: unknown): string | undefined {
    const data = (e as {response?: {data?: {error_code?: unknown}}})?.response?.data;
    return typeof data?.error_code === "string" ? data.error_code : undefined;
}

export function transferErrorStatus(e: unknown): number | undefined {
    return (e as {response?: {status?: number}})?.response?.status;
}

/** Plain-language message for each contract error code. */
export const TRANSFER_ERROR_TEXT: Record<TransferPairErrorCode, string> = {
    // Repeat-submit codes (double click, second tab): treated as "already
    // done" — the view reloads instead of showing a failure.
    NOT_PENDING: "Already reviewed. Refreshed.",
    LEG_ALREADY_PAIRED: "One of these transactions is already paired as a transfer. Refreshed.",
    LEG_CHANGED: "One of these transactions changed since the pair was suggested. Nothing was saved. Refresh and review it again.",
    LEG_PENDING_REVIEW: "One of these transactions is waiting in the transfer review list. Review it there instead.",
    INVALID_PAIR: "These two transactions can't be one transfer (they need to be money out and money in between your own accounts).",
    NOT_LINKED: "Already unlinked. Refreshed.",
    NOT_FOUND: "That pair or transaction no longer exists. Refreshed.",
    INVALID_REF: "That transaction can't be used for a transfer link.",
    INVALID_DAYS: "The search window must be between 0 and 31 days.",
    UNAUTHENTICATED: "Your session has expired. Sign in again to review transfers.",
};

/** Codes after which the shown data is stale and must be reloaded. */
export const TRANSFER_RELOAD_CODES: ReadonlySet<string> = new Set([
    "NOT_PENDING", "NOT_LINKED", "LEG_ALREADY_PAIRED", // already done
    "LEG_CHANGED", "NOT_FOUND", // stale
]);

export function transferErrorText(e: unknown, fallback = "Couldn't save. Try again."): string {
    const code = transferErrorCode(e);
    if (code && code in TRANSFER_ERROR_TEXT) return TRANSFER_ERROR_TEXT[code as TransferPairErrorCode];
    // A 404 with no error_code = the route itself is missing (BE not deployed).
    if (transferErrorStatus(e) === 404) return "Transfer review isn't available yet.";
    return fallback;
}

/**
 * Confirm path only: since backend2's card-debit guard, POST …/confirm can
 * return 409 INVALID_PAIR when one leg is a card purchase. That pair can
 * never be a transfer, so it is reported and the list reloads (on the manual
 * path INVALID_PAIR keeps its generic text and does not reload).
 */
export const CONFIRM_INVALID_PAIR_TEXT = "This pair can't be a transfer (one side is a card purchase). The list has been refreshed.";

export function confirmErrorText(e: unknown, fallback?: string): string {
    return transferErrorCode(e) === "INVALID_PAIR" ? CONFIRM_INVALID_PAIR_TEXT : transferErrorText(e, fallback);
}

/** Should a failed confirm reload what's shown? */
export function confirmShouldReload(e: unknown): boolean {
    const code = transferErrorCode(e);
    return !!code && (code === "INVALID_PAIR" || TRANSFER_RELOAD_CODES.has(code));
}
