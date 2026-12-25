// ak-glom (BE ak-lg69 v1.2): what the Home net-worth card and review hub show.
//
// Accounting rules (same as /accountBalances and the Accounts card):
// - Net worth is the BE's net_worth, verbatim, ONLY when the BE says it is
//   complete, sends a finite number, and every part is known. Otherwise the
//   headline is "—" and the card lists why (from each part's `reasons`); a
//   partial sum is never shown as net worth.
// - Liabilities are an amount OWED (positive = owed). A NEGATIVE total means
//   the cards are in credit: shown as "In credit ₹X", never "Owed −₹X". The
//   date shown is the card statement's (lead, 2026-12-12).
// - The FE never adds or subtracts anything here; values are magnitudes with
//   a label that carries the direction.
// - ak-0ziu (BE ak-bfc3): the headline is the BE `headline`, the figure the
//   user's setting selects: "assets" (bank + investments; loans and card dues
//   NOT subtracted, the default) or "after_liabilities". Its value is null
//   whenever it is incomplete. An older BE without `headline` → net_worth,
//   labelled "after loans and card dues".

import type {NetWorthBasis, NetWorthHeadline, NetWorthReason, NetWorthResponse, ReviewCountsResponse} from "./interfaces.ts";
import {formatLedgerDay} from "./wireDate.ts";

export interface NetWorthPartView {
    key: "accounts" | "investments" | "liabilities";
    label: string;
    /** Magnitude to show, or null → "—". */
    value: number | null;
    note: string | null;
}

export interface NetWorthView {
    /** Signed net worth (may be negative), or null → "—". */
    netWorth: number | null;
    /** ak-0ziu: which figure this is. */
    basis: NetWorthBasis;
    /** "Bank + investments · loans and card dues not subtracted" / "Bank + investments − loans and card dues". */
    basisText: string;
    asOf: string | null;
    parts: NetWorthPartView[];
    /** Human reasons the headline is "—" (empty when complete). */
    missing: string[];
}

const finite = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

const TYPE_LABELS: Record<string, string> = {
    Stocks: "Stocks", Mutual_Funds: "Mutual funds", NPS: "NPS", EPF: "EPF", PF: "PPF", Gold: "Gold",
};
const typeLabel = (t: string): string => TYPE_LABELS[t] ?? t.replace(/_/g, " ");

/** v1.2 closed reason set → plain words, per part. */
function reasonText(part: "accounts" | "liabilities", r: NetWorthReason, missing: number): string {
    const what = part === "accounts"
        ? plural(missing || 1, "account", "accounts")
        : plural(missing || 1, "card / loan", "cards / loans");
    switch (r) {
        case "no_balance": return `${what} without a balance`;
        case "no_statement": return `${what} without a statement yet`;
        case "no_total_due": return `${what} without a total due`;
        case "unexpected_sign": return `${what} with an unexpected sign`;
        case "no_convention": return `${what} with an unknown sign convention`;
        case "non_inr": return `${what} not in INR`;
        case "unverified_statement": return `${what} with only unverified statements`;
        default: return `${what} incomplete`;
    }
}

/** ak-r4p7 (BE ak-lbze2): why an account is excluded from the totals. */
export function excludedReasonText(reason: string | null | undefined): string {
    switch (reason) {
        case "no_statement": return "no statement";
        case "no_balance": return "no balance";
        case "non_inr_no_rate": return "no exchange rate";
        default: return "not counted";
    }
}

/** "HDFC Regalia excluded: no statement" per excluded account. */
export function excludedNotes(list: unknown): string[] {
    if (!Array.isArray(list)) return [];
    return list
        .filter((e): e is {label?: unknown; reason?: unknown} => !!e && typeof e === "object")
        .map((e) => `${typeof e.label === "string" && e.label.trim() ? e.label.trim() : "An account"} excluded: ${excludedReasonText(typeof e.reason === "string" ? e.reason : null)}`);
}

