// ak-r4p7 / ak-phvh: the Transactions hero "Net · in − out" read like net
// worth (the Overseer saw a lifetime ~63L and took it as his net). It is the
// net CASH FLOW (money in minus money out) over the active period; it is not
// a balance. Label it so, with the period, and point to Home's net worth.

import {dayLabel} from "./freelanceDashboardView.ts";

/** "all time" / "1 Apr 2026 – 31 Mar 2027" / "since 1 Apr 2026" / "until 31 Mar 2027". */
export function netFlowPeriod(startDate: string | null | undefined, endDate: string | null | undefined): string {
    const a = dayLabel(startDate);
    const b = dayLabel(endDate);
    if (a && b) return `${a} – ${b}`;
    if (a) return `since ${a}`;
    if (b) return `until ${b}`;
    return "all time";
}

/** Hero label: "Net cash flow · all time". */
export function netFlowLabel(startDate: string | null | undefined, endDate: string | null | undefined): string {
    return `Net cash flow · ${netFlowPeriod(startDate, endDate)}`;
}

export const NET_FLOW_HINT = "Money in minus money out for this period. Not a balance or your net worth.";

/**
 * ak-0ziu: period of the in/out tiles. The month filter reads as the month
 * ("December 2026"); otherwise the date range (see netFlowPeriod).
 */
export function periodLabel(month: string | null | undefined, startDate: string | null | undefined, endDate: string | null | undefined): string {
    if (month && month.trim()) return month.replace(/,\s*/, " ");
    return netFlowPeriod(startDate, endDate);
}

/**
 * ak-0ziu: the Transactions default period, this month (local calendar,
 * i.e. IST for the Overseer). `month` matches the Month select's option text
 * ("December, 2026", as utils/util getLast5Months builds it).
 */
export function thisMonthFilter(now: Date = new Date()): {month: string; startDate: string; endDate: string} {
    const y = now.getFullYear();
    const m = now.getMonth();
    const pad = (n: number) => String(n).padStart(2, "0");
    const last = new Date(y, m + 1, 0).getDate();
    const monthName = new Date(y, m, 1).toLocaleString("default", {month: "long"});
    return {month: `${monthName}, ${y}`, startDate: `${y}-${pad(m + 1)}-01`, endDate: `${y}-${pad(m + 1)}-${pad(last)}`};
}
