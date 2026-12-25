// ak-3qom: Home "Today" portfolio day change.
//
// Was deriveDayChange in pages/Home/Home.tsx. Bug (audit ak-94hv P0-4): it
// skipped any holdings list that was empty, and the MSN context only loads the
// list of the asset page last visited, so after visiting just Stocks Home
// showed the STOCKS day change as the portfolio's "Today". A not-loaded list
// is not an empty portfolio.
//
// Rule now ("unknown, not flat", §23#3): the total is known only when EVERY
// MSN list (mf / stocks / nps) has actually been loaded (an empty loaded list
// counts as zero), at least one row exists, and every row's day change is
// known. Anything else → unknown, rendered "—". Sums in integer paise.

import type {MSNListResponse} from "./interfaces.ts";
import {getRowDayChangeAmount} from "./holdings.ts";
import {MSN_SUMMARY_KEYS, type SummaryStatus} from "./portfolioTotals.ts";
import {portfolioDayChange} from "./serverInvestments.ts";

export type MsnListKey = (typeof MSN_SUMMARY_KEYS)[number];

/** A list that has loaded (possibly []), or null while loading / after a failure. */
export type LoadedLists = Partial<Record<MsnListKey, MSNListResponse[] | null>>;

export interface DayChange {
    dayChange: number;
    dayChangeKnown: boolean;
}

export function aggregateDayChange(
    lists: LoadedLists,
    rowAmount: (row: MSNListResponse) => number | null = getRowDayChangeAmount,
): DayChange {
    let paise = 0;
    let rows = 0;
    for (const k of MSN_SUMMARY_KEYS) {
        const list = lists[k];
        if (!Array.isArray(list)) return {dayChange: 0, dayChangeKnown: false};
        for (const row of list) {
            rows += 1;
            const amt = rowAmount(row);
            if (amt === null || !Number.isFinite(amt)) return {dayChange: 0, dayChangeKnown: false};
            paise += Math.round(amt * 100);
        }
    }
    if (rows === 0) return {dayChange: 0, dayChangeKnown: false};
    return {dayChange: paise / 100, dayChangeKnown: true};
}

/**
 * ak-alg5 H8: Home's "Today". The BE summaries carry the day change (ak-54l6:
 * dayChangeAmount / dayChangeKnown), so use their sum (the same
 * portfolioDayChange as the Investments landing and the Digest) once all three
 * MSN summaries have loaded. The per-row sum over the holdings lists stays only
 * as the fallback for an older BE without those fields.
 */
export function homeDayChange(
    status: Partial<Record<MsnListKey, SummaryStatus>>,
    summaries: Partial<Record<MsnListKey, unknown>>,
    lists: LoadedLists,
    rowAmount: (row: MSNListResponse) => number | null = getRowDayChangeAmount,
): DayChange & {source: "server" | "rows"} {
    const loaded = MSN_SUMMARY_KEYS.every((k) => status[k] === "loaded" || status[k] === "stale");
    if (loaded) {
        const s = portfolioDayChange(MSN_SUMMARY_KEYS.map((k) => summaries[k]));
        if (s.present) {
            return s.known && s.amount !== null
                ? {dayChange: s.amount, dayChangeKnown: true, source: "server"}
                : {dayChange: 0, dayChangeKnown: false, source: "server"};
        }
    }
    return {...aggregateDayChange(lists, rowAmount), source: "rows"};
}
