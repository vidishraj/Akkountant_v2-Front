// ak-ffhu review m1: one turn can propose several gated writes (with an
// attachment in the turn, EVERY write is gated), and each confirm event
// carries its own server-signed token. The chat used to hold ONE card, so a
// second confirm overwrote the first and its token was lost. Cards now queue
// in arrival order; each is applied or cancelled on its own, with its own
// token, and deciding one never touches another.

export interface QueuedConfirm {
    tool: string;
    input: Record<string, unknown>;
    confirmId?: string;
}

/** Stable key for a card: its token, else tool + input. */
export function confirmKey(c: QueuedConfirm): string {
    return c.confirmId && c.confirmId.length > 0 ? `id:${c.confirmId}` : `call:${c.tool}:${stableJson(c.input)}`;
}

const stableJson = (v: unknown): string => {
    if (v === null || typeof v !== "object") return JSON.stringify(v) ?? "undefined";
    if (Array.isArray(v)) return `[${v.map(stableJson).join(",")}]`;
    const o = v as Record<string, unknown>;
    return `{${Object.keys(o).sort().map((k) => `${JSON.stringify(k)}:${stableJson(o[k])}`).join(",")}}`;
};

const sameCall = (a: QueuedConfirm, b: QueuedConfirm): boolean =>
    a.tool === b.tool && stableJson(a.input) === stableJson(b.input);

/**
 * Add a confirm card. A repeat of the same token is ignored. A re-proposal
 * of the same call (same tool and input, new token — e.g. the agent re-emits
 * a still-pending write on the retry turn after another card was applied)
 * replaces the older card in place, so the user sees it once, with the
 * current token.
 */
export function enqueueConfirm<T extends QueuedConfirm>(queue: readonly T[], card: T): T[] {
    if (card.confirmId && queue.some((c) => c.confirmId === card.confirmId)) return [...queue];
    const i = queue.findIndex((c) => sameCall(c, card));
    if (i >= 0) {
        const next = [...queue];
        next[i] = card;
        return next;
    }
    return [...queue, card];
}

/** Remove exactly the decided card; every other card keeps its token. */
export function removeConfirm<T extends QueuedConfirm>(queue: readonly T[], card: QueuedConfirm): T[] {
    const key = confirmKey(card);
    return queue.filter((c) => confirmKey(c) !== key);
}
