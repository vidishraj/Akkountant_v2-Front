// ak-sd3k (BE ak-ajn2 S3): the app-wide main Assistant can now write. Its
// done.mutations (tool names) must refresh whichever domain page is mounted
// (Transactions / Investments / Freelance), the same way that page's own
// drawer does. A tiny synchronous emitter; the AgentChatBridge owns one.
//
// Every subscriber gets every non-empty list: only one domain page is mounted
// at a time, and its refresh is a read-only refetch, so a tool-name → page
// map (which would drift as tools are added) isn't needed.

export type MutationListener = (mutations: string[]) => void;

export interface MutationBus {
    publish: (mutations: readonly string[] | null | undefined) => void;
    subscribe: (fn: MutationListener) => () => void;
}

export function createMutationBus(): MutationBus {
    const listeners = new Set<MutationListener>();
    return {
        publish(mutations) {
            const list = Array.isArray(mutations) ? mutations.filter((m) => typeof m === "string" && m.length > 0) : [];
            if (list.length === 0) return;
            // Snapshot: a listener that unsubscribes while running doesn't skip others.
            for (const fn of Array.from(listeners)) {
                try {
                    fn([...list]);
                } catch {
                    // One page's refresh failing must not stop the others.
                }
            }
        },
        subscribe(fn) {
            listeners.add(fn);
            return () => {
                listeners.delete(fn);
            };
        },
    };
}
