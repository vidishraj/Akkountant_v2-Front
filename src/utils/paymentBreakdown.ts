// ak-38wg (P1): the payment breakdown is a label → amount record on the wire
// (PaymentBreakdown), but it was edited in place with key={label}: every
// keystroke in a label remounted the row (focus lost), a rename moved the row,
// and typing a label that already existed silently overwrote that amount.
// The editor now works on rows with stable ids and writes the record back;
// a bad row is a validation error instead of a lost amount.
import type {PaymentBreakdown} from "./interfaces";

export interface BreakdownRow {
    id: string;
    label: string;
    amount: number;
}

let seq = 0;
const newId = (): string => `bd_${++seq}`;

/** Record → rows (record order), each with a fresh stable id. */
export function rowsFromBreakdown(b: PaymentBreakdown | null | undefined): BreakdownRow[] {
    return Object.entries(b || {}).map(([label, amount]) => ({id: newId(), label, amount: Number(amount) || 0}));
}

/**
 * A typed amount, rounded half-up to 2dp on the typed digits (so "1.005" is
 * 1.01, not the 1.00 float rounding gives). Blank is 0. A negative value is
 * kept so validation can reject it rather than silently flipping the sign.
 */
export function breakdownAmount(raw: string): number {
    const s = raw.trim();
    if (s === "") return 0;
    const m = /^(-?)(\d*)(?:\.(\d*))?$/.exec(s);
    if (!m) {
        const n = Number(s);
        return Number.isFinite(n) ? Math.round(n * 100) / 100 : 0;
    }
    const frac = (m[3] || "").padEnd(3, "0");
    let paise = Number(m[2] || "0") * 100 + Number(frac.slice(0, 2));
    if (Number(frac[2]) >= 5) paise += 1;
    if (paise === 0) return 0;
    return (m[1] ? -paise : paise) / 100;
}

interface RowCheck {
    label: string;
    labelIssue: string | null;
    amountIssue: string | null;
}

/** One pass over the rows: the trimmed label and what's wrong with each row. */
function checkRows(rows: readonly BreakdownRow[]): RowCheck[] {
    const seen = new Set<string>();
    return rows.map((row, i) => {
        const label = row.label.trim();
        const n = i + 1;
        let labelIssue: string | null = null;
        if (!label) labelIssue = `Payment breakdown row ${n}: label is required`;
        // Keys starting with "_" are internal on the server and hidden from the invoice.
        else if (label.startsWith("_")) labelIssue = `Payment breakdown row ${n}: a label can't start with "_"`;
        else if (seen.has(label)) labelIssue = `Payment breakdown row ${n}: "${label}" is already used; use a different label`;
        else seen.add(label);
        const amountIssue = !Number.isFinite(row.amount) || row.amount < 0 ? `Payment breakdown row ${n}: amount can't be negative` : null;
        return {label, labelIssue, amountIssue};
    });
}

/**
 * Rows → record (keys trimmed). A row with a bad label or amount is left out
 * of the record and reported in `issues`, so Save is blocked by validation
 * rather than an amount vanishing.
 */
export function breakdownFromRows(rows: readonly BreakdownRow[]): {breakdown: PaymentBreakdown; issues: string[]} {
    const breakdown: PaymentBreakdown = {};
    const issues: string[] = [];
    checkRows(rows).forEach((c, i) => {
        if (c.labelIssue) issues.push(c.labelIssue);
        if (c.amountIssue) issues.push(c.amountIssue);
        if (!c.labelIssue && !c.amountIssue) breakdown[c.label] = rows[i].amount;
    });
    return {breakdown, issues};
}

/** Row ids whose label / amount is invalid (for aria-invalid). */
export function invalidRowIds(rows: readonly BreakdownRow[]): {label: Set<string>; amount: Set<string>} {
    const label = new Set<string>(), amount = new Set<string>();
    checkRows(rows).forEach((c, i) => {
        if (c.labelIssue) label.add(rows[i].id);
        if (c.amountIssue) amount.add(rows[i].id);
    });
    return {label, amount};
}

/** A new row: "Item N" with the first N not already used. */
export function newBreakdownRow(rows: readonly BreakdownRow[]): BreakdownRow {
    const used = new Set(rows.map((r) => r.label.trim()));
    let n = rows.length + 1;
    while (used.has(`Item ${n}`)) n += 1;
    return {id: newId(), label: `Item ${n}`, amount: 0};
}
