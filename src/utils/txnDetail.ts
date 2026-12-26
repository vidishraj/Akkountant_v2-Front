// fkqi slice 2: keeping the open transaction drawer in step with the ledger.

/**
 * F14: the open transaction, re-picked by referenceID from refreshed rows.
 * Keeps the current object when the row isn't on the new page (filtered
 * out / paged away) or is unchanged, so nothing re-renders for nothing.
 */
export function repickById<T extends {referenceID: string}>(cur: T | null, rows: readonly T[] | null | undefined): T | null {
    if (!cur || !Array.isArray(rows)) return cur;
    const found = rows.find((r) => r?.referenceID === cur.referenceID);
    return found ?? cur;
}
