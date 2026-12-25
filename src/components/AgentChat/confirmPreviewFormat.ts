import type {ConfirmPreview, ConfirmPreviewField, OutcomeStatus} from "../../services/agentService";
import {isMoneyMasked, MONEY_DIGITS_MASK} from "../WealthDigest/formatters.ts";
import {maskAmountsInText} from "../../utils/maskAmounts.ts";

/**
 * ak-10f2: display formatting for the ak-2ye9 confirm preview. The BE sends
 * raw values (exactly what the write will store); everything here is
 * presentation only — nothing is recomputed.
 */

// Legacy money keys from cards that predate per-field `currency` (investment
// inserts): those are INR. A field WITH `currency` is formatted in it.
const MONEY_KEYS = new Set(["amount", "employee_amount", "employer_amount"]);

// ak-glom (review M2): honours the app-wide Hide amounts switch like every
// other money render (the stored / sent values are untouched).
const inr = (n: number, maxDigits = 2): string =>
    isMoneyMasked()
        ? `₹${MONEY_DIGITS_MASK}`
        : `₹${n.toLocaleString("en-IN", {minimumFractionDigits: 2, maximumFractionDigits: maxDigits})}`;

// ak-rj34: symbols for the invoice currencies in use; any other code is shown
// as the code itself ("SGD 1,200.00"), never a guessed "$" or "₹".
const CURRENCY_SYMBOL: Record<string, string> = {INR: "₹", USD: "$", EUR: "€", GBP: "£", AUD: "A$"};

/**
 * "$100,000.00" / "₹1,00,000.00" / "SGD 1,200.00"; "−" for a negative value.
 * Lakh/crore grouping is for INR only; every other currency is grouped in
 * thousands (review: "$1,00,000.00" misreads a USD amount).
 */
export function formatMoney(n: number, currency: string): string {
    const code = (currency || "").trim().toUpperCase();
    const sym = Object.prototype.hasOwnProperty.call(CURRENCY_SYMBOL, code) ? CURRENCY_SYMBOL[code] : `${code} `;
    const locale = code === "INR" ? "en-IN" : "en-US";
    const digits = Math.abs(n).toLocaleString(locale, {minimumFractionDigits: 2, maximumFractionDigits: 2});
    return `${n < 0 ? "−" : ""}${sym}${digits}`;
}

/** ak-rj34: readable invoice status for status_after. */
const STATUS_LABEL: Record<string, string> = {paid: "Paid", partially_paid: "Part-paid"};

export interface PreviewRow {
    key: string;
    label: string;
    value: string;
    /** Extra note under the value (computed NAV, unreadable date). */
    note?: string;
    warn?: boolean;
}

/**
 * ak-glom (review M3): numeric fields that are NOT money. While Hide amounts
 * is on, every OTHER numeric field is masked (record_payment's inr_amount,
 * inr_estimate, outstanding_before/after, overpaid_by, … and any future
 * money field), not just a fixed key list; a field with a `currency` keeps
 * its symbol and "≈"; text values go through maskAmountsInText.
 */
const NON_MONEY_NUMERIC = new Set([
    "units", "quantity", "qty", "count", "days", "months", "year", "fx_rate", "rate_fx", "percent", "pct",
]);
/** m3: identifiers (buy_id, file_id, customer_id, id) stay visible so a delete card is identifiable. */
const isNonMoneyKey = (key: string): boolean => NON_MONEY_NUMERIC.has(key) || /(^|_)id$/i.test(key);
/** m4: a money value sent as a numeric STRING ("41500.50", "1,200"). */
const NUMERIC_STRING = /^\s*[-−]?[\d,]*\.?\d+\s*$/;

function currencySym(currency: string): string {
    const code = (currency || "").trim().toUpperCase();
    return Object.prototype.hasOwnProperty.call(CURRENCY_SYMBOL, code) ? CURRENCY_SYMBOL[code] : `${code} `;
}

