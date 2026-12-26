// ak-38wg (P1): the payment breakdown is a label → amount record on the wire
// (PaymentBreakdown), but it was edited in place with key={label}: every
// keystroke in a label remounted the row (focus lost), a rename moved the row,
// and typing a label that already existed silently overwrote that amount.
// The editor now works on rows with stable ids and writes the record back;
// a blank or repeated label is a validation error instead of a lost amount.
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
 * Rows → record. A row with a blank label, or a label an earlier row already
 * uses, is left out of the record and reported in `issues` (so Save is
 * blocked by validation rather than an amount vanishing).
 */
export function breakdownFromRows(rows: readonly BreakdownRow[]): {breakdown: PaymentBreakdown; issues: string[]} {
    const breakdown: PaymentBreakdown = {};
    const issues: string[] = [];
    rows.forEach((row, i) => {
        if (!row.label.trim()) {
            issues.push(`Payment breakdown row ${i + 1}: label is required`);
        } else if (Object.prototype.hasOwnProperty.call(breakdown, row.label)) {
            issues.push(`Payment breakdown row ${i + 1}: "${row.label}" is already used; use a different label`);
        } else {
            breakdown[row.label] = row.amount;
        }
    });
    return {breakdown, issues};
}

/** Which row ids have a blank or repeated label (for aria-invalid). */
export function invalidRowIds(rows: readonly BreakdownRow[]): Set<string> {
    const seen = new Set<string>();
    const bad = new Set<string>();
    for (const row of rows) {
        if (!row.label.trim() || seen.has(row.label)) bad.add(row.id);
        else seen.add(row.label);
    }
    return bad;
}

/** Same labels and amounts, in any order. */
export function sameBreakdown(a: PaymentBreakdown | null | undefined, b: PaymentBreakdown | null | undefined): boolean {
    const ka = Object.keys(a || {}), kb = Object.keys(b || {});
    if (ka.length !== kb.length) return false;
    return ka.every((k) => Object.prototype.hasOwnProperty.call(b || {}, k) && (a || {})[k] === (b || {})[k]);
}

/** A new row: "Item N" with the first N not already used. */
export function newBreakdownRow(rows: readonly BreakdownRow[]): BreakdownRow {
    const used = new Set(rows.map((r) => r.label));
    let n = rows.length + 1;
    while (used.has(`Item ${n}`)) n += 1;
    return {id: newId(), label: `Item ${n}`, amount: 0};
}
