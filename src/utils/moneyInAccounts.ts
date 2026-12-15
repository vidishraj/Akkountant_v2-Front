// ak-0ziu (ak-bfc3): the Transactions hero leads with the money currently in
// the accounts: /accountBalances total_balance with its as_of, the same
// source and rules as the Accounts card (utils/accountGroups):
// - the BE total verbatim, ONLY when every (non-excluded) asset balance is
//   known; otherwise "—" with how many are known and why. Never a partial sum.
// - excluded forex accounts are named, not counted.
// - liabilities (cards, loans) are not part of it.

import {balanceReasonText, groupAccounts, isExcluded} from "./accountGroups.ts";
import {excludedNotes} from "./netWorthView.ts";
import {formatLedgerDay} from "./wireDate.ts";
import type {AccountBalancesResponse} from "./interfaces.ts";

export interface MoneyInAccountsView {
    /** INR total, or null → "—". */
    value: number | null;
    /** "as of Sun, Dec 14, 2026" / "2 of 5 accounts known · No statement yet" … */
    note: string;
    /** Excluded accounts, e.g. "HDFC Regalia excluded: no statement". */
    excluded: string[];
}

/** A balance, not a flow: no "+"; an overdrawn total reads "−₹X". "—" when unknown. */
export function balanceText(v: number | null, format: (n: number) => string): string {
    if (v === null) return "—";
    return `${v < 0 ? "−" : ""}₹${format(Math.abs(v))}`;
}

export function moneyInAccountsView(
    res: AccountBalancesResponse | null | undefined,
    formatDay: (iso: string | null) => string | null = formatLedgerDay,
): MoneyInAccountsView | null {
    if (!res || typeof res !== "object" || !Array.isArray(res.accounts)) return null;
    const g = groupAccounts(res);
    const t = g.total;
    const excluded = excludedNotes(res.excluded);
    if (t.count === 0) return {value: null, note: "No accounts yet · they appear after a statement import", excluded};
    if (t.value === null) {
        const reasons = Array.from(new Set(
            res.accounts
                .filter((a) => !a.is_liability && !isExcluded(a) && (typeof a.balance !== "number" || !Number.isFinite(a.balance)))
                .map((a) => balanceReasonText(a.reason)),
        ));
        const known = `${t.known} of ${t.count} ${t.count === 1 ? "account" : "accounts"} known`;
        return {value: null, note: [known, ...reasons].join(" · "), excluded};
    }
    const day = t.asOf ? formatDay(t.asOf) ?? t.asOf : null;
    return {
        value: t.value,
        note: day ? `as of ${day}` : "latest statement of each account (dates differ)",
        excluded,
    };
}
