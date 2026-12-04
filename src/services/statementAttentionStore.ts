import {useSyncExternalStore} from "react";
import {fetchStatementAttention} from "./transactionService";
import {normalizeStatementAttention, StatementAttention} from "../utils/statementAttention";

// ak-az5r: ONE GET /statementAttention result shared by Home's alerts strip,
// the header bell and Transactions › Statements, so a Retry or a password
// save updates all three at once (same pattern as reconCountStore).
// null = unknown (not fetched yet / endpoint missing / failed) → no item.

let current: StatementAttention | null = null;
let inflight: Promise<void> | null = null;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

export function setStatementAttention(next: StatementAttention | null): void {
    if (next === current) return;
    current = next;
    emit();
}

/** Re-read from the BE. Concurrent callers share one request. */
export function refreshStatementAttention(): Promise<void> {
    if (inflight) return inflight;
    inflight = fetchStatementAttention()
        .then((raw) => setStatementAttention(normalizeStatementAttention(raw)))
        .catch(() => setStatementAttention(null))
        .finally(() => {
            inflight = null;
        });
    return inflight;
}

export function useStatementAttention(): StatementAttention | null {
    return useSyncExternalStore(
        (l) => {
            listeners.add(l);
            return () => listeners.delete(l);
        },
        () => current,
    );
}
