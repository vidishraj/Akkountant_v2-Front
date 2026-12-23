/**
 * ak-71dv: IST calendar-day keys (`YYYY-MM-DD`) for the Wealth Digest, which
 * the server keys by the IST day it ran for.
 *
 * `date.toISOString().slice(0, 10)` is the UTC day: from 00:00 to 05:30 IST
 * it is still yesterday, so a list built from it starts a day late (Past
 * digests lost "today" in that window). The day is read in Asia/Kolkata
 * instead; stepping back N days is plain calendar arithmetic on the key
 * (IST has no DST, so every IST day is 24h and the result is exact).
 */

const IST_PARTS = new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
});

/** The IST calendar day of `at` as `YYYY-MM-DD`. */
export function istDayKey(at: Date = new Date()): string {
    const parts = IST_PARTS.formatToParts(at);
    const get = (type: string): string => parts.find((p) => p.type === type)?.value ?? "";
    return `${get("year")}-${get("month")}-${get("day")}`;
}

/** `key` moved by `days` calendar days (negative = earlier). */
export function shiftDayKey(key: string, days: number): string {
    const [y, m, d] = key.split("-").map(Number);
    return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

/** The last `count` IST days, newest first, starting with today in IST. */
export function recentIstDays(count: number, at: Date = new Date()): string[] {
    const today = istDayKey(at);
    const out: string[] = [];
    for (let i = 0; i < count; i++) out.push(shiftDayKey(today, -i));
    return out;
}