function partReasons(part: "accounts" | "liabilities", p: {reasons?: NetWorthReason[]; missing: number}): string[] {
    const rs = Array.isArray(p.reasons) ? p.reasons : [];
    if (rs.length) return rs.map((r) => reasonText(part, r, p.missing));
    return [p.missing > 0 ? reasonText(part, "no_balance", p.missing)
        : part === "accounts" ? "Account balances incomplete" : "Liabilities incomplete"];
}

export interface NetWorthViewOptions {
    /** Hide amounts on (review m2): no Owed / In credit wording (it reveals direction). */
    hidden?: boolean;
}

const day = (iso: string | null | undefined): string | null => (iso ? formatLedgerDay(iso) ?? iso : null);

/** ak-0ziu: the BE headline when well-formed, else null (older BE). */
export function readHeadline(raw: unknown): NetWorthHeadline | null {
    if (!raw || typeof raw !== "object") return null;
    const h = raw as Record<string, unknown>;
    if (h.basis !== "assets" && h.basis !== "after_liabilities") return null;
    if (typeof h.complete !== "boolean") return null;
    return {
        basis: h.basis,
        complete: h.complete,
        value: finite(h.value),
        oldest_as_of: typeof h.oldest_as_of === "string" && h.oldest_as_of ? h.oldest_as_of : null,
    };
}

export const BASIS_TEXT: Record<NetWorthBasis, string> = {
    assets: "Bank + investments · loans and card dues not subtracted",
    after_liabilities: "Bank + investments − loans and card dues",
};

export function netWorthView(res: NetWorthResponse | null | undefined, opts: NetWorthViewOptions = {}): NetWorthView | null {
    if (!res || typeof res !== "object" || !res.accounts || !res.liabilities || !res.investments) return null;
    const {accounts, liabilities, investments} = res;
    const missing: string[] = [];

    const accVal = accounts.complete ? finite(accounts.total) : null;
    const accWhy = accVal === null ? partReasons("accounts", accounts) : [];
    missing.push(...accWhy);

    const invVal = investments.complete ? finite(investments.total) : null;
    let invWhy: string[] = [];
    if (invVal === null) {
        const types = Array.isArray(investments.unpriced_types) ? investments.unpriced_types : [];
        invWhy = [types.length
            ? `${types.map(typeLabel).join(", ")} unpriced`
            : investments.missing > 0
                ? `${plural(investments.missing, "asset type", "asset types")} unpriced`
                : "Investments incomplete"];
        missing.push(...invWhy);
    }

    const owed = liabilities.complete ? finite(liabilities.total) : null;
    const liaWhy = owed === null ? partReasons("liabilities", liabilities) : [];
    missing.push(...liaWhy);

    // ak-0ziu: the figure the setting selects (older BE: net_worth, after liabilities).
    const headline = readHeadline(res.headline);
    const basis: NetWorthBasis = headline?.basis ?? "after_liabilities";
    const netWorth = headline
        ? (headline.complete ? headline.value : null)
        : (res.complete ? finite(res.net_worth) : null);
    const headlineAsOf = headline ? headline.oldest_as_of : res.oldest_as_of;
    // Defensive: the BE said complete but a part it depends on is unknown →
    // don't trust it. Liabilities only matter when they are subtracted.
    const consistent = netWorth !== null && accVal !== null && invVal !== null
        && (basis === "assets" || owed !== null);
    // Liabilities never block an assets-basis figure, so they aren't "missing".
    const blocking = basis === "assets" ? [...accWhy, ...invWhy] : missing;
    const notSubtracted = basis === "assets" ? " · not subtracted" : "";

    // m3: dates read as the ledger does ("Sun, Nov 15, 2026").
    const stmtDate = liabilities.as_of ? ` · statement ${day(liabilities.as_of)}` : "";
    const invNote = invVal === null ? invWhy[0]
        : investments.stale && investments.as_of ? `prices as of ${day(investments.as_of)} (stale) · F&O P&L not included`
            : "current value · F&O P&L not included";

    return {
        netWorth: consistent ? netWorth : null,
        basis,
        basisText: BASIS_TEXT[basis],
        asOf: consistent ? headlineAsOf : null,
        parts: [
            {key: "accounts", label: "Bank & deposits", value: accVal,
                // ak-r4p7: excluded forex accounts are named, never silently dropped.
                note: [accVal === null ? accWhy.join(" · ") : plural(accounts.count, "account", "accounts"),
                    ...excludedNotes(accounts.excluded)].join(" · ")},
            {key: "investments", label: "Investments", value: invVal, note: invNote},
            opts.hidden
                ? {key: "liabilities", label: "Cards & loans", value: owed === null ? null : Math.abs(owed),
                    note: (owed === null ? liaWhy.join(" · ") : liabilities.count === 0 ? "none" : `${plural(liabilities.count, "account", "accounts")}${stmtDate}`) + notSubtracted}
                : owed !== null && owed < 0
                ? {key: "liabilities", label: "In credit (cards)", value: Math.abs(owed),
                    note: `cards hold a credit balance${stmtDate}${notSubtracted}`}
                : {key: "liabilities", label: "Owed (cards, loans)", value: owed,
                    note: (owed === null ? liaWhy.join(" · ")
                        : liabilities.count === 0 ? "none" : `${plural(liabilities.count, "account", "accounts")}${stmtDate}`) + notSubtracted},
        ],
        missing: consistent ? [] : (blocking.length ? blocking : ["Not every part is known yet"]),
    };
}

