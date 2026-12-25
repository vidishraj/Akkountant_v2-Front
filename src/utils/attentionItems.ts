// ak-rns8: the "things that need you" list, shared by the Home alerts strip
// and the header inbox (design: bell + count + "Needs attention" popover).
// One builder so the two surfaces can never disagree about what's pending.
// Pure; callers supply the already-fetched inputs.

import {agedOutLine, attentionReasonSummary} from "./statementAttention.ts";
import type {FreshnessSource} from "./serverInvestments.ts";

export const CLR_LOSS = "oklch(0.74 0.15 25)";
export const CLR_WARN = "oklch(0.82 0.12 75)";

export interface AttentionItem {
    key: "digest-fail" | "kite-session" | "invoice-overdue" | "recon-open" | "statement-attention" | "data-stale";
    icon: string;   // phosphor class after `ph `
    color: string;
    edge: string;
    title: string;
    sub: string;
    cta: string;
    href: string;
    sample?: boolean;
}

export interface AttentionInputs {
    /** Wealth Digest's latest task failed (digest.last_error present). */
    digestStale: boolean;
    /** IST "Aug 30"-style label for when it started failing, or "". */
    digestStaleSinceLabel: string;
    kiteAuthenticated: boolean;
    /**
     * ak-alg5 H4: /kite/status has answered (KiteContext reconnect.checked).
     * Until then "not authenticated" only means "not known yet", so no alert.
     * Omitted = known (older callers / tests).
     */
    kiteChecked?: boolean;
    /**
     * ak-nann: `amountLabel` is the first overdue invoice's amount, already
     * formatted (and masked when amounts are hidden) by the caller, e.g.
     * "$757.50". Omitted / "—" → no amount shown.
     */
    overdueInvoices: {invoiceNumber: string; clientName: string; amountLabel?: string}[];
    /**
     * ak-eke8 review M3: the server's overdue count over EVERY invoice (BE
     * invoiceStatusCounts.overdue). When given, it is the count shown (the
     * list above may hold only the overdue ones among the 5 recent and is
     * used for the first invoice's details); null = unknown → no item.
     * Omitted → legacy: count the list.
     */
    overdueCount?: number | null;
    /** Open reconciliation issues; null = unknown (not fetched / failed). */
    reconIssuesCount: number | null;
    /**
     * Include identifying detail (invoice number · client). Home: yes. The
     * header bell: no (ak-rns8 review), so the dropdown stays generic and
     * the detail lives on Home / Freelance.
     */
    detail?: boolean;
    /**
     * ak-az5r: GET /statementAttention summary; null/undefined = unknown
     * (not fetched, endpoint missing, or failed) → no item.
     */
    statementAttention?: {count: number; byReason: Record<string, number>; agedOutCount: number} | null;
    /**
     * ak-52lq: GET /dataFreshness sources (ak-54l6); null/undefined =
     * unknown → no item. A stale WealthDigest source raises the digest item
     * even when the latest digest carries no last_error (the F1 outage).
     */
    freshness?: FreshnessSource[] | null;
}

/** Deep links into Transactions › Statements (read by the Transactions page). */
export const STATEMENTS_ATTENTION_HREF = "/transactions?statements=attention";
export const STATEMENTS_PASSWORDS_HREF = "/transactions?statements=passwords";

