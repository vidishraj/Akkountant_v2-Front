// ak-h5jk: display helpers for Home's activity feed (design: Home.dc.html
// "Recent activity" — "HDFC · Thu, Oct 1, 2026", invoices "$757.50").

import {maskAccountIds} from "./maskAccountIds.ts";
import {bankName} from "./bankLabels.ts";

/** Human bank/account name for a BE bank key (shared map: utils/bankLabels). */
export function bankDisplayName(key: string | null | undefined): string {
    return bankName(key);
}

/** "Thu, Oct 1, 2026" in IST, or "" for an unparseable date. */
export function activityDate(value: string | null | undefined): string {
    if (!value) return "";
    const d = new Date(value);
    if (Number.isNaN(d.getTime())) return "";
    return new Intl.DateTimeFormat("en-US", {
        timeZone: "Asia/Kolkata",
        weekday: "short",
        month: "short",
        day: "numeric",
        year: "numeric",
    }).format(d);
}

/**
 * Invoice amount in its ORIGINAL currency, locale-formatted ("$757.50",
 * "₹4,28,312.70", "£1,234.50") instead of "USD757.50". No conversion.
 * Missing/zero amount → "—". Unknown currency code → "CODE 1,234.00".
 */
export function invoiceAmount(amount: number | string | null | undefined, currency: string | null | undefined): string {
    const n = Number(amount);
    if (amount === null || amount === undefined || amount === "" || !Number.isFinite(n) || n === 0) return "—";
    const code = (currency || "INR").toUpperCase();
    try {
        return new Intl.NumberFormat("en-IN", {style: "currency", currency: code}).format(n);
    } catch {
        return `${code} ${new Intl.NumberFormat("en-IN", {minimumFractionDigits: 2, maximumFractionDigits: 2}).format(n)}`;
    }
}

/**
 * Bank memo for the activity feed: the memo stays the source of truth (no
 * re-wording), but whitespace is collapsed and account / reference numbers
 * are masked, matching the design's "Sweep Trf From: 8402••••1746".
 */
export function activityMemo(details: string | null | undefined): string {
    const collapsed = (details || "").replace(/\s+/g, " ").trim();
    return collapsed ? maskAccountIds(collapsed) : "Transaction";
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
