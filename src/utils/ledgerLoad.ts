// ak-h28x: what the Transactions page may show while /fetchTransactions is
// in flight or after it failed. The filter context starts at credits = debits
// = net = 0 and transactionCount = 0, so rendering it before a load lands (or
// after one fails) reads as a real "₹0.00 in, ₹0.00 out, 0 rows" month.

import {periodLabel} from "./netFlowLabel.ts";

export type LedgerFetch ="loading" | "ready" | "failed";

export interface LedgerView {
    /** Totals, net and row count are real figures for the current filters. */
    totalsKnown: boolean;
    /** What the ledger body shows. */
    body: "loading" | "failed" | "rows";
    /** A reload is running over figures already on screen. */
    busy: boolean;
}

/**
 * `everLoaded` = a load succeeded since the page mounted. A reload (page,
 * sort, filters) keeps the figures from that load on screen, marked busy,
 * rather than blanking on every page turn. A failure always drops them: the
 * filters may already have changed, so the old figures could be for a
 * different scope.
 */
export function ledgerView(fetch: LedgerFetch, everLoaded: boolean): LedgerView {
    if (fetch === "failed") return {totalsKnown: false, body: "failed", busy: false};
    if (fetch === "loading" && !everLoaded) return {totalsKnown: false, body: "loading", busy: true};
    return {totalsKnown: true, body: "rows", busy: fetch === "loading"};
}

/** Shown in place of a total or count that is not known. */
export const UNKNOWN_FIGURE = "—";

/** The filters a ledger load was made with (a subset of the filter context). */
export interface LedgerScopeInput {
    month?: string | null;
    startDate?: string | null;
    endDate?: string | null;
    source?: string | null;
    searchTerm?: string | null;
    bank?: string | null;
}

/** How the totals are labelled: the period, the scope line, the double-count caution. */
export interface LedgerScope {
    period: string;
    scopeLabel: string;
    mayDoubleCount: boolean;
}

export function ledgerScope(f: LedgerScopeInput): LedgerScope {
    const period = periodLabel(f.month, f.startDate, f.endDate);
    // ak-f5vf: names the active scope so the totals are never ambiguous.
    const sourceScope = f.source === "statement" ? " · statements only" : f.source === "email" ? " · emails only" : "";
    return {
        period,
        // ak-0ziu: the period is always named (this month by default).
        scopeLabel: `${f.searchTerm || f.bank ? "Filtered view" : "All accounts"} · ${period}${sourceScope}`,
        // ak-61kk: under source "All" the BE sums statement and email-alert rows.
        mayDoubleCount: f.source === "all",
    };
}

/**
 * ak-h28x (m2): the label that goes over the totals. Figures on screen are
 * labelled with the filters of the load that produced them, not the filters
 * being edited or loaded now (the filter row updates the context ~500ms
 * before the fetch starts, and the old figures stay up while it runs).
 * Figures not known → the current filters (what is loading).
 */
export function shownScope(totalsKnown: boolean, loaded: LedgerScope | null, current: LedgerScope): LedgerScope {
    return totalsKnown && loaded ? loaded : current;
}
