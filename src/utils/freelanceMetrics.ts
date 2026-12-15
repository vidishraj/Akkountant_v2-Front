import {isMoneyMasked, MONEY_DIGITS_MASK} from "../components/WealthDigest/formatters.ts";
// ak-f9kg: freelance money metrics shared by the Freelance dashboard and the
// Home KPI tiles, so the two surfaces agree by construction. Pure.
//
// Both return null for "unknown"; callers render "—", never ₹0 for missing
// data (accounting rule: a wrong total is CRITICAL).

export interface MonthEarnings {
    month: string;    // "YYYY-MM"
    earnings: number; // paid, already in INR (BE-normalised)
}

export interface UnpaidRow {
    currency: string;
    /** ak-0wny: null = native remainder can't be netted (still unpaid money). */
    amount: number | null;
}

/**
 * Average paid earnings per month over the months in [startMonth, endMonth]
 * (inclusive, "YYYY-MM"; open bounds allowed). Same formula the dashboard's
 * "Monthly avg (N mo)" tile has always used: sum ÷ number of month rows in
 * range. null when there are no rows in range (unknown, not ₹0).
 * ak-f9kg r2: a month whose earnings aren't a number makes the average
 * unknown (it was read as 0, which pulled the average toward ₹0), and month
 * keys are compared as "YYYY-MM" even if the BE sends a full date.
 */
export function monthlyAverage(
    months: readonly MonthEarnings[] | null | undefined,
    startMonth?: string | null,
    endMonth?: string | null,
): number | null {
    if (!Array.isArray(months)) return null;
    const inRange = months.filter((m) => {
        const key = toMonth(m?.month);
        return key !== null && (!startMonth || key >= startMonth) && (!endMonth || key <= endMonth);
    });
    if (inRange.length === 0) return null;
    let total = 0;
    for (const m of inRange) {
        const v = earningsOf(m);
        if (v === null) return null;
        total += v;
    }
    return total / inRange.length;
}

/** A month row's paid INR, or null when it isn't a number (null/""/junk → unknown, never 0). */
function earningsOf(m: MonthEarnings): number | null {
    const raw = m?.earnings as unknown;
    if (raw === null || raw === undefined || raw === "") return null;
    const n = Number(raw);
    return Number.isFinite(n) ? n : null;
}

/** "YYYY-MM" of a "YYYY-MM-DD" (or Date-parsable) value, else null. */
export function toMonth(value: string | null | undefined): string | null {
    if (!value) return null;
    const m = /^(\d{4})-(\d{2})/.exec(value);
    return m ? `${m[1]}-${m[2]}` : null;
}

/**
 * Indian FY months ("YYYY-04" .. "YYYY+1-03") containing `today`, for when
 * the BE didn't send fyStart/fyEnd. Matches the dashboard's "This FY" preset.
 */
export function currentFyMonths(today: Date = new Date()): {start: string; end: string} {
    const y = today.getMonth() >= 3 ? today.getFullYear() : today.getFullYear() - 1;
    return {start: `${y}-04`, end: `${y + 1}-03`};
}

export interface RateInfo {
    rate: number;
    /** true when the rate is a built-in approximation, not a live quote. */
    approx: boolean;
}

export interface InrTotal {
    total: number;
    /** true when ANY row used an approximate (static) rate → label it "≈". */
    approx: boolean;
}

/**
 * Total owed across currencies, converted to INR with `rateToINR`.
 * - [] → {total: 0, approx: false} (genuinely nothing owed).
 * - rows missing (field absent / not a list) → null: unknown, never ₹0
 *   (ak-f9kg r2: Home read ₹0 when a payload lacked both this and the BE
 *   unpaidTotalInr).
 * - any row whose currency has NO rate → null (unknown). Never a silent 1:1,
 *   which would show $757.50 as ₹757.50.
 * - any row converted at an approximate rate → `approx: true`, so the UI
 *   shows "≈ ₹X · approx. rate" instead of presenting it as exact.
 */
export function unpaidTotalInINR(
    rows: readonly UnpaidRow[] | null | undefined,
    rateToINR: (currency: string) => RateInfo | null,
): InrTotal | null {
    if (!Array.isArray(rows)) return null;
    if (rows.length === 0) return {total: 0, approx: false};
    let total = 0;
    let approx = false;
    for (const r of rows) {
        // ak-0wny: a null native amount is UNKNOWN, never 0 (Number(null) is 0).
        if (r.amount === null || r.amount === undefined) return null;
        const amount = Number(r.amount);
        if (!Number.isFinite(amount)) return null;
        const info = rateToINR((r.currency || "INR").toUpperCase());
        if (info === null) return null;
        total += amount * info.rate;
        approx = approx || info.approx;
    }
    return {total, approx};
}

export interface FyDelta {
    /** % change, e.g. 14.2 for ▲ 14% (null-free: the whole result is null when unknown). */
    pct: number;
    /** Paid in this FY's completed months (INR). */
    current: number;
    /** Paid in the same months of the previous FY (INR). */
    prior: number;
    /** "YYYY-MM" bounds of the compared window in THIS FY (inclusive). */
    fromMonth: string;
    toMonth: string;
}