// ── review hub ──────────────────────────────────────────────────────────

export interface ReviewItemView {
    key: string;
    /** null = that count failed to load. */
    count: number | null;
    label: string;
    /** null = nothing to open in the app (e.g. a server-side fix); render as plain text. */
    href: string | null;
}

/** key → [singular, plural, where to go]. Unknown keys still show, generically.
 * m5: each points at the screen that resolves it (deep links consumed by Transactions). */
const TRANSFER_REVIEW_HREF = "/transactions?review=transfers";
const STATEMENTS_HREF = "/transactions?statements=attention";
const REVIEW_LABELS: Record<string, [string, string, string | null]> = {
    // ak-1bkb (BE ak-syjw): the server's AI sign-in expired; fixed by running
    // 'claude login' on the server, not in the app, so there's no link.
    ai_sign_in_needed: ["AI assistant sign-in expired on the server", "AI assistant sign-in expired on the server", null],
    transfer_pairs_suggested: ["transfer pair to confirm", "transfer pairs to confirm", TRANSFER_REVIEW_HREF],
    statement_emails_needing_attention: ["statement email needs attention", "statement emails need attention", STATEMENTS_HREF],
    statement_emails_aged_out: ["failed statement email past the retry window", "failed statement emails past the retry window", STATEMENTS_HREF],
    statement_lines_needing_review: ["statement line needs review", "statement lines need review", STATEMENTS_HREF],
    statements_mismatched: ["statement doesn't reconcile", "statements don't reconcile", STATEMENTS_HREF],
    untagged_spends_30d: ["untagged spend (30 days)", "untagged spends (30 days)", "/transactions"],
};

export interface ReviewHubView {
    items: ReviewItemView[];
    /** Sum of the known counts. */
    total: number;
    /** false → at least one count failed: show the total as "N+". */
    complete: boolean;
}

export function reviewItemsView(res: ReviewCountsResponse | null | undefined): ReviewHubView | null {
    if (!res || !Array.isArray(res.items)) return null;
    const label = (key: string, count: number | null) => {
        const [one, many, href] = REVIEW_LABELS[key] ?? [key.replace(/_/g, " "), key.replace(/_/g, " "), "/home"];
        return {label: count === 1 ? one : many, href};
    };
    const items: ReviewItemView[] = [];
    let complete = res.complete !== false;
    for (const i of res.items) {
        if (!i || typeof i.key !== "string") continue;
        if (i.count === null || i.count === undefined) {
            complete = false;
            items.push({key: i.key, count: null, ...label(i.key, null)});
        } else if (Number.isInteger(i.count) && i.count > 0) {
            items.push({key: i.key, count: i.count, ...label(i.key, i.count)});
        }
    }
    const total = items.reduce((n, i) => n + (i.count ?? 0), 0);
    return {items, total, complete};
}
