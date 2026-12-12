// ak-eke8 (BE ak-iicj): invoice counts from the server, over EVERY invoice.
//
// The dashboard, the Freelance overdue badge and the CA "FY summary" PDF used
// to count `recentInvoices`, which the BE caps at the 5 newest, so they were
// understated (audit ak-5pas P0-2). The BE now sends:
//   invoiceStatusCounts: {draft, sent, paid, overdue, partially_paid}  (all time)
//   fyInvoiceSummary: {fyStart, fyEnd, count, byStatus: {same keys}}  (current
//     Indian FY in IST, by issue date, both ends inclusive)
// Readers return null when the field is missing or malformed (an older BE):
// callers then show "—" / "unavailable", never a count from the 5 recent rows.

export interface StatusCounts {
    draft: number;
    sent: number;
    paid: number;
    overdue: number;
    partially_paid: number;
    /** Sum of the five. */
    total: number;
}

export interface FySummary {
    fyStart: string; // YYYY-04-01
    fyEnd: string;   // YYYY-03-31
    count: number;
    byStatus: StatusCounts;
}

const KEYS = ["draft", "sent", "paid", "overdue", "partially_paid"] as const;

const isCount = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v) && v >= 0;
const ymd = /^\d{4}-\d{2}-\d{2}$/;

export function readStatusCounts(raw: unknown): StatusCounts | null {
    if (!raw || typeof raw !== "object") return null;
    const o = raw as Record<string, unknown>;
    if (!KEYS.every((k) => isCount(o[k]))) return null;
    const c = Object.fromEntries(KEYS.map((k) => [k, o[k] as number])) as Omit<StatusCounts, "total">;
    return {...c, total: KEYS.reduce((s, k) => s + c[k], 0)};
}

export function readFySummary(raw: unknown): FySummary | null {
    if (!raw || typeof raw !== "object") return null;
    const o = raw as Record<string, unknown>;
    const byStatus = readStatusCounts(o.byStatus);
    if (!byStatus || !isCount(o.count)) return null;
    if (typeof o.fyStart !== "string" || !ymd.test(o.fyStart)) return null;
    if (typeof o.fyEnd !== "string" || !ymd.test(o.fyEnd)) return null;
    return {fyStart: o.fyStart, fyEnd: o.fyEnd, count: o.count, byStatus};
}

/** Issued and not yet settled or overdue: sent + part-paid (drafts are not issued). */
export function pendingCount(c: StatusCounts): number {
    return c.sent + c.partially_paid;
}

/** "FY 2026-27" from the BE fyStart. */
export function fyLabelFrom(s: FySummary): string {
    const y = Number(s.fyStart.slice(0, 4));
    return `FY ${y}-${String(y + 1).slice(2)}`;
}