export function buildAttentionItems(input: AttentionInputs): AttentionItem[] {
    const out: AttentionItem[] = [];
    const stale = (input.freshness ?? []).filter((f) => f.stale);
    const digestFeed = stale.find((f) => f.key === "WealthDigest");
    const digestSince = input.digestStaleSinceLabel
        || digestStaleSinceLabel(digestFeed?.notUpdatingSince ?? digestFeed?.updatedAt ?? null);
    if (input.digestStale || digestFeed) {
        out.push({
            key: "digest-fail",
            icon: "ph-warning-circle",
            color: CLR_LOSS,
            edge: `color-mix(in srgb, ${CLR_LOSS} 40%, transparent)`,
            title: input.digestStale ? "Wealth Digest task failing" : "Wealth Digest not updating",
            sub: digestSince
                ? `Since ${digestSince} · digests are stale`
                : "Digests are stale",
            cta: "View",
            href: "/wealth-digest",
        });
    }
    const feeds = stale.filter((f) => f.key !== "WealthDigest");
    if (feeds.length > 0) {
        const oldest = feeds
            .map((f) => f.notUpdatingSince ?? f.updatedAt)
            .filter((d): d is string => !!d && !Number.isNaN(Date.parse(d)))
            .sort((a, b) => Date.parse(a) - Date.parse(b))[0];
        const since = digestStaleSinceLabel(oldest ?? null);
        out.push({
            key: "data-stale",
            icon: "ph-clock-countdown",
            color: CLR_WARN,
            edge: `color-mix(in srgb, ${CLR_WARN} 30%, transparent)`,
            title: feeds.length === 1 ? `${feeds[0].label} not updating` : `${feeds.length} data feeds not updating`,
            sub: [since ? `Since ${since}` : "", feeds.length > 1 ? feeds.map((f) => f.label).join(", ") : "Values may be out of date"]
                .filter(Boolean)
                .join(" · "),
            cta: "View",
            href: "/investments",
        });
    }
    if (!input.kiteAuthenticated && input.kiteChecked !== false) {
        out.push({
            key: "kite-session",
            icon: "ph-plugs",
            color: CLR_WARN,
            edge: `color-mix(in srgb, ${CLR_WARN} 30%, transparent)`,
            title: "Kite session expired",
            sub: "Reconnect to refresh prices and margins",
            cta: "Reconnect",
            href: "/investments",
        });
    }
    const overdueN = input.overdueCount === undefined ? input.overdueInvoices.length : input.overdueCount;
    if (overdueN !== null && overdueN > 0) {
        const n = overdueN;
        const first = input.overdueInvoices[0];
        out.push({
            key: "invoice-overdue",
            icon: "ph-receipt",
            color: CLR_WARN,
            edge: `color-mix(in srgb, ${CLR_WARN} 30%, transparent)`,
            title: n === 1 ? "1 invoice overdue" : `${n} invoices overdue`,
            sub: input.detail === false || !first
                ? "Follow up in Freelance"
                : [first.invoiceNumber, first.clientName, first.amountLabel && first.amountLabel !== "—" ? first.amountLabel : ""]
                    .filter(Boolean)
                    .join(" · "),
            cta: "Follow up",
            href: "/freelance",
        });
    }
    // ak-j8tc: only when there is something to review. null (unknown) or 0
    // shows nothing rather than a false count.
    if (input.reconIssuesCount !== null && input.reconIssuesCount > 0) {
        const n = input.reconIssuesCount;
        out.push({
            key: "recon-open",
            icon: "ph-arrows-left-right",
            color: CLR_WARN,
            edge: `color-mix(in srgb, ${CLR_WARN} 30%, transparent)`,
            title: "Reconciliation",
            sub: n === 1 ? "1 issue to review" : `${n} issues to review`,
            cta: "Review",
            // Home opens the reconciliation drawer in place; elsewhere
            // (header inbox) this routes to Home, which hosts that drawer.
            href: "/home",
        });
    }
    // ak-az5r: statements the mail run stopped retrying (needs_attention),
    // plus failed ones too old for the automatic retry (agedOut).
    const sa = input.statementAttention;
    if (sa && (sa.count > 0 || sa.agedOutCount > 0)) {
        const onlyPasswords = sa.count > 0
            && (sa.byReason.unlock_failed ?? 0) === sa.count
            && sa.agedOutCount === 0;
        const parts: string[] = [];
        if (sa.count > 0) parts.push(attentionReasonSummary(sa.byReason) || "Retry or review them");
        if (sa.agedOutCount > 0) parts.push(agedOutLine(sa.agedOutCount));
        out.push({
            key: "statement-attention",
            icon: onlyPasswords ? "ph-lock-key" : "ph-file-x",
            color: CLR_WARN,
            edge: `color-mix(in srgb, ${CLR_WARN} 30%, transparent)`,
            title: sa.count > 0
                ? (sa.count === 1 ? "1 statement needs attention" : `${sa.count} statements need attention`)
                : (sa.agedOutCount === 1 ? "1 failed statement" : `${sa.agedOutCount} failed statements`),
            sub: parts.join(" "),
            cta: onlyPasswords ? "Add password" : "Review",
            href: onlyPasswords ? STATEMENTS_PASSWORDS_HREF : STATEMENTS_ATTENTION_HREF,
        });
    }
    return out;
}

/** IST "Aug 30" label for a digest error timestamp, or "" if unusable. */
export function digestStaleSinceLabel(at: string | null | undefined): string {
    if (!at) return "";
    const d = new Date(at);
    if (Number.isNaN(d.getTime())) return "";
    return new Intl.DateTimeFormat("en-IN", {
        timeZone: "Asia/Kolkata",
        month: "short",
        day: "numeric",
    }).format(d);
}

/** yr1w H7: id of Home's alerts strip; the header inbox scrolls to it on Home. */
export const HOME_ATTENTION_ID = "home-attention";

/** yr1w H7: the header inbox on Home, where the strip already lists every item. */
export function onPageInboxText(count: number): string {
    return count === 1 ? "1 item needs you. It's on this page." : `${count} items need you. They're on this page.`;
}
