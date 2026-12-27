// ak-fexn / ak-36mz: mask account identifiers in investment email metadata
// (subjects / extraction summaries) by default. The design masks broker
// client IDs ("HA1234" → "HA••••") behind an explicit "Reveal IDs" toggle.
// This generalises that to the identifiers these mails actually carry.
//
// Pure + deterministic. Never logs, never stores. Callers keep the reveal
// flag in component state only, so it resets on unmount and isn't persisted.

const DOTS = "••••";
// keepFirst4 only from 14 digits, so at most 8 of 14+ digits are shown.
export const KEEP_FIRST4_MIN = 14;
const last4 = (digits: string): string => digits.replace(/\D/g, "").slice(-4);

// Money must never be masked: a digit run directly followed by a decimal or
// grouping separator + digit ("12345678.50", "1234567,00"), or directly
// preceded by a currency marker ("₹1234567", "Rs. 1234567", "INR 1234567").
const NOT_MONEY_AFTER = "(?![.,]\\d)";
const NOT_MONEY_BEFORE = "(?<!(?:₹|\\$|Rs\\.?|INR|USD)\\s?)";
// Quantities and exchange scrip codes are not identifiers either:
// "1234567 units", "500 qty", "BSE 500325", "scrip code: 500325".
// ak-1n0u: a following unit word alone used to exempt ANY run, so
// "Order 1300000012345678 qty" and "Folio 12345678 units" leaked. A run is a
// quantity only when it is plausible (at most QTY_MAX_DIGITS digits) and not
// labelled as an identifier (folio / a/c / account / order / demat / DP /
// client / BO / PRAN / UAN, optionally with "code" / "no." / "number" /
// "id" / "#", an "is", and up to two of ":", "#", "-" such as ":-").
export const QTY_MAX_DIGITS = 9;
const QTY_WORD_AFTER = /^\s?(?:units?|qty|shares?|nos?)\b/i;
const ID_LABEL_BEFORE = /\b(?:folio|a\/c|acc(?:oun)?t|order|demat|dp|client|bo|pran|uan)(?:\s*(?:code|no\.?|number|id|#))?(?:\s+is)?\s*[:#-]{0,2}\s*$/i;
const isQuantity = (m: string, offset: number, all: string): boolean =>
    m.replace(/\D/g, "").length <= QTY_MAX_DIGITS
    && QTY_WORD_AFTER.test(all.slice(offset + m.length))
    && !ID_LABEL_BEFORE.test(all.slice(Math.max(0, offset - 32), offset));
// Only BSE/NSE/scrip (optionally "… code") — NOT a bare "code", which would
// leave "client code 123456" unmasked.
const NOT_SCRIP_BEFORE = "(?<!(?:BSE|NSE|scrip)(?:\\s?code)?\\s?:?\\s?)";

// Bound the work per call: subjects/summaries are short, and an unbounded
// sender-controlled string made the UPI rule quadratic (16k chars ≈ 6–8 s of
// main-thread jank). Anything longer is truncated before masking.
export const MASK_INPUT_MAX = 512;

// "FY2026", "AY2025", "CY2024" are years, not client codes.
const YEAR_PREFIX = /^(fy|ay|cy)$/i;

export interface MaskOptions {
    /**
     * ak-9z54 / ak-ojuw#2 — bank-memo mode. Memos carry amounts as bare digit
     * runs ("Salary NOV 2026 250000"), so: grouped numbers (rule 6) only count
     * when DASH-separated (a space-separated "2026 250000" is a year + an
     * amount), and plain runs (rule 7) need 9+ digits (Indian account and
     * UPI/IMPS reference numbers are 9–18 digits; memo amounts are shorter).
     */
    memo?: boolean;
    /**
     * Ledger design format for long runs (14+ digits): keep the first 4 and
     * last 4 ("9000••••1111"). Shorter runs always become dots + last 4: at
     * 12 digits, first 4 + last 4 would reveal 8 of 12 (ak-2gw0).
     */
    keepFirst4?: boolean;
}

/**
 * Masks, in order:
 * 1. UPI IDs ("name.x@okicici") → first 2 chars + dots + "@handle". Email
 *    addresses ("a@b.com") are left alone: a UPI handle has no dot after @.
 * 2. NSDL demat IDs ("IN" + 14 digits) → "IN" + dots + last 4.
 * 3. PAN (AAAAA9999A, any case) → first 2 letters + dots.
 * 4. Broker client codes (2–3 letters + 4–6 digits, any case, e.g. Zerodha
 *    "HA1234") → keep the letters, mask the digits (matches the design).
 *    FY/AY/CY + year is left alone.
 * 5. Runs already partly masked ("XXXX1234", "**1234") → dots + last 4.
 * 6. Grouped numbers split by single spaces/dashes with ≥ 9 digits in total
 *    (accounts "5010-0123-4567", phones "99999 00001") → dots + last 4.
 *    Dates ("31-10-2026", 8 digits) stay.
 * 7. Plain runs of 6+ digits (bank/demat/folio/PRAN/UAN, unspaced phones)
 *    → dots + last 4, except money (see guards above).
 * Short numbers, years, invoice numbers ("RDE-2026-10"), en-IN grouped
 * amounts, plausible quantities ("1234567 units", ≤ 9 digits and not after
 * a folio / a/c / order / demat label), scrip codes ("BSE 500325"), ISINs
 * and tickers are left alone. Input over MASK_INPUT_MAX chars is truncated.
 */
export function maskAccountIds(text: string | null | undefined, opts: MaskOptions = {}): string {
    if (!text) return text ?? "";
    const groupSep = opts.memo ? "-" : "[ -]";
    const plainMin = opts.memo ? 9 : 6;
    const tail = (m: string): string => {
        const d = m.replace(/\D/g, "");
        return opts.keepFirst4 && d.length >= KEEP_FIRST4_MIN ? `${d.slice(0, 4)}${DOTS}${d.slice(-4)}` : `${DOTS}${last4(d)}`;
    };
    const input = text.length > MASK_INPUT_MAX ? `${text.slice(0, MASK_INPUT_MAX)}…` : text;
    return input
        // 1. UPI
        // (local part bounded to 64 chars: keeps the rule linear)
        .replace(/\b([\w.-]{2})[\w.-]{0,62}@([a-zA-Z]{2,})\b(?![.\w])/g, `$1${DOTS}@$2`)
        // 2. NSDL demat
        .replace(/\b(IN)(\d{14})\b/gi, (_m, p: string, d: string) => `${p}${DOTS}${last4(d)}`)
        // 3. PAN
        .replace(/\b([A-Za-z]{2})[A-Za-z]{3}\d{4}[A-Za-z]\b/g, `$1${DOTS}`)
        // 4. client codes
        .replace(/\b([A-Za-z]{2,3})(\d{4,6})\b/g, (m, letters: string, digits: string) =>
            YEAR_PREFIX.test(letters) && digits.length === 4 ? m : `${letters}${DOTS}`,
        )
        // 5. already partly masked
        .replace(/\b[Xx*]{2,}(\d{4})\b/g, `${DOTS}$1`)
        // 6. grouped (spaced / dashed) numbers
        .replace(
            new RegExp(`${NOT_MONEY_BEFORE}${NOT_SCRIP_BEFORE}\\b\\d{2,6}(?:${groupSep}\\d{2,6}){1,4}\\b${NOT_MONEY_AFTER}`, "gi"),
            (m, offset: number, all: string) => (m.replace(/\D/g, "").length >= 9 && !isQuantity(m, offset, all) ? tail(m) : m),
        )
        // 7. plain long runs
        .replace(
            new RegExp(`${NOT_MONEY_BEFORE}${NOT_SCRIP_BEFORE}\\b\\d{${plainMin},}\\b${NOT_MONEY_AFTER}`, "gi"),
            (m, offset: number, all: string) => (isQuantity(m, offset, all) ? m : tail(m)),
        );
}

/** True when masking would change the text, i.e. it carries an identifier. */
export function containsAccountId(text: string | null | undefined, opts: MaskOptions = {}): boolean {
    return !!text && maskAccountIds(text, opts) !== text;
}
