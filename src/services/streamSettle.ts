// ak-ds0q (audit ak-5pas): exactly ONE terminal callback per chat turn.
//
// The SSE polyfill resolves quietly when the server (or a proxy idle timeout)
// closes the body. If that happens before a "done" or "error" event, nothing
// told the chat the turn was over, so it stayed "loading" until a reload.
// This guard wraps onDone/onError: the first terminal call wins, later ones
// are dropped, and `finish()` (called after the stream ends, however it
// ended) reports an error if neither arrived.

export const STREAM_CLOSED_EARLY =
    "The connection closed before the reply finished. Nothing more will arrive for this message; please try again.";

export interface TurnSettler {
    done: (mutations: string[]) => void;
    error: (message: string) => void;
    /** Call once the stream has ended; reports STREAM_CLOSED_EARLY if unsettled. */
    finish: () => void;
    /** ak-bs32 F8: the user stopped the turn; reports onStopped (or finish's error without one). */
    stop: () => void;
    readonly settled: boolean;
}

export function createTurnSettler(
    onDone: (mutations: string[]) => void,
    onError: (message: string) => void,
    onStopped?: () => void,
): TurnSettler {
    let settled = false;
    return {
        done(mutations) {
            if (settled) return;
            settled = true;
            onDone(mutations);
        },
        error(message) {
            if (settled) return;
            settled = true;
            onError(message);
        },
        finish() {
            if (settled) return;
            settled = true;
            onError(STREAM_CLOSED_EARLY);
        },
        stop() {
            if (settled) return;
            settled = true;
            if (onStopped) onStopped();
            else onError(STREAM_CLOSED_EARLY);
        },
        get settled() {
            return settled;
        },
    };
}

/**
 * ak-now: the reply must really be a server-sent event stream. A proxy or CDN
 * error page served as 200 (HTML/JSON) would otherwise parse as "no events"
 * and end as a vague early close. Case-insensitive; parameters (charset) OK.
 */
export function isEventStream(contentType: string | null | undefined): boolean {
    return typeof contentType === "string" && contentType.trim().toLowerCase().startsWith("text/event-stream");
}

export const NOT_AN_EVENT_STREAM =
    "The assistant's reply came back in an unexpected format, so nothing was shown. Please try again.";

/**
 * ak-1fh (Overseer: keep running): when the chat that started a turn unmounts,
 * the request is NOT aborted, so the server finishes and saves the full reply.
 * The turn is only detached: every callback becomes a no-op, so nothing calls
 * back into the page that's gone. Non-function members are passed through.
 */
export function detachable<T extends object>(callbacks: T, isDetached: () => boolean): T {
    const out: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(callbacks)) {
        out[key] = typeof value === "function"
            ? (...args: unknown[]) => (isDetached() ? undefined : (value as (...a: unknown[]) => unknown)(...args))
            : value;
    }
    return out as T;
}
