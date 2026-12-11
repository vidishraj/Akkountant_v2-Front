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

function subtotalOf(members: AccountBalance[]): Pick<AccountGroup, "subtotal" | "subtotalAsOf" | "subtotalIssue"> {
    let paise = 0;
    for (const a of members) {
        const b = num(a.balance);
        if (b === null) return {subtotal: null, subtotalAsOf: null, subtotalIssue: "unknown_balance"};
        paise += toPaise(b);
    }
    const dates = new Set(members.map((a) => a.as_of ?? ""));
    if (dates.size !== 1 || dates.has("")) {
        return {subtotal: null, subtotalAsOf: null, subtotalIssue: "dates_differ"};
    }
    return {subtotal: paise / 100, subtotalAsOf: members[0].as_of, subtotalIssue: null};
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
        total: totalState(assets, res?.total_balance, res?.as_of),
        owed: totalState(liabilities, res?.total_liabilities),
        mismatches: accounts.filter((a) => a.check?.ok === false),
    };
}
