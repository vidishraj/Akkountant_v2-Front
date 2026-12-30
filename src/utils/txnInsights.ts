/**
 * ak-xf9o (FE pair of ak-2jsl): GET /transactions/insights — real Spend by
 * category (the user's own categories over the same rows as Out) and the
 * recurring-debit detector. The FE only reads and lays out what the BE sums;
 * it never re-adds amounts.
 *
 * A malformed body is a failed load (no partial / invented figures). A 404 is
 * an older BE without the endpoint: the page keeps the labelled Sample cards.
 */
import {formatLedgerDayShort} from "./wireDate.ts";

export interface SpendGroup {
    key: string;
    label: string;
    amount: number;
    count: number;
    sharePct: number;
}

export interface SpendByCategory {
    dateFrom: string;
    dateTo: string;
    total: number;
    count: number;
    groups: SpendGroup[];
}

export type Cadence = "weekly" | "monthly" | "quarterly" | "yearly";

export interface RecurringSeries {
    id: string;
    label: string;
    cadence: Cadence;
    typicalAmount: number;
    lastAmount: number;
    lastDate: string;
    nextExpected: string;
    occurrences: number;
    amountVaries: boolean;
    category: string | null;
}

export interface TxnInsights {
    spend: SpendByCategory;
    recurring: RecurringSeries[];
}

const CADENCES: readonly Cadence[] = ["weekly", "monthly", "quarterly", "yearly"];
const CADENCE_LABEL: Record<Cadence, string> = {
    weekly: "Weekly",
    monthly: "Monthly",
    quarterly: "Quarterly",
    yearly: "Yearly",
};

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const isNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const isStr = (v: unknown): v is string => typeof v === "string";

function readGroup(raw: unknown): SpendGroup | null {
    if (!isObj(raw)) return null;
    const {key, label, amount, count, sharePct} = raw;
    if (!isStr(key) || !isNum(amount) || amount < 0 || !isNum(count) || !isNum(sharePct)) return null;
    return {key, label: isStr(label) ? label : "", amount, count, sharePct};
}

function readSeries(raw: unknown): RecurringSeries | null {
    if (!isObj(raw)) return null;
    const {id, label, cadence, typicalAmount, lastAmount, lastDate, nextExpected, occurrences, amountVaries, category} = raw;
    if (!isStr(id) || id === "" || !isStr(label) || !CADENCES.includes(cadence as Cadence)) return null;
    if (!isNum(typicalAmount) || !isNum(lastAmount) || !isStr(lastDate) || !isStr(nextExpected) || !isNum(occurrences)) return null;
    return {
        id, label, cadence: cadence as Cadence, typicalAmount, lastAmount, lastDate, nextExpected, occurrences,
        amountVaries: amountVaries === true,
        category: isStr(category) && category.trim() !== "" ? category : null,
    };
}

/** The 200 body → insights, or null when any part is malformed. */
export function readInsights(raw: unknown): TxnInsights | null {
    if (!isObj(raw) || !isObj(raw.spendByCategory) || !isObj(raw.recurring)) return null;
    const s = raw.spendByCategory;
    if (!isStr(s.dateFrom) || !isStr(s.dateTo) || !isNum(s.total) || !isNum(s.count) || !Array.isArray(s.groups)) return null;
    const groups = s.groups.map(readGroup);
    if (groups.some((g) => g === null)) return null;
    const series = raw.recurring.series;
    if (!Array.isArray(series)) return null;
    const recurring = series.map(readSeries);
    if (recurring.some((r) => r === null)) return null;
    return {
        spend: {dateFrom: s.dateFrom, dateTo: s.dateTo, total: s.total, count: s.count, groups: groups as SpendGroup[]},
        recurring: recurring as RecurringSeries[],
    };
}

/** "loading" until the first answer; "unsupported" = 404 (older BE). */
export type InsightsPhase = "loading" | "ready" | "unsupported" | "error";

export function insightsFailurePhase(error: unknown): InsightsPhase {
    const status = (error as {response?: {status?: number}})?.response?.status;
    return status === 404 ? "unsupported" : "error";
}

export function groupLabel(g: SpendGroup): string {
    if (g.label.trim() !== "") return g.label;
    if (g.key === "__none__") return "Uncategorised";
    if (g.key === "__other__") return "Other";
    return g.key;
}

export interface CategoryBar {
    key: string;
    label: string;
    amount: number;
    sharePct: number;
    /** Bar width, relative to the largest group (design: min 3%). */
    width: string;
}

/** Design: each bar is scaled to the largest group, never under 3%. */
export function categoryBars(spend: SpendByCategory): CategoryBar[] {
    const max = Math.max(0, ...spend.groups.map((g) => g.amount));
    if (!(max > 0)) return [];
    return spend.groups
        .filter((g) => g.amount > 0)
        .map((g) => ({
            key: g.key,
            label: groupLabel(g),
            amount: g.amount,
            sharePct: g.sharePct,
            width: `${Math.max(3, Math.min(100, (g.amount / max) * 100)).toFixed(1)}%`,
        }));
}

export const cadenceLabel = (c: Cadence): string => CADENCE_LABEL[c];

/** "Monthly · next 5 Jan" (no date when the wire date is unreadable). */
export function recurringMeta(s: RecurringSeries, currentYear?: number): string {
    const next = formatLedgerDayShort(s.nextExpected, currentYear);
    return next ? `${cadenceLabel(s.cadence)} · next ${next}` : cadenceLabel(s.cadence);
}

/**
 * The typical charge; "≈" when the amounts vary (utility bills). Hidden
 * amounts → the page mask (no figure, no "≈" hint about variability).
 */
export function recurringAmountText(s: RecurringSeries, hidden: boolean, mask: string, fmt: (v: number) => string): string {
    if (hidden) return mask;
    return `${s.amountVaries ? "≈ " : ""}₹${fmt(s.typicalAmount)}`;
}

/** Category amount for the card; the page mask while amounts are hidden. */
export function categoryAmountText(amount: number, hidden: boolean, mask: string, fmt: (v: number) => string): string {
    return hidden ? mask : `₹${fmt(amount)}`;
}

/** The per-row series id (absent on an older BE, null when not recurring). */
export function rowSeriesId(txn: {recurring_series_id?: unknown}): string | null {
    const id = txn.recurring_series_id;
    return isStr(id) && id !== "" ? id : null;
}

/** Row icon tooltip: "Recurring · Monthly" when the series is active and known. */
export function rowRecurringTitle(id: string, series: readonly RecurringSeries[]): string {
    const s = series.find((x) => x.id === id);
    return s ? `Recurring · ${cadenceLabel(s.cadence)}` : "Recurring";
}

/** How many recurring rows the rail card lists before "+N more". */
export const RECURRING_CARD_MAX = 5;
