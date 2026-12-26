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

/**
 * ak-2bns (BE ak-qhtj): the Home FY tile's ▲/▼ comes from the server's
 * fyToDateYoy, verbatim. Two BE generations send it:
 * - basis "received_in_window" (1315700 on 758a840): payments received in
 *   each window, whatever FY the invoice is from. The Overseer's ONE basis:
 *   the headline is fyToDateYoy.earnings, labelled "received", and the
 *   monthly average derives from it (homeFyReceived).
 * - anything else (c1b3aa8 "received_by_cutoff": received by each cut-off,
 *   on invoices issued in that window, a different figure): the headline
 *   stays fyEarnings, labelled "paid", with the old tooltip.
 * The FE never computes the change (the 12-month earningsByMonth list can't
 * reach last FY).
 */
export interface FyYoyView {
    /** BE changePct (2dp), or null when there is no prior base → "—". */
    pct: number | null;
    /** ISO YYYY-MM-DD window bounds, as sent. */
    fyStart: string;
    cutoff: string;
    priorFyStart: string;
    priorCutoff: string;
    /** Received this FY to date / in last FY's window (INR); null = unknown. */
    earnings: number | null;
    priorEarnings: number | null;
    /** BE basis value as sent (null when absent); see RECEIVED_IN_WINDOW. */
    basis: string | null;
    /** BE footnote, shown when not null. */
    note: string | null;
    /**
     * Why pct is null (review m1): "no_prior" = nothing received in last FY's
     * window (priorEarnings 0); "unknown_total" = a total is unknown (earnings
     * or priorEarnings null: an unconverted invoice); null = pct is a number,
     * or the BE gave no reason.
     */
    noComparison: "no_prior" | "unknown_total" | null;
}

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;
const isoDay = (v: unknown): string | null => (typeof v === "string" && ISO_DAY.test(v) ? v : null);

/**
 * Reads fyToDateYoy. null (hide the comparison) when it is absent or not the
 * contract shape: an older BE, or the BE omitted it on error. Never falls back
 * to a client-side estimate.
 */
export function readFyToDateYoy(raw: unknown): FyYoyView | null {
    if (!raw || typeof raw !== "object") return null;
    const r = raw as Record<string, unknown>;
    const fyStart = isoDay(r.fyStart), cutoff = isoDay(r.cutoff);
    const priorFyStart = isoDay(r.priorFyStart), priorCutoff = isoDay(r.priorCutoff);
    if (!fyStart || !cutoff || !priorFyStart || !priorCutoff) return null;
    const pct = typeof r.changePct === "number" && Number.isFinite(r.changePct) ? r.changePct : null;
    const note = typeof r.note === "string" && r.note.trim() ? r.note.trim() : null;
    const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
    const earnings = num(r.earnings), prior = num(r.priorEarnings);
    const noComparison = pct !== null ? null
        : earnings === null || prior === null ? "unknown_total"
        : prior === 0 ? "no_prior" : null;
    const basis = typeof r.basis === "string" ? r.basis : null;
    return {pct, fyStart, cutoff, priorFyStart, priorCutoff, earnings, priorEarnings: prior, basis, note, noComparison};
}

/** The fyToDateYoy basis whose earnings are "received this FY to date, whatever FY the invoice is from". */
export const RECEIVED_IN_WINDOW = "received_in_window";
const isReceivedInWindow = (yoy: FyYoyView | null): boolean => yoy?.basis === RECEIVED_IN_WINDOW;

/** Calendar months from fyStart's month to cutoff's month, both included (≥ 1), or null. */
export function monthsElapsedInclusive(fyStart: string, cutoff: string): number | null {
    const [sy, sm] = fyStart.split("-").map(Number);
    const [cy, cm] = cutoff.split("-").map(Number);
    const n = (cy - sy) * 12 + (cm - sm) + 1;
    return Number.isFinite(n) && n >= 1 ? n : null;
}

/**
 * The Home FY tile (Overseer, ak-2bns; review m1/m2). With the
 * received_in_window basis: headline = fyToDateYoy.earnings (null → "—"),
 * labelled "received"; monthly average = that / months elapsed incl. this
 * month. Otherwise (older BE or another basis): headline = fyEarnings,
 * labelled "paid", and the caller keeps its earningsByMonth average, labelled
 * by invoice month (`received` false, `monthlyAvg` null).
 */
export function homeFyReceived(yoy: FyYoyView | null, fyEarnings: unknown): {value: number | null; label: string; received: boolean; monthlyAvg: number | null} {
    if (yoy && isReceivedInWindow(yoy)) {
        const months = monthsElapsedInclusive(yoy.fyStart, yoy.cutoff);
        const avg = yoy.earnings !== null && months !== null ? Math.round((yoy.earnings / months) * 100) / 100 : null;
        return {value: yoy.earnings, label: "Freelance received · this FY", received: true, monthlyAvg: avg};
    }
    const v = typeof fyEarnings === "number" && Number.isFinite(fyEarnings) ? fyEarnings : null;
    return {value: v, label: "Freelance paid · this FY", received: false, monthlyAvg: null};
}

