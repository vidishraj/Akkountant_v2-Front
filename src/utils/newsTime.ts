// ak-woby (ak-yr1w W3): Digest news timestamps arrive as raw ISO
// ("2026-12-25T02:48:25.848Z"). Show "25 Dec, 8:18 am" in IST (the year
// only when it isn't the current one). Anything that isn't an ISO date
// ("2 hours ago") is shown as sent.

const ISO = /^\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?)?$/;

export function formatNewsTime(ts: string | null | undefined, now: Date = new Date()): string {
    const raw = (ts ?? "").trim();
    if (!raw || !ISO.test(raw)) return raw;
    const d = new Date(raw);
    if (Number.isNaN(d.getTime())) return raw;
    const tz = "Asia/Kolkata";
    const year = (x: Date) => new Intl.DateTimeFormat("en-IN", {timeZone: tz, year: "numeric"}).format(x);
    const sameYear = year(d) === year(now);
    const hasTime = raw.length > 10;
    const date = new Intl.DateTimeFormat("en-IN", {
        timeZone: tz, day: "numeric", month: "short", ...(sameYear ? {} : {year: "numeric"}),
    }).format(d);
    if (!hasTime) return date;
    const time = new Intl.DateTimeFormat("en-IN", {timeZone: tz, hour: "numeric", minute: "2-digit", hour12: true})
        .format(d).replace(/\s?(am|pm)$/i, (m) => ` ${m.trim().toLowerCase()}`);
    return `${date}, ${time}`;
}

/**
 * ak-woby (ak-yr1w W8): an IST calendar day "2026-12-24" → "Thu, 24 Dec"
 * (the year only when it isn't the current one). Not a "YYYY-MM-DD" day → as sent.
 */
export function archiveDayLabel(day: string, now: Date = new Date()): string {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return day;
    const d = new Date(`${day}T00:00:00Z`);
    if (Number.isNaN(d.getTime())) return day;
    const thisYear = new Intl.DateTimeFormat("en-IN", {timeZone: "Asia/Kolkata", year: "numeric"}).format(now);
    const sameYear = day.slice(0, 4) === thisYear;
    return new Intl.DateTimeFormat("en-IN", {
        timeZone: "UTC", weekday: "short", day: "numeric", month: "short", ...(sameYear ? {} : {year: "numeric"}),
    }).format(d);
}
