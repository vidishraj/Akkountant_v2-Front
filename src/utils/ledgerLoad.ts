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

/* ── ak-86w4 (audit ak-fkqi F5): response shapes ──────────────────────────
 * A 200 whose body is not the expected shape (an error envelope, {} from a
 * proxy) used to be dispatched as-is: `results` undefined crashed the page
 * in render, and missing sums rendered "₹NaN" as if it were a figure. Both
 * readers return null for anything malformed, and the caller treats null as
 * a failed load (the "—" + Retry state), never as zero.
 */

/** A finite amount or count; numeric strings are accepted, nothing else. */
function figure(v: unknown): number | null {
    if (typeof v === "number") return Number.isFinite(v) ? v : null;
    if (typeof v === "string" && v.trim() !== "" && Number.isFinite(Number(v))) return Number(v);
    return null;
}

export interface LedgerPage<Row> {
    rows: Row[];
    inSum: number;
    outSum: number;
    net: number;
    totalCount: number;
}

/** /fetchTransactions → the page, or null when any figure the page shows is missing. */
export function readLedgerPage<Row = unknown>(raw: unknown): LedgerPage<Row> | null {
    if (!raw || typeof raw !== "object") return null;
    const o = raw as Record<string, unknown>;
    if (!Array.isArray(o.results)) return null;
    const inSum = figure(o.in_sum);
    const outSum = figure(o.out_sum);
    const net = figure(o.net);
    const totalCount = figure(o.total_count);
    if (inSum === null || outSum === null || net === null || totalCount === null || totalCount < 0) return null;
    return {rows: o.results as Row[], inSum, outSum, net, totalCount};
}

export interface FileDetailsPage<Row> {
    rows: Row[];
    totalCount: number;
    /** The BE capped a bank-filtered scan: the scan cap (0 when unknown); null = complete. */
    scanCap: number | null;
}

/** /getFileDetails → the page, or null when the list or its count is missing. */
export function readFileDetailsPage<Row = unknown>(raw: unknown): FileDetailsPage<Row> | null {
    if (!raw || typeof raw !== "object") return null;
    const o = raw as Record<string, unknown>;
    if (!Array.isArray(o.results)) return null;
    const totalCount = figure(o.total_count);
    if (totalCount === null || totalCount < 0) return null;
    return {
        rows: o.results as Row[],
        totalCount,
        scanCap: o.truncated === true ? (figure(o.scan_cap) ?? 0) : null,
    };
}

/**
 * The line under the Transactions/Statements toggle. While the first load is
 * in flight it said "— rows across 0 accounts"; with no accounts yet it said
 * "0 rows across 0 accounts".
 */
export function ledgerRowsLine(rowCount: number | null, accountCount: number): string {
    if (rowCount === null) return "Loading rows…";
    const rows = `${rowCount.toLocaleString("en-IN")} ${rowCount === 1 ? "row" : "rows"}`;
    if (accountCount === 0) return rows;
    return `${rows} across ${accountCount} ${accountCount === 1 ? "account" : "accounts"}`;
}
