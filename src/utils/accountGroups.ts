// ak-ops3 (BE ak-qzro GET /accountBalances): group accounts for the Accounts
// card. The Overseer's ask: see the REAL bank balance, i.e. the savings
// account plus the sweep deposits parked under it (BOI SB + "BOI Sweep
// Deposits"). So a child account (parent_account_id) is shown under its
// parent, and the group carries a subtotal.
//
// Accounting rules:
// - The card's overall totals are the BE's total_balance / total_liabilities,
//   verbatim, but ONLY when complete. Per the ak-qzro 2bdc6b5 contract a
//   total is null when any balance in its set is null; the FE also checks
//   the rows itself (an older BE summed only the known ones). Incomplete →
//   the card shows "—", never a partial figure as "the" balance (review M1).
//   total_complete is NOT used per total: it is false if EITHER set is
//   incomplete, so it would blank the bank total over one unknown card.
// - The only FE sum is a group subtotal (parent + its children), added in
//   integer paise from exactly the balances shown. It is null ("—") when any
//   member's balance is unknown, or when the members' as_of dates differ, so
//   two different days are never added together (review m1).
// - Liabilities (cards, loans) are listed apart and never netted in.

import {excludedReasonText} from "./netWorthView.ts";
import type {AccountBalance, AccountBalancesResponse} from "./interfaces.ts";

export type SubtotalIssue = "unknown_balance" | "dates_differ";

export interface AccountGroup {
    account: AccountBalance;
    children: AccountBalance[];
    /** parent + children in rupees; null when it can't be stated (see issue). Only for groups with children. */
    subtotal: number | null;
    /** The shared as_of of every member, when they all agree. */
    subtotalAsOf: string | null;
    /** Why subtotal is null (groups with children only). */
    subtotalIssue: SubtotalIssue | null;
}

export interface TotalState {
    /** The BE total when complete, else null (render "—"). */
    value: number | null;
    complete: boolean;
    /** Accounts in this set with a known balance / all accounts in the set. */
    known: number;
    count: number;
    /** BE as_of shared by every balance in the set (assets only), when complete. */
    asOf: string | null;
}

export interface GroupedAccounts {
    assets: AccountGroup[];
    liabilities: AccountBalance[];
    total: TotalState;
    owed: TotalState;
    /** Any deposit whose latest printed-closing check failed. */
    mismatches: AccountBalance[];
}

const toPaise = (n: number): number => Math.round(n * 100);

const num = (v: unknown): number | null =>
    typeof v === "number" && Number.isFinite(v) ? v : null;

/** ak-r4p7 (BE ak-lbze2): the BE left this account out of its totals. */
export const isExcluded = (a: Pick<AccountBalance, "excluded_reason">): boolean =>
    typeof a.excluded_reason === "string" && a.excluded_reason.length > 0;

function subtotalOf(all: AccountBalance[]): Pick<AccountGroup, "subtotal" | "subtotalAsOf" | "subtotalIssue"> {
    // Excluded accounts are listed but never summed (same as the BE totals).
    const members = all.filter((a) => !isExcluded(a));
    let paise = 0;
    for (const a of members) {
        const b = num(a.balance);
        if (b === null) return {subtotal: null, subtotalAsOf: null, subtotalIssue: "unknown_balance"};
        paise += toPaise(b);
    }
    // ak-r4p7 (BE ak-lbze2): a never-used account is 0 with no date; it doesn't
    // take part in the shared-date test (BE does the same for its as_of).
    const dated = members.filter((a) => a.basis !== "never_used");
    const dates = new Set(dated.map((a) => a.as_of ?? ""));
    if (dated.length === 0) return {subtotal: paise / 100, subtotalAsOf: null, subtotalIssue: null};
    if (dates.size !== 1 || dates.has("")) {
        return {subtotal: null, subtotalAsOf: null, subtotalIssue: "dates_differ"};
    }
    return {subtotal: paise / 100, subtotalAsOf: dated[0].as_of, subtotalIssue: null};
}

function totalState(list: AccountBalance[], beTotal: unknown, beAsOf?: unknown): TotalState {
    const known = list.filter((a) => num(a.balance) !== null).length;
    const value = num(beTotal);
    // Complete only if every account in the set has a balance and the BE sent a number.
    const complete = known === list.length && value !== null;
    const asOf = complete && typeof beAsOf === "string" && beAsOf ? beAsOf : null;
    return {value: complete ? value : null, complete, known, count: list.length, asOf};
}

