// fkqi slice 2 (assistant stream). Pure helpers for agentService's SSE loop.

/**
 * F33: the BE's crash frame is `event: error` with data {message, code} and
 * no `type`, so the switch on `type` ignored it and the user only saw a
 * generic "connection closed". Give such a frame type "error".
 */
export function normalizeSseEvent<T>(event: T, sseEventName?: string): T {
    if (!event || typeof event !== "object") return event;
    const type = (event as {type?: unknown}).type;
    if ((type === undefined || type === null || type === "") && sseEventName === "error") {
        return {...(event as object), type: "error"} as T;
    }
    return event;
}

/** Error codes the BE sends mid-stream while the turn carries on. */
export const NON_TERMINAL_ERROR_CODES: ReadonlySet<string> = new Set(["confirm_unavailable"]);

/** F32: an `error` frame that is a notice, not the end of the turn. */
export function isNonTerminalError(event: unknown): boolean {
    const code = event && typeof event === "object" ? (event as {code?: unknown}).code : undefined;
    return typeof code === "string" && NON_TERMINAL_ERROR_CODES.has(code);
}
