// ak-tvmj: footer totals for the fixed-return pages (PPF / EPF / Gold).
// A footer must equal the sum of the rows it sits under, so it is computed
// from exactly the displayed rows, in integer paise (no float drift), and
// formatted by the caller with the same formatter as the rows.

/** Rupees → integer paise. Non-finite / missing values count as 0. */
export function toPaise(value: unknown): number {
    const n = typeof value === "number" ? value : Number(value);
    return Number.isFinite(n) ? Math.round(n * 100) : 0;
}

/** Sum of `pick(row)` over the displayed rows, in rupees (exact to the paisa). */
export function sumRows<T>(rows: readonly T[], pick: (row: T) => unknown): number {
    let paise = 0;
    for (const row of rows) paise += toPaise(pick(row));
    return paise / 100;
}

/** "Total (3 deposits)" / "Total (1 purchase)". */
export function totalLabel(count: number, singular: string, plural: string): string {
    return `Total (${count} ${count === 1 ? singular : plural})`;
}

/** ak-m4k2: like sumRows, but null when any row's value is unknown (null / undefined),
 *  so a footer never presents a partial sum as the total. */
export function sumRowsOrNull<T>(rows: readonly T[], pick: (row: T) => number | null | undefined): number | null {
    for (const row of rows) {
        const v = pick(row);
        if (v === null || v === undefined) return null;
    }
    return sumRows(rows, pick);
}

/** ak-m4k2 (BE ak-otmy): a row amount as a number, or null when unknown
 *  (null / undefined / empty / non-numeric), so it renders "—", not ₹0 or NaN. */
export function amountOrNull(value: unknown): number | null {
    if (value === null || value === undefined || value === "") return null;
    const n = typeof value === "number" ? value : Number(value);
    return Number.isFinite(n) ? n : null;
}

/**
 * ak-8z99 (BE ak-eufv): the PPF "Monthly interest accrual" footer sums the
 * month rows, but netProfit (the Total interest tile) also carries each
 * March's round-to-the-rupee step (PPF Scheme 2019 ¶7, BE PPFService adds
 * `rounded - runningInterest` to netProfit only, never to a row). The
 * difference is shown as its own line so the footer reconciles to the tile:
 *     rowsTotal + adjustment === tileTotal   (exact, in paise)
 * The adjustment also absorbs paise from the BE rounding each row to 2 dp.
 * `adjustment` is null when either side is unknown (no line, never a guess).
 */
export function interestReconciliation(
    rowsTotal: number | null,
    tileTotal: number | null,
): {adjustment: number | null; total: number | null} {
    if (rowsTotal === null || tileTotal === null || !Number.isFinite(rowsTotal) || !Number.isFinite(tileTotal)) {
        return {adjustment: null, total: null};
    }
    const tilePaise = toPaise(tileTotal);
    return {adjustment: (tilePaise - toPaise(rowsTotal)) / 100, total: tilePaise / 100};
}
