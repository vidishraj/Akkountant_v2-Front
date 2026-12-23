// ak-y35w: a human double-tap on any dispatchAgent caller (drawer Links,
// prompt pills, the + Add menu) put two identical send_message commands on
// the AgentChat bridge back-to-back, and AgentChat sent BOTH (its isLoading
// guard reads a stale closure within the same tick). The bridge now drops an
// identical send_message that arrives within DUPLICATE_WINDOW_MS of the last
// one it accepted. Different payloads, other command types, and a repeat
// after the window all pass through. Pure, so it can be checked.

export const DUPLICATE_WINDOW_MS = 1500;

export interface CommandLike {
    type: string;
    payload: string;
    timestamp: number;
    /** ak-8yzz: the agent the command is for (absent = the page's own). */
    target?: string;
}

export function isDuplicateSend(
    last: CommandLike | null,
    next: CommandLike,
    windowMs: number = DUPLICATE_WINDOW_MS,
): boolean {
    if (!last || next.type !== "send_message" || last.type !== "send_message") return false;
    if (next.payload.trim() !== last.payload.trim()) return false;
    // ak-8yzz: the same text sent to two different assistants is not a double-tap.
    if ((next.target ?? "") !== (last.target ?? "")) return false;
    const dt = next.timestamp - last.timestamp;
    return dt >= 0 && dt < windowMs;
}
