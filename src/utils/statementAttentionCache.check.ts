// ak-pycg: a failed /statementAttention read keeps the last value.
// Run: scripts/run-checks src/utils/statementAttentionCache.check.ts
import {readFileSync} from "node:fs";
import {createStatementAttentionCache} from "./statementAttentionCache.ts";

let failures = 0;
const check = (name: string, actual: unknown, expected: unknown) => {
    const ok = JSON.stringify(actual) === JSON.stringify(expected);
    if (!ok) failures++;
    console.log(`${ok ? "ok  " : "FAIL"} ${name}${ok ? "" : `: got ${JSON.stringify(actual)}, want ${JSON.stringify(expected)}`}`);
};

// Synthetic payloads only.
const body = (count: number) => ({
    count,
    by_reason: count ? {unlock_failed: count} : {},
    items: count
        ? [{gmail_id: "g-synthetic-1", subject: null, sender: null, category: null, reason: "unlock_failed", last_attempt_at: null}]
        : [],
    agedOut: {count: 0, items: []},
});

async function main() {
    let next: () => Promise<unknown> = () => Promise.reject(new Error("network"));
    let calls = 0;
    const cache = createStatementAttentionCache(() => {
        calls++;
        return next();
    });
    let emits = 0;
    cache.subscribe(() => emits++);
    const count = () => cache.get()?.count ?? null;

    await cache.refresh();
    check("failure before any success stays unknown", cache.get(), null);

    next = () => Promise.resolve(body(2));
    await cache.refresh();
    check("success sets the value", count(), 2);
    check("success notifies subscribers", emits, 1);

    next = () => Promise.reject(new Error("timeout"));
    await cache.refresh();
    check("a transient failure keeps the last value", count(), 2);

    next = () => Promise.resolve("<html>");
    await cache.refresh();
    check("a malformed body keeps the last value", count(), 2);
    next = () => Promise.resolve({});
    await cache.refresh();
    check("a body without count keeps the last value", count(), 2);
    check("failed reads don't notify", emits, 1);

    next = () => Promise.resolve(body(0));
    await cache.refresh();
    check("a real count of 0 replaces it", count(), 0);

    calls = 0;
    next = () => new Promise((r) => setTimeout(() => r(body(3)), 5));
    await Promise.all([cache.refresh(), cache.refresh()]);
    check("concurrent refreshes share one request", calls, 1);
    check("the shared request settles the value", count(), 3);

    cache.set(null);
    check("set(null) still clears explicitly", cache.get(), null);

    // The store module is a thin wrapper over this cache (no catch → null left).
    const store = readFileSync("src/services/statementAttentionStore.ts", "utf8");
    check("store builds on the cache", /createStatementAttentionCache\(fetchStatementAttention\)/.test(store), true);
    check("store has no clearing catch", /catch\(\s*\(\)\s*=>\s*setStatementAttention\(null\)/.test(store), false);

    if (failures) process.exit(1);
}

void main();
