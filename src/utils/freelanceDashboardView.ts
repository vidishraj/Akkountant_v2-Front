// ak-35q5: view helpers for the Freelance dashboard redesign
// (Freelance.dc.html › Freelance dashboard). Pure; no money math beyond
// shares/heights for drawing. All money values are consumed from the BE.

export type RangePreset = "currentFY" | "previousFY" | "thisMonth" | "last3Months" | "allTime" | "custom";

export const RANGE_PRESETS: {key: RangePreset; label: string}[] = [
    {key: "currentFY", label: "This FY"},
    {key: "previousFY", label: "Prev FY"},
    {key: "thisMonth", label: "This month"},
    {key: "last3Months", label: "3 months"},
    {key: "allTime", label: "All time"},
    {key: "custom", label: "Custom…"},
];

/** TZ-immune local YYYY-MM-DD. */
export const toLocalYmd = (d: Date): string =>
    `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

/** Indian FY (1 Apr – 31 Mar) containing `now`, shifted by `offset` years. */
export function fyBounds(now: Date, offset = 0): {start: Date; end: Date} {
    const y = (now.getMonth() >= 3 ? now.getFullYear() : now.getFullYear() - 1) + offset;
    return {start: new Date(y, 3, 1), end: new Date(y + 1, 2, 31)};
}

/**
 * Date range for a preset; null = no bounds (All time). "custom" returns
 * null too: the caller keeps whatever dates the user picked.
 * Ranges never run past today.
 */
export function rangeForPreset(preset: RangePreset, now: Date): {start: string; end: string} | null {
    const today = toLocalYmd(now);
    switch (preset) {
        case "thisMonth":
            return {start: toLocalYmd(new Date(now.getFullYear(), now.getMonth(), 1)), end: today};
        case "last3Months":
            return {start: toLocalYmd(new Date(now.getFullYear(), now.getMonth() - 3, 1)), end: today};
        case "currentFY": {
            const fy = fyBounds(now, 0);
            return {start: toLocalYmd(fy.start), end: toLocalYmd(fy.end > now ? now : fy.end)};
        }
        case "previousFY": {
            const fy = fyBounds(now, -1);
            return {start: toLocalYmd(fy.start), end: toLocalYmd(fy.end)};
        }
        default:
            return null;
    }
}

const ymdRe = /^(\d{4})-(\d{2})-(\d{2})/;
const MON_SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const MON_LONG = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/** "1 Apr 2026" from a YYYY-MM-DD(…) string, without a TZ shift. */
export function dayLabel(ymd: string | null | undefined): string | null {
    const m = ymd ? ymdRe.exec(ymd) : null;
    if (!m) return null;
    const mi = Number(m[2]) - 1;
    if (mi < 0 || mi > 11) return null;
    return `${Number(m[3])} ${MON_SHORT[mi]} ${m[1]}`;
}

/** "1 Apr 2026 – 24 Nov 2026"; "" when either end is missing/invalid. */
export function rangeLabel(start: string, end: string): string {
    const a = dayLabel(start);
    const b = dayLabel(end);
    return a && b ? `${a} – ${b}` : "";
}

/** "Sep 2026" (table date) from YYYY-MM-DD; the raw value if unparseable. */
export function monthYearLabel(ymd: string | null | undefined): string {
    const m = ymd ? ymdRe.exec(ymd) : null;
    if (!m) return ymd || "—";
    const mi = Number(m[2]) - 1;
    return mi >= 0 && mi <= 11 ? `${MON_SHORT[mi]} ${m[1]}` : ymd || "—";
}

/** "September 2026" (overdue card "issued …"). */
export function longMonthYearLabel(ymd: string | null | undefined): string | null {
    const m = ymd ? ymdRe.exec(ymd) : null;
    if (!m) return null;
    const mi = Number(m[2]) - 1;
    return mi >= 0 && mi <= 11 ? `${MON_LONG[mi]} ${m[1]}` : null;
}

// ── Monthly bars ───────────────────────────────────────────────────────────

export interface MonthBar {
    month: string;          // YYYY-MM
    label: string;          // "Sep" (or "Sep '26" when the span crosses years)
    value: number | null;   // null = BE emitted no entry for that month
    heightPct: number;      // 0..100 of the tallest bar
    showLabel: boolean;
}

const monthKeyIndex = (k: string): number | null => {
    const m = /^(\d{4})-(\d{2})$/.exec(k);
    if (!m) return null;
    const mi = Number(m[2]) - 1;
    return mi >= 0 && mi <= 11 ? Number(m[1]) * 12 + mi : null;
};

const keyFromIndex = (i: number): string => `${Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, "0")}`;

/**
 * One bar per calendar month across the span. The span is the selected range
 * (YYYY-MM-DD bounds) when given, else the first..last month with data. A
 * month the BE didn't emit is a gap (value null, no bar), never a guessed 0.
 * Labels thin out past 12 bars.
 */
export function monthBars(
    points: {month: string; earnings: number}[],
    startYmd?: string,
    endYmd?: string,
): MonthBar[] {
    const byIdx = new Map<number, number>();
    for (const p of points) {
        const i = monthKeyIndex(p.month);
        if (i !== null && Number.isFinite(p.earnings)) byIdx.set(i, (byIdx.get(i) ?? 0) + p.earnings);
    }
    const sIdx = startYmd ? monthKeyIndex(startYmd.slice(0, 7)) : null;
    const eIdx = endYmd ? monthKeyIndex(endYmd.slice(0, 7)) : null;
    const keys = [...byIdx.keys()].sort((a, b) => a - b);
    const from = sIdx ?? keys[0];
    const to = eIdx ?? keys[keys.length - 1];
    if (from === undefined || to === undefined || to < from || to - from > 240) return [];
    const max = Math.max(0, ...[...byIdx.entries()].filter(([i]) => i >= from && i <= to).map(([, v]) => v));
    const n = to - from + 1;
    const crossesYear = Math.floor(from / 12) !== Math.floor(to / 12) && n > 12;
    const stride = n > 24 ? Math.ceil(n / 12) : n > 12 ? 2 : 1;
    const out: MonthBar[] = [];
    for (let i = from; i <= to; i++) {
        const v = byIdx.has(i) ? (byIdx.get(i) as number) : null;
        const mon = MON_SHORT[i % 12];
        out.push({
            month: keyFromIndex(i),
            label: crossesYear ? `${mon} '${String(Math.floor(i / 12)).slice(2)}` : mon,
            value: v,
            heightPct: v !== null && max > 0 ? Math.max(0, (v / max) * 100) : 0,
            showLabel: (i - from) % stride === 0,
        });
    }
    return out;
}

