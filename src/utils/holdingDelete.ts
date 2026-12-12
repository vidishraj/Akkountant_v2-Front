// ak-b9xp: delete ONE investment holding (design: Akkountant Redesign ·
// asset detail row "Delete…" + DIALOGS · deleteRow). BE contract ak-nunj:
//   POST investments/holdings/delete/preview  {serviceType, buyId}
//     → {buyId, asset_type, name, txn_count, value_at_cost, will_delete,
//        confirm_token, expires_in_s, kite_checked?}   (deletes nothing)
//   POST investments/holdings/delete/confirm  {serviceType, buyId, confirm_token}
//     → {buyId, asset_type, deleted}
// The token is single-use and lasts expires_in_s (300 s). The delete is HARD:
// the holding plus its transactions, sales and trade links.
// Pure helpers only; the calls live in services/investmentService.

import {isMoneyMasked, MONEY_DIGITS_MASK} from "../components/WealthDigest/formatters.ts";

export interface HoldingDeletePreview {
    buyId: string | number;
    asset_type: string;
    name: string;
    txn_count: number;
    /** BE decimal string, 2dp (e.g. "1015.00"). */
    value_at_cost: string;
    will_delete: Record<string, number>;
    confirm_token: string;
    expires_in_s: number;
    kite_checked?: boolean;
}

export interface HoldingDeleteResult {
    buyId: string | number;
    asset_type: string;
    deleted: Record<string, number>;
}

/**
 * Request body for preview (no token) or confirm (with token). ak-fodt:
 * `allow_unchecked` is sent only as the literal true, and only after the
 * user chose "Delete without the Kite check"; it goes on BOTH calls because
 * confirm re-checks Kite.
 */
export function holdingDeleteBody(
    serviceType: string,
    buyId: string | number,
    allowUnchecked: boolean,
    confirmToken?: string,
): Record<string, string | boolean> {
    return {
        serviceType,
        buyId: String(buyId),
        ...(confirmToken !== undefined ? {confirm_token: confirmToken} : {}),
        ...(allowUnchecked === true ? {allow_unchecked: true} : {}),
    };
}

/** "1 transaction" / "3 transactions"; null when the count is unknown. */
export function txnCountLabel(n: unknown): string | null {
    if (typeof n !== "number" || !Number.isInteger(n) || n < 0) return null;
    return `${n} transaction${n === 1 ? "" : "s"}`;
}

/** "₹1,015.00" from the BE 2dp string, verbatim digits; null when absent/invalid. */
export function costLabel(value: unknown): string | null {
    if (typeof value !== "string" || !/^-?\d+(\.\d+)?$/.test(value.trim())) return null;
    const [int, frac] = value.trim().split(".");
    const neg = int.startsWith("-");
    const digits = neg ? int.slice(1) : int;
    // Indian grouping: last 3 digits, then pairs.
    const last3 = digits.slice(-3);
    const rest = digits.slice(0, -3).replace(/\B(?=(\d{2})+(?!\d))/g, ",");
    const grouped = rest ? `${rest},${last3}` : last3;
    return `${neg ? "−" : ""}₹${grouped}${frac !== undefined ? `.${frac}` : ""}`;
}

/** Dialog title (design: `Delete ${name}?`). */
export function deleteRowTitle(p: Pick<HoldingDeletePreview, "name">, fallbackName: string): string {
    return `Delete ${(p.name || "").trim() || fallbackName}?`;
}

/**
 * Dialog body: the design copy plus what the server says will go
 * (transaction count and cost basis), so the user sees the blast radius.
 * For Stocks, `kite_checked: false` means the server couldn't reach Kite,
 * so a broker-held stock may come back on the next sync: say so.
 */
export function deleteRowBody(
    p: Pick<HoldingDeletePreview, "txn_count" | "value_at_cost" | "kite_checked">,
    serviceType?: string,
): string {
    const txns = txnCountLabel(p.txn_count);
    const cost = costLabel(p.value_at_cost);
    const what = txns ? `the holding and its ${txns}` : "the holding and its transactions";
    // ak-glom (M2): the cost basis is masked while Hide amounts is on.
    const costNote = cost ? ` (${isMoneyMasked() ? `₹${MONEY_DIGITS_MASK}` : cost} at cost)` : "";
    const body = `This removes ${what}${costNote} from Akkountant. Your broker account is not touched. It can't be undone.`;
    return kiteUnchecked(p, serviceType) ? `${body} ${KITE_UNCHECKED_NOTE}` : body;
}

export const KITE_UNCHECKED_NOTE =
    "Kite couldn't be checked just now, so if this stock is still held in Kite it may come back on the next sync.";

/**
 * ak-fodt: 422 kite_unverifiable (Stocks, Kite unreachable on preview or
 * confirm). The row shows this with a "Delete without the Kite check"
 * button, which re-previews and confirms with allow_unchecked: true.
 */
export const KITE_UNVERIFIABLE_NOTE =
    "Kite can't be reached, so we can't check whether this stock is still held there. If it is, deleting it here won't stick: it will come back on the next sync.";

export const DELETE_UNCHECKED_LABEL = "Delete without the Kite check";

/** ak-fodt: 409 already_deleted from confirm — another confirm got there first; treat as done. */
export const isAlreadyDeleted = (code: string | null): boolean => code === "already_deleted";

/** ak-fodt: Kite unreachable for a Stocks delete; offer the unchecked path. */
export const isKiteUnverifiable = (code: string | null): boolean => code === "kite_unverifiable";

/** Stocks preview where the server couldn't reach Kite (kite_checked: false). */
export function kiteUnchecked(p: Pick<HoldingDeletePreview, "kite_checked">, serviceType?: string): boolean {
    return serviceType === "Stocks" && p.kite_checked === false;
}

/** BE error_code from an axios error, or null. */
export function errorCodeOf(err: unknown): string | null {
    const code = (err as {response?: {data?: {error_code?: unknown}}})?.response?.data?.error_code;
    return typeof code === "string" && code ? code : null;
}

/** User-facing message for a preview/confirm failure (ak-nunj error codes). */
export function holdingDeleteErrorMessage(code: string | null, stage: "preview" | "confirm"): string {
    switch (code) {
        case "kite_managed":
            return "This holding is synced from Kite, so it would come back on the next sync. Sell or remove it in Kite instead.";
        case "type_not_supported":
            return "This kind of holding can't be deleted here.";
        case "not_found":
            return "That holding no longer exists. Refresh to see the current list.";
        case "kite_unverifiable":
            return KITE_UNVERIFIABLE_NOTE;
        case "already_deleted":
            return "That holding was already deleted.";
        case "token_invalid":
            return "This confirmation is no longer valid (expired or already used). Please try again.";
        case "confirm_unavailable":
            return "Delete is unavailable right now (the server isn't set up for confirmed deletes). Nothing was deleted.";
        case "delete_failed":
            return "The delete failed and was rolled back. Nothing was deleted.";
        case "bad_request":
            return "The delete request was rejected. Nothing was deleted.";
        default:
            return stage === "preview"
                ? "Couldn't prepare the delete. Nothing was deleted."
                : "Couldn't confirm the delete. Refresh to check whether the holding is still there.";
    }
}
