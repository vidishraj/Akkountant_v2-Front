// ak-4msw: calendar dates as the BE actually sends them.
//
// The BE stores naive IST wall-clock datetimes (DateTimeUtil
// .convert_to_sql_datetime → "%Y-%m-%d %H:%M:%S") and Flask's default JSON
// provider serialises them with http_date(), which treats naive values as
// UTC. So prod rows arrive as e.g. "Thu, 01 Oct 2026 23:30:00 GMT" where the
// "GMT" label is WRONG — 23:30 is IST wall time. Converting that to any
// timezone shifts late-evening rows to the next day (the old ledger
// formatter did exactly that in IST browsers). The calendar day must be read
// straight from the string's day / month / year fields.

export interface CalendarParts {
    y: number;
    m: number; // 1-12
    d: number;
}

const MONTHS: Record<string, number> = {
    jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6,
    jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12,
};

function valid(y: number, m: number, d: number): CalendarParts | null {
    if (!Number.isInteger(y) || m < 1 || m > 12 || d < 1 || d > 31) return null;
    const t = new Date(Date.UTC(y, m - 1, d));
    return t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === d ? {y, m, d} : null;
}

/**
 * Calendar day of a BE date value, read from its fields (never via a
 * timezone conversion). Accepts:
 * - RFC-1123 / HTTP-date: "Thu, 01 Oct 2026 23:30:00 GMT" (prod ledger rows)
 * - ISO date / naive datetime: "2026-10-01", "2026-10-01 23:30:00", "2026-10-01T23:30"
 * - Day-first: "01-10-2026", "1/10/2026"
 * null for anything else (callers show "—" rather than a wrong day).
 */
export function wireCalendarParts(value: string | null | undefined): CalendarParts | null {
    if (!value) return null;
    const v = value.trim();
    let m = /^(?:[A-Za-z]{3},\s*)?(\d{1,2})\s+([A-Za-z]{3})[a-z]*\s+(\d{4})(?:\s|$)/.exec(v);
    if (m) {
        const mon = MONTHS[m[2].toLowerCase()];
        return mon ? valid(+m[3], mon, +m[1]) : null;
    }
    m = /^(\d{4})-(\d{2})-(\d{2})(?:$|[ T])/.exec(v);
    if (m) return valid(+m[1], +m[2], +m[3]);
    m = /^(\d{1,2})[-/](\d{1,2})[-/](\d{4})$/.exec(v);
    if (m) return valid(+m[3], +m[2], +m[1]);
    return null;
}

const LEDGER_FMT = new Intl.DateTimeFormat("en-US", {
    weekday: "short", month: "short", day: "numeric", year: "numeric", timeZone: "UTC",
});

/** Design ledger date "Thu, Oct 1, 2026"; null when the value isn't a date. */
export function formatLedgerDay(value: string | null | undefined): string | null {
    const p = wireCalendarParts(value);
    return p ? LEDGER_FMT.format(new Date(Date.UTC(p.y, p.m - 1, p.d))) : null;
}

const MONTHS_SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** Current calendar year in IST (the ledger's dates are IST calendar days). */
export const istYear = (now: Date = new Date()): number =>
    new Date(now.getTime() + 330 * 60_000).getUTCFullYear();

/**
 * ak-mpps: compact ledger date for phones, "1 Oct" this year or "1 Oct 2025"
 * otherwise; null when the value isn't a date. Calendar parts only (no TZ
 * shift), like formatLedgerDay.
 */
export function formatLedgerDayShort(value: string | null | undefined, currentYear: number = istYear()): string | null {
    const p = wireCalendarParts(value);
    if (!p) return null;
    const base = `${p.d} ${MONTHS_SHORT[p.m - 1]}`;
    return p.y === currentYear ? base : `${base} ${p.y}`;
}