/**
 * The Freelance dashboard's earnings tile (ak-38wg; Overseer: the FY headline
 * is money received). BE bases, measured at 34607d08: fyEarnings and
 * earningsByMonth both sum the payments on invoices ISSUED in the window
 * (get_earnings_in_inr filters Invoice.issue_date), so neither is "received
 * this FY". Only fyToDateYoy with the received_in_window basis is.
 * - This FY: the same figure as Home (homeFyReceived). Received → labelled
 *   received, average from it, no invoice-month trend beside it. Otherwise
 *   fyEarnings (the BE's own total; the month sum only when it's missing),
 *   labelled by invoice date.
 * - All time: totalEarnings (every payment; the basis doesn't matter).
 * - Any other range: the earningsByMonth sum, labelled by invoice month.
 */
export interface DashboardEarningsTile {
    label: string;
    value: number | null;
    /** Value is a lower bound (the range starts before the BE's months). */
    partial: boolean;
    monthlyAvg: number | null;
    /** Text after the average, e.g. " (incl. this month)". */
    avgNote: string;
    /** The invoice-month trend chip only sits beside an invoice-month figure. */
    showTrend: boolean;
}

export function dashboardEarningsTile(a: {
    preset: string;
    suffix: string;
    allTime: boolean;
    yoy: FyYoyView | null;
    fyEarnings: unknown;
    totalEarnings: number;
    rangeSum: number;
    rangeMonthlyAvg: number | null;
    rangePartial: boolean;
}): DashboardEarningsTile {
    if (a.allTime) {
        return {label: `Paid earnings · ${a.suffix}`, value: a.totalEarnings, partial: false, monthlyAvg: a.rangeMonthlyAvg, avgNote: "", showTrend: true};
    }
    if (a.preset === "currentFY") {
        const fy = homeFyReceived(a.yoy, a.fyEarnings);
        if (fy.received) {
            return {label: `Received · ${a.suffix}`, value: fy.value, partial: false, monthlyAvg: fy.monthlyAvg, avgNote: " (incl. this month)", showTrend: false};
        }
        const fromBe = fy.value !== null;
        return {
            label: `Paid earnings · ${a.suffix} · by invoice date`,
            value: fromBe ? fy.value : a.rangeSum,
            partial: fromBe ? false : a.rangePartial,
            monthlyAvg: a.rangeMonthlyAvg,
            avgNote: "",
            showTrend: true,
        };
    }
    return {label: `Paid earnings · ${a.suffix} · by invoice month`, value: a.rangeSum, partial: a.rangePartial, monthlyAvg: a.rangeMonthlyAvg, avgNote: "", showTrend: true};
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** "2026-04-01" → "1 Apr 2026" (string math: no timezone shift). */
export const isoDayLabel = (iso: string): string => {
    const [y, m, d] = iso.split("-").map(Number);
    return `${d} ${MONTHS[m - 1]} ${y}`;
};

/** Below this |%| the change reads as flat: "0%", no arrow, no colour (review n1). */
export const YOY_FLAT = 0.05;

/** "gain" / "loss" colour the arrow; "flat" and "none" stay neutral. */
export function yoyTone(pct: number | null): "gain" | "loss" | "flat" | "none" {
    if (pct === null) return "none";
    if (Math.abs(pct) < YOY_FLAT) return "flat";
    return pct > 0 ? "gain" : "loss";
}

/** "▲ 12%" / "▼ 3.4%" / "0%" / "—". Whole % from 10 up, one decimal below (so 0.4% isn't "0%"). */
export function yoyText(pct: number | null): string {
    if (pct === null) return "—";
    const a = Math.abs(pct);
    if (a < YOY_FLAT) return "0%";
    const n = a >= 10 ? String(Math.round(a)) : String(Math.round(a * 10) / 10);
    return `${pct >= 0 ? "▲" : "▼"} ${n}%`;
}

const inr = (n: number | null): string => (n === null ? "—" : `₹${n.toLocaleString("en-IN", {maximumFractionDigits: 2})}`);

/** Tooltip: the exact windows and the basis. With received_in_window it
 *  also names both totals; `fmt` formats them (Home passes its
 *  Hide-amounts-aware formatter); null → "—". Any other basis keeps the old
 *  wording, which describes that BE's figure. */
export function yoyTitle(v: FyYoyView, fmt: (n: number | null) => string = inr): string {
    const base = isReceivedInWindow(v)
        ? `Received ${fmt(v.earnings)} (${isoDayLabel(v.fyStart)} to ${isoDayLabel(v.cutoff)}) vs ${fmt(v.priorEarnings)} (${isoDayLabel(v.priorFyStart)} to ${isoDayLabel(v.priorCutoff)}): payments received in each window, whatever FY the invoice is from`
        : `Received ${isoDayLabel(v.fyStart)} to ${isoDayLabel(v.cutoff)} vs ${isoDayLabel(v.priorFyStart)} to ${isoDayLabel(v.priorCutoff)} (payments received by each cut-off, on invoices issued in that window)`;
    if (v.pct !== null) return base;
    if (v.noComparison === "unknown_total") return `${base}. No comparison: a total is unknown (an invoice couldn't be converted to INR).`;
    if (v.noComparison === "no_prior") return `${base}. No comparison: nothing received in last FY's window.`;
    return `${base}. No comparison available.`;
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
    // ak-hpnu: Number("") and Number(false) are 0; only a number or a
    // non-blank numeric string is a total, anything else is no BE total.
    const numeric = typeof r.total === "number" || (typeof r.total === "string" && r.total.trim() !== "");
    const total = r.total === null ? null : numeric ? Number(r.total) : NaN;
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