// ── Client distribution ────────────────────────────────────────────────────

export interface ClientShare {
    name: string;
    earnings: number;
    pct: number;       // share of the listed total, 0..100
    widthPct: number;  // bar width relative to the largest share (design)
}

/** Positive earners only, largest first. Shares of the listed total. */
export function clientShares(clients: {client: string; earnings: number}[] | null | undefined): ClientShare[] {
    const rows = (clients ?? [])
        .filter((c) => Number.isFinite(c.earnings) && c.earnings > 0)
        .sort((a, b) => b.earnings - a.earnings);
    const total = rows.reduce((s, c) => s + c.earnings, 0);
    if (total <= 0) return [];
    const top = rows[0].earnings;
    return rows.map((c) => ({
        name: c.client,
        earnings: c.earnings,
        pct: (c.earnings / total) * 100,
        widthPct: (c.earnings / top) * 100,
    }));
}

/** "30%" — whole percent; "<1%" for a non-zero share that rounds to 0. */
export function pctLabel(pct: number): string {
    if (!Number.isFinite(pct)) return "—";
    const r = Math.round(pct);
    return r === 0 && pct > 0 ? "<1%" : `${r}%`;
}

// ── Invoice status pill (design STY / LBL) ─────────────────────────────────

export type PillTone = "paid" | "overdue" | "pending";

