import {normalizeStatementAttention, StatementAttention} from "./statementAttention";

// ak-az5r / ak-pycg: the shared /statementAttention value, kept free of the
// HTTP layer so it can be checked in node. null = unknown (not fetched yet,
// endpoint missing, or every read so far failed) → no item.

export interface StatementAttentionCache {
    get(): StatementAttention | null;
    set(next: StatementAttention | null): void;
    subscribe(listener: () => void): () => void;
    /**
     * Re-read. Concurrent callers share one request. A failed read (error or
     * a body that isn't the contract shape) keeps the last value: one
     * transient error must not clear an item that is still there.
     */
    refresh(): Promise<void>;
}

export function createStatementAttentionCache(fetcher: () => Promise<unknown>): StatementAttentionCache {
    let current: StatementAttention | null = null;
    let inflight: Promise<void> | null = null;
    const listeners = new Set<() => void>();

    const set = (next: StatementAttention | null) => {
        if (next === current) return;
        current = next;
        listeners.forEach((l) => l());
    };

    return {
        get: () => current,
        set,
        subscribe(listener) {
            listeners.add(listener);
            return () => {
                listeners.delete(listener);
            };
        },
        refresh() {
            if (inflight) return inflight;
            inflight = fetcher()
                .then((raw) => {
                    const next = normalizeStatementAttention(raw);
                    if (next) set(next);
                })
                .catch(() => undefined)
                .finally(() => {
                    inflight = null;
                });
            return inflight;
        },
    };
}
