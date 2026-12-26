// ak-alg5 W2/W4: Wealth Digest read state and the allocation note.
import type {SummariesReadiness} from "./portfolioTotals.ts";

/**
 * read_at is user-level (the BE keeps one wealth_digest_last_read_at), so a
 * digest is read only when that time is at or after the digest's own
 * generated_at. Without a usable generated_at, any read_at counts (old rule).
 */
export function digestIsRead(d: {read_at?: string | null; generated_at?: string | null} | null | undefined): boolean {
    if (!d || !d.read_at) return false;
    const read = Date.parse(d.read_at);
    const gen = d.generated_at ? Date.parse(d.generated_at) : NaN;
    if (!Number.isFinite(gen) || !Number.isFinite(read)) return true;
    return read >= gen;
}

/** The nav dot: a digest, not read on the server, and not marked read locally (keyed per digest). */
export function digestUnread(
    d: {read_at?: string | null; generated_at?: string | null; date?: string} | null | undefined,
    locallyReadKey: string | null,
): boolean {
    if (!d) return false;
    if (digestIsRead(d)) return false;
    return locallyReadKey !== digestKey(d);
}

/** Identity for the local mark-read: generated_at, else the digest date. */
export function digestKey(d: {generated_at?: string | null; date?: string}): string {
    return d.generated_at || d.date || "";
}

/** ak-alg5 W4: what the allocation card says when it has no slices to draw. */
export function allocationNote(readiness: SummariesReadiness, partial: boolean, unpricedText: string): string | undefined {
    if (readiness === "loading") return "Loading allocation…";
    if (readiness === "error") return "Couldn't load every holding, so allocation is unknown.";
    if (partial) return `Allocation unknown: ${unpricedText}.`;
    return undefined;
}

/**
 * ak-alg5 W7: the digest to keep on screen after a failed (non-resume) load.
 * A transient failure (5xx / network) keeps the last good digest; the page
 * shows its retry banner above it. A definitive answer (not configured / not
 * generated / not found) means there is no digest to show, so it clears.
 */
export function digestAfterLoadError<T>(previous: T | null, code: string): T | null {
    return code === "transient" ? previous : null;
}