export function formatPreviewField(f: ConfirmPreviewField): PreviewRow {
    const v = f.value;
    let value: string;
    const hidden = isMoneyMasked();
    const hasCurrency = typeof f.currency === "string" && f.currency.trim() !== "";
    if (Array.isArray(v)) {
        value = v.map((x) => (hidden ? maskAmountsInText(String(x)) : String(x))).join(", ");
    } else if (typeof v === "boolean") {
        value = v ? "Yes" : "No";
    } else if (hidden && (typeof v === "number" ? Number.isFinite(v) : typeof v === "string" && NUMERIC_STRING.test(v))
        && (hasCurrency || !isNonMoneyKey(f.key))) {
        value = hasCurrency
            ? `${f.approximate ? "≈ " : ""}${currencySym(f.currency as string)}${MONEY_DIGITS_MASK}`
            : MONEY_KEYS.has(f.key) || f.key === "nav" ? `₹${MONEY_DIGITS_MASK}` : MONEY_DIGITS_MASK;
    } else if (typeof v === "number" && Number.isFinite(v) && hasCurrency) {
        // ak-rj34: money in the field's own currency; "≈" when converted.
        value = `${f.approximate ? "≈ " : ""}${formatMoney(v, f.currency as string)}`;
    } else if (typeof v === "number" && Number.isFinite(v)) {
        if (MONEY_KEYS.has(f.key)) value = inr(v);
        // NAV is stored unrounded (amount ÷ units); show up to 4 dp.
        else if (f.key === "nav") value = inr(v, 4);
        else if (f.key === "units") value = v.toLocaleString("en-IN", {maximumFractionDigits: 6});
        else value = String(v);
    } else if (f.key === "status_after" && typeof v === "string" && Object.prototype.hasOwnProperty.call(STATUS_LABEL, v)) {
        value = STATUS_LABEL[v];
    } else {
        value = hidden ? maskAmountsInText(String(v ?? "")) : String(v ?? "");
    }

    const row: PreviewRow = {key: f.key, label: f.label, value};
    if (f.approximate && f.currency) {
        row.note = "Estimated at today's exchange rate; the bank's credited amount may differ.";
    }
    // ak-rj34 (Overseer): a payment above the outstanding balance stays
    // confirmable, but the card calls it out in the caution tone.
    if (f.key === "overpaid_by") {
        row.label = "Overpaid by";
        row.warn = true;
        row.note = "This payment is more than the invoice's outstanding balance. Check the amount before recording it.";
    }
    if (f.derived) {
        row.label = `${f.label} (computed)`;
        row.note = "Worked out as amount ÷ units — this is the price that will be stored.";
    }
    if (f.unparsed) {
        row.warn = true;
        row.note = UNPARSED_DATE_FIELD_NOTE;
    }
    return row;
}

/**
 * ak-bs32 F12: the BE rejects an insert whose date its parser can't read
 * (every insert_investment path parses before writing, and the preview uses
 * the same parser), so Confirm would only fail. The card says why and Confirm
 * stays off; Cancel still works and the assistant can re-propose.
 */
export const UNPARSED_DATE_FIELD_NOTE = "This date can't be read.";
export const UNPARSED_DATE_NOTE = "This date can't be read, so it can't be saved. Cancel and ask the assistant to fix the date.";

export function confirmBlockedReason(preview: ConfirmPreview | undefined): string | null {
    return preview?.fields?.some((f) => f.unparsed === true) ? UNPARSED_DATE_NOTE : null;
}

/** Verb for the confirm button + "You confirmed …" line. */
export function opVerb(preview: ConfirmPreview | undefined, destructive: boolean): string {
    switch (preview?.op) {
        case "insert":
            return "insert";
        case "delete":
        case "delete_all":
            return "delete";
        case "update":
            return "update";
        case "sync":
            return "sync";
        case "scan":
            return "scan";
        // ak-rj34 (BE ak-e1xj record_payment): "Confirm record".
        case "payment":
            return "record";
        default:
            return destructive ? "delete" : "apply";
    }
}

export const OUTCOME_ICON: Record<OutcomeStatus, string> = {
    recorded: "ph-fill ph-check-circle",
    failed: "ph-fill ph-warning-circle",
    not_executed: "ph ph-prohibit",
    cancelled: "ph ph-prohibit",
};

/**
 * Note shown above a confirm card for the BE gate `reason`, or null.
 * - args_changed_since_confirm (ak-10f2): nothing applied, details changed.
 * - web_fetch_prior_in_turn: a write after a web fetch in the same turn.
 * - attachment_in_turn (ak-0uex): a write in a turn that carried an
 *   attachment; attachment text is untrusted, so every write asks first.
 * - consult_in_turn (BE ak-4lb5): a write after the agent consulted another
 *   agent this turn; it always asks first.
 * - chat_write (BE ak-62ok): every chat-initiated ledger write asks first
 *   (create_customer / create_invoice / insert_investment /
 *   update_transaction / trigger_rate_refresh); the more specific reasons
 *   above win when they apply.
 */
export function confirmReasonNote(reason: string | undefined): {icon: string; text: string} | null {
    switch (reason) {
        case "args_changed_since_confirm":
            return {
                icon: "ph ph-arrows-clockwise",
                text: "The details changed since you confirmed, so nothing was applied. Review the new details.",
            };
        case "web_fetch_prior_in_turn":
            return {
                icon: "ph ph-globe",
                text: "This change follows a web lookup in this reply. Check the details before applying.",
            };
        case "consult_in_turn":
            return {
                icon: "ph ph-users-three",
                text: "This change follows data from another assistant. Check the details before applying.",
            };
        case "attachment_in_turn":
            return {
                icon: "ph ph-paperclip",
                text: "This change comes from an attached file. Check the details before applying.",
            };
        case "chat_write":
            return {
                icon: "ph ph-pencil-simple-line",
                text: "Changes your data. Check before applying.",
            };
        default:
            return null;
    }
}