export function statusPill(status: string | null | undefined): {tone: PillTone; label: string} {
    if (status === "paid") return {tone: "paid", label: "PAID"};
    if (status === "overdue") return {tone: "overdue", label: "OVERDUE"};
    return {tone: "pending", label: "PENDING"};
}

// ── Export (ak-mm8r) ───────────────────────────────────────────────────────

/** Invoices issued within [from, to] (YYYY-MM-DD, inclusive). String compare: TZ-immune. */
export function invoicesInRange<T extends {issueDate?: string | null}>(invoices: T[], from: string, to: string): T[] {
    return invoices.filter((inv) => {
        const d = (inv.issueDate || "").slice(0, 10);
        return d !== "" && d >= from && d <= to;
    });
}

// ── Customers (ak-mm8r) ────────────────────────────────────────────────────

/**
 * Customer's share of ALL paid earnings, 0..100, or null when unknown
 * (no/zero/invalid total). Both inputs are BE get_earnings_in_inr values.
 */
export function shareOfPaid(customerEarnings: number, totalPaid: number | null | undefined): number | null {
    if (totalPaid === null || totalPaid === undefined || !Number.isFinite(totalPaid) || totalPaid <= 0) return null;
    if (!Number.isFinite(customerEarnings) || customerEarnings < 0) return null;
    return Math.min(100, (customerEarnings / totalPaid) * 100);
}

/** Up to two initials from a display name ("Movo AI, Inc." → "MA"). */
export function initials(name: string | null | undefined): string {
    const words = (name || "").replace(/[^\p{L}\p{N}\s]/gu, " ").split(/\s+/).filter(Boolean);
    return words.slice(0, 2).map((w) => w[0]).join("").toUpperCase() || "?";
}

/** Invoice-level pill (design STY/LBL): PAID / OVERDUE / SENT / PARTIAL / DRAFT. */
export type InvoicePillTone = "paid" | "overdue" | "sent" | "partial" | "draft";

export function invoiceStatusPill(status: string | null | undefined): {tone: InvoicePillTone; label: string} {
    switch (status) {
        case "paid": return {tone: "paid", label: "PAID"};
        case "overdue": return {tone: "overdue", label: "OVERDUE"};
        case "sent": return {tone: "sent", label: "SENT"};
        case "partially_paid": return {tone: "partial", label: "PARTIAL"};
        default: return {tone: "draft", label: (status || "draft").replace(/_/g, " ").toUpperCase()};
    }
}

/**
 * ak-alg5 H11: Home's recent-activity badge for an invoice: its own label per
 * status (was PENDING for draft / partially paid). Colour by meaning: paid =
 * gain, overdue = loss, awaiting money (sent / partial / pending) = warn,
 * draft = neutral. Colours are passed in so the page keeps its tokens.
 */
export function homeInvoiceBadge(
    status: string | null | undefined,
    c: {gain: string; loss: string; warn: string; neutral: string},
): {label: string; color: string} {
    if (status === "pending") return {label: "PENDING", color: c.warn};
    const pill = invoiceStatusPill(status);
    const color = pill.tone === "paid" ? c.gain : pill.tone === "overdue" ? c.loss : pill.tone === "draft" ? c.neutral : c.warn;
    return {label: pill.label, color};
}

// ── Data coverage (ak-jd7i, review MAJOR) ──────────────────────────────────
// The BE dashboard sends paid earnings for the last DASHBOARD_MONTHS months
// only (dashboardService months_back=12). A range that starts earlier would
// be silently understated, so the UI must say so.
export const DASHBOARD_MONTHS = 12;

/** True when [startYmd…] reaches before the months the BE sends. */
export function rangeExceedsData(startYmd: string, now: Date, months: number = DASHBOARD_MONTHS): boolean {
    const m = /^(\d{4})-(\d{2})/.exec(startYmd || "");
    if (!m) return false;
    const startIdx = Number(m[1]) * 12 + (Number(m[2]) - 1);
    const earliest = now.getFullYear() * 12 + now.getMonth() - (months - 1);
    return startIdx < earliest;
}
