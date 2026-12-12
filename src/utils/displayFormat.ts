// ak-h5jk: display helpers for Home's activity feed (design: Home.dc.html
// "Recent activity" — "HDFC · Thu, Oct 1, 2026", invoices "$757.50").

import {maskAccountIds} from "./maskAccountIds.ts";
import {bankName} from "./bankLabels.ts";
import {isMoneyMasked, MONEY_DIGITS_MASK} from "../components/WealthDigest/formatters.ts";

/** Human bank/account name for a BE bank key (shared map: utils/bankLabels). */
export function bankDisplayName(key: string | null | undefined): string {
    return bankName(key);
}

const DAY_FMT_UTC = new Intl.DateTimeFormat("en-US", {
    timeZone: "UTC", weekday: "short", month: "short", day: "numeric", year: "numeric",
});
const DAY_FMT_IST = new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Kolkata", weekday: "short", month: "short", day: "numeric", year: "numeric",
});

/** A real calendar day (rejects 2026-02-30), formatted without any tz shift. */
function calendarDay(y: number, m: number, d: number): string {
    if (m < 1 || m > 12 || d < 1 || d > 31) return "";
    const t = new Date(Date.UTC(y, m - 1, d));
    if (t.getUTCFullYear() !== y || t.getUTCMonth() !== m - 1 || t.getUTCDate() !== d) return "";
    return DAY_FMT_UTC.format(t);
}

/**
 * "Thu, Oct 1, 2026", or "" for an unparseable date. ak-ojuw#3: parsed
 * explicitly (never browser-local):
 * - "2026-10-01"                → that calendar day
 * - "2026-10-01 23:30[:00]"     → naive BE stamp = IST wall time → its date part
 * - "01-10-2026" / "01/10/2026" → DD-MM-YYYY (Indian order), not MM-DD
 * - RFC-1123 / HTTP-date ("Thu, 01 Oct 2026 23:30:00 GMT") → the day in the
 *   string. ak-4msw: the BE serialises NAIVE IST datetimes this way (Flask
 *   http_date treats naive as UTC), so "GMT" is mislabelled IST wall time and
 *   converting it would push late-evening rows to the next day.
 * - ISO with an explicit Z / ±hh:mm offset → converted to the IST day
 */
export function activityDate(value: string | null | undefined): string {
    if (!value) return "";
    const v = value.trim();
    let m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v);
    if (m) return calendarDay(+m[1], +m[2], +m[3]);
    m = /^(\d{4})-(\d{2})-(\d{2})[ T]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?$/.exec(v);
    if (m) return calendarDay(+m[1], +m[2], +m[3]);
    m = /^(\d{1,2})[-/](\d{1,2})[-/](\d{4})$/.exec(v);
    if (m) return calendarDay(+m[3], +m[2], +m[1]);
    m = /^(?:[A-Za-z]{3},\s*)?(\d{1,2})\s+([A-Za-z]{3})[a-z]*\s+(\d{4})(?:\s|$)/.exec(v);
    if (m) {
        const mon = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"]
            .indexOf(m[2].toLowerCase()) + 1;
        return mon ? calendarDay(+m[3], mon, +m[1]) : "";
    }
    const zoned = /^\d{4}-\d{2}-\d{2}T.*(?:Z|[+-]\d{2}:?\d{2})$/i.test(v);
    if (!zoned) return "";
    const d = new Date(v);
    return Number.isNaN(d.getTime()) ? "" : DAY_FMT_IST.format(d);
}

/**
 * Invoice amount in its ORIGINAL currency, locale-formatted ("$757.50",
 * "₹4,28,312.70", "£1,234.50") instead of "USD757.50". No conversion.
 * ak-ojuw#1:
 * - a genuine 0 is shown ("$0.00"); "—" only when the amount is missing or
 *   not a number;
 * - thousands separators / spaces are stripped first ("1,234.50" → 1234.5);
 * - no currency → the bare number ("1,234.50"), never an asserted ₹.
 * Unknown currency code → "CODE 1,234.00".
 */
export function invoiceAmount(amount: number | string | null | undefined, currency: string | null | undefined): string {
    if (amount === null || amount === undefined) return "—";
    const raw = typeof amount === "string" ? amount.replace(/[,\s]/g, "") : amount;
    if (raw === "") return "—";
    const n = Number(raw);
    if (!Number.isFinite(n)) return "—";
    // ak-glom: app-wide Hide amounts (keeps the currency so the row still reads).
    if (isMoneyMasked()) return `${(currency || "").trim().toUpperCase() || "₹"} ${MONEY_DIGITS_MASK}`;
    const plain = new Intl.NumberFormat("en-IN", {minimumFractionDigits: 2, maximumFractionDigits: 2}).format(n);
    const code = (currency || "").trim().toUpperCase();
    if (!code) return plain;
    try {
        return new Intl.NumberFormat("en-IN", {style: "currency", currency: code}).format(n);
    } catch {
        return `${code} ${plain}`;
    }
}

/**
 * Bank memo for the activity feed: the memo stays the source of truth (no
 * re-wording), but whitespace is collapsed and account / reference numbers
 * are masked, matching the design's "Sweep Trf From: 8402••••1746".
 */
export function activityMemo(details: string | null | undefined): string {
    const collapsed = (details || "").replace(/\s+/g, " ").trim();
    // ak-ojuw#2: memo mode — never masks amounts embedded in the memo.
    return collapsed ? maskAccountIds(collapsed, {memo: true}) : "Transaction";
}

/**
 * ak-nann: plain-text rendering of a markdown snippet (the Home digest lede
 * showed raw "**bold**" asterisks). Removes emphasis / code / link / heading /
 * quote markers and keeps the words. Arithmetic like "2 * 3" and words with
 * underscores (snake_case) are left alone.
 */
export function stripInlineMarkdown(text: string | null | undefined): string {
    if (!text) return "";
    return text
        .replace(/^\s{0,3}#{1,6}\s+/gm, "")          // headings
        .replace(/^\s{0,3}>\s?/gm, "")                // block quotes
        .replace(/^\s{0,3}[-*+]\s+/gm, "")            // bullet markers
        .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")      // [text](url) → text
        .replace(/`([^`]+)`/g, "$1")                  // `code`
        .replace(/(\*\*|__)(?=\S)([\s\S]*?\S)\1/g, "$2") // **bold** / __bold__
        .replace(/(^|[^\w*])\*(?=\S)([^*\n]*?\S)\*(?!\w)/g, "$1$2") // *italic*
        .replace(/(^|[^\w])_(?=\S)([^_\n]*?\S)_(?!\w)/g, "$1$2")    // _italic_
        .replace(/[ \t]+\n/g, "\n")
        .trim();
}
