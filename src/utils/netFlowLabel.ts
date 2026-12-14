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