export function groupAccounts(res: AccountBalancesResponse | null | undefined): GroupedAccounts {
    const accounts = Array.isArray(res?.accounts) ? res!.accounts : [];
    const assets = accounts.filter((a) => !a.is_liability);
    const liabilities = accounts.filter((a) => a.is_liability);
    const hasParent = (a: AccountBalance) =>
        a.parent_account_id !== null && a.parent_account_id !== undefined && a.parent_account_id !== a.account_id;
    // Top level = assets with no (listed) parent. A child nests only under a
    // TOP-LEVEL asset (one level deep); anything else stays top-level, so no
    // account is ever hidden (e.g. a grandchild or a missing parent).
    const assetIds = new Set(assets.map((a) => a.account_id));
    const topIds = new Set(assets.filter((a) => !hasParent(a) || !assetIds.has(a.parent_account_id as number)).map((a) => a.account_id));
    const isNested = (a: AccountBalance) => hasParent(a) && topIds.has(a.parent_account_id as number);

    const groups: AccountGroup[] = assets
        .filter((a) => !isNested(a))
        .map((parent) => {
            const children = assets.filter((c) => isNested(c) && c.parent_account_id === parent.account_id);
            return children.length
                ? {account: parent, children, ...subtotalOf([parent, ...children])}
                : {account: parent, children, subtotal: null, subtotalAsOf: null, subtotalIssue: null};
        });

    return {
        assets: groups,
        liabilities,
        // ak-r4p7: excluded accounts don't count toward "N of M known".
        total: totalState(assets.filter((a) => !isExcluded(a)), res?.total_balance, res?.as_of),
        owed: totalState(liabilities.filter((a) => !isExcluded(a)), res?.total_liabilities),
        mismatches: accounts.filter((a) => a.check?.ok === false),
    };
}

// ── ak-r4p7: one row's amount + subtitle (BE ak-lbze2) ─────────────────────

/** Short text for why a balance is unknown (BE `reason`). */
export function balanceReasonText(reason: string | null | undefined): string {
    switch (reason) {
        case "no_statement": return "No statement yet";
        case "no_total_due": return "Statement has no total due";
        case "no_balance": return "No balance on the statement";
        case "unexpected_sign": return "Balance sign looks wrong";
        case "no_convention": return "Sign convention unknown";
        case "non_inr": return "Not in INR";
        case "unverified_statement": return "Statement not verified yet";
        default: return "Balance unknown";
    }
}

/**
 * ak-kcfd: "Newer statement (to 12 Dec 2026) not verified yet" when the BE
 * skipped a newer unverified statement; null otherwise. Only the date is
 * shown: the row's balance stays the verified one and `unverified_balance`
 * is never displayed.
 */
export function newerUnverifiedText(
    a: Pick<AccountBalance, "newer_unverified_as_of">,
    formatDay: (iso: string | null) => string | null,
): string | null {
    const iso = typeof a.newer_unverified_as_of === "string" ? a.newer_unverified_as_of.trim() : "";
    if (!iso) return null;
    const day = formatDay(iso) ?? iso;
    return `Newer statement (to ${day}) not verified yet`;
}

export interface AccountAmountView {
    /** Magnitude to show, or null → "—". */
    value: number | null;
    /** " in credit" for a liability below zero (a card the bank owes you on). */
    suffix: string;
    unknown: boolean;
    /** "≈ " prefix: an INR value converted from a foreign currency at today's rate. */
    prefix: string;
}

/** A forex row the BE converted to INR (balance = INR at today's rate). */
export function isConvertedForex(a: Pick<AccountBalance, "native_currency" | "native_balance" | "balance">): boolean {
    return typeof a.native_currency === "string" && a.native_currency !== "" && a.native_currency !== "INR"
        && num(a.native_balance) !== null && num(a.balance) !== null;
}

/**
 * A row's INR amount is approximate ("≈"): a converted forex balance, or any
 * balance carried on an excluded (forex) row, which is never exact INR.
 */
export function isApproxRow(a: Pick<AccountBalance, "native_currency" | "native_balance" | "balance" | "excluded_reason">): boolean {
    return isConvertedForex(a) || (isExcluded(a) && num(a.balance) !== null);
}

/**
 * Amount for a row or the owed total. Liabilities are the amount OWED
 * (positive): a negative one is shown as its magnitude "in credit", never
 * as "₹-X". Assets are shown as they come (an overdrawn account stays signed).
 */
export function amountView(balance: number | null | undefined, isLiability: boolean, approx = false): AccountAmountView {
    const b = num(balance);
    const prefix = approx ? "≈ " : "";
    if (b === null) return {value: null, suffix: "", unknown: true, prefix: ""};
    if (isLiability && b < 0) return {value: Math.abs(b), suffix: " in credit", unknown: false, prefix};
    return {value: b, suffix: "", unknown: false, prefix};
}

/**
 * Subtitle date/status part: "never used", the reason, or the as-of wording.
 * `hidden` (hide amounts) drops the native forex amount: "USD · at today's rate".
 */
export function accountStatusText(a: AccountBalance, formatDay: (iso: string | null) => string | null, hidden = false): string {
    if (isExcluded(a)) return `excluded: ${excludedReasonText(a.excluded_reason)}`;
    if (a.basis === "never_used") return "never used";
    if (isConvertedForex(a)) {
        if (hidden) return `${a.native_currency} · at today's rate`;
        const n = Math.abs(a.native_balance as number).toLocaleString("en-US", {minimumFractionDigits: 2, maximumFractionDigits: 2});
        return `${a.native_currency} ${n} at today's rate`;
    }
    if (num(a.balance) === null) return balanceReasonText(a.reason);
    const day = formatDay(a.as_of);
    if (!day) return "";
    if (a.basis === "derived_sweeps") return `as of ${day} · from sweeps`;
    if (a.basis === "card_total_due") return `total due · statement ${day}`;
    return `as of ${day}`;
}