const shiftYear = (month: string, years: number): string => {
    const [y, m] = month.split("-");
    return `${Number(y) + years}-${m}`;
};

/**
 * ak-nann: basis for the Home "Freelance paid · this FY" ▲/▼ %.
 * Paid in THIS FY's COMPLETED months (FY start .. last month) vs paid in the
 * SAME months of the previous FY. The current, partial month is left out of
 * both sides so a half-finished month never reads as a drop.
 * null (hide the delta) when: no completed month yet (April), or the prior
 * window has no rows / sums to ≤ 0 (no base to compare against).
 */
export function fyToDateDelta(
    months: readonly MonthEarnings[] | null | undefined,
    today: Date = new Date(),
): FyDelta | null {
    if (!months || months.length === 0) return null;
    const fy = currentFyMonths(today);
    const last = new Date(today.getFullYear(), today.getMonth() - 1, 1);
    const toMonthStr = `${last.getFullYear()}-${String(last.getMonth() + 1).padStart(2, "0")}`;
    if (toMonthStr < fy.start) return null; // first FY month: nothing completed yet
    const sumIn = (from: string, to: string): {sum: number; rows: number} => {
        let sum = 0;
        let rows = 0;
        for (const m of months) {
            const key = toMonth(m?.month);
            if (key !== null && key >= from && key <= to) {
                const v = earningsOf(m);
                if (v === null) return {sum: Number.NaN, rows: 0};
                sum += v;
                rows += 1;
            }
        }
        return {sum, rows};
    };
    const cur = sumIn(fy.start, toMonthStr);
    const prev = sumIn(shiftYear(fy.start, -1), shiftYear(toMonthStr, -1));
    // A non-numeric month on either side → no delta (unknown, not a guess).
    if (!Number.isFinite(cur.sum) || prev.rows === 0 || prev.sum <= 0) return null;
    return {
        pct: ((cur.sum - prev.sum) / prev.sum) * 100,
        current: cur.sum,
        prior: prev.sum,
        fromMonth: fy.start,
        toMonth: toMonthStr,
    };
}

// ── ak-0wny: backend-authoritative unpaid INR ──────────────────────────────
// BE (ak-0wny) converts "unpaid by currency" itself and sends
// unpaidTotalInr {total|null, knownTotal, unconvertedCurrencies[],
// approximate, rateVintage, rateAsOf}. When present it is CONSUMED verbatim;
// the FE conversion above is only the fallback for an older payload.

export interface BeUnpaidTotal {
    total: number | null;
    knownTotal: number;
    unconvertedCurrencies: string[];
    approximate: boolean;
    rateVintage: string | null;
    rateAsOf: string | null;
}

export interface UnpaidView {
    /** null = unknown (some currency has no rate) → "—". */
    total: number | null;
    approx: boolean;
    /** Hint text for the "≈" / "—" title. */
    note: string | null;
    source: "backend" | "frontend";
}

/** Normalise BE unpaidTotalInr; undefined when the payload predates ak-0wny. */
export function readBeUnpaidTotal(raw: unknown): BeUnpaidTotal | undefined {
    if (!raw || typeof raw !== "object") return undefined;
    const r = raw as Record<string, unknown>;
    if (!("total" in r)) return undefined;
    const total = r.total === null ? null : Number(r.total);
    if (total !== null && !Number.isFinite(total)) return undefined;
    const known = Number(r.knownTotal);
    return {
        total,
        knownTotal: Number.isFinite(known) ? known : 0,
        unconvertedCurrencies: Array.isArray(r.unconvertedCurrencies)
            ? r.unconvertedCurrencies.filter((c): c is string => typeof c === "string")
            : [],
        approximate: r.approximate === true,
        rateVintage: typeof r.rateVintage === "string" ? r.rateVintage : null,
        rateAsOf: typeof r.rateAsOf === "string" ? r.rateAsOf : null,
    };
}

/** One view for the Unpaid Value card / Home tile: BE when sent, else FE fallback. */
export function unpaidView(be: BeUnpaidTotal | undefined, fe: InrTotal | null): UnpaidView {
    if (be) {
        if (be.total === null) {
            const cur = be.unconvertedCurrencies.join(", ");
            return {
                total: null,
                approx: false,
                note: `Unknown: no exchange rate for ${cur || "a currency"}` +
                    (be.knownTotal > 0 ? ` (the rest comes to ₹${isMoneyMasked() ? MONEY_DIGITS_MASK : be.knownTotal.toLocaleString("en-IN", {maximumFractionDigits: 2})})` : ""),
                source: "backend",
            };
        }
        return {
            total: be.total,
            approx: be.approximate,
            note: be.approximate
                ? `Approximate: fallback exchange rates${be.rateVintage ? ` (${be.rateVintage})` : ""}`
                : null,
            source: "backend",
        };
    }
    if (fe === null) {
        return {total: null, approx: false, note: "Unknown: an unpaid invoice's currency has no exchange rate", source: "frontend"};
    }
    return {
        total: fe.total,
        approx: fe.approx,
        note: fe.approx ? "Approximate: live exchange rates unavailable" : null,
        source: "frontend",
    };
}
