import {useSyncExternalStore} from "react";
import {fetchStatementAttention} from "./transactionService";
import {StatementAttention} from "../utils/statementAttention";
import {createStatementAttentionCache} from "../utils/statementAttentionCache";

// ak-az5r: ONE GET /statementAttention result shared by Home's alerts strip,
// the header bell and Transactions › Statements, so a Retry or a password
// save updates all three at once (same pattern as reconCountStore).
// null = unknown (not fetched yet / endpoint missing / failed) → no item.
// ak-pycg: a failed re-read keeps the last value (see statementAttentionCache).

const cache = createStatementAttentionCache(fetchStatementAttention);

export function setStatementAttention(next: StatementAttention | null): void {
    cache.set(next);
}

/** Re-read from the BE. Concurrent callers share one request. */
export function refreshStatementAttention(): Promise<void> {
    return cache.refresh();
}

export function useStatementAttention(): StatementAttention | null {
    return useSyncExternalStore(cache.subscribe, cache.get);
}
