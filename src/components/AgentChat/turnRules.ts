// fkqi slice 2 (assistant): per-turn rules for confirm tokens, decisions and bridge commands.

/**
 * The armed tokens after a turn ends. Every token the turn carried is
 * dropped, whether or not an `outcome` came back (an outcome already
 * removes its own). A token left armed after a turn that failed, was
 * stopped, or ended without running the action would be re-sent on a
 * later turn and could run the action without the user confirming again.
 */
export function tokensAfterTurn(armed: readonly string[], sentThisTurn: readonly string[]): string[] {
    if (sentThisTurn.length === 0) return [...armed];
    const sent = new Set(sentThisTurn);
    return armed.filter((t) => !sent.has(t));
}

/**
 * F48: whether a Confirm / Cancel click sends a request. Cancel always does
 * (with or without a token); Confirm only with a live, uncancelled token.
 * Neither does while an attachment uploads (fkqi review B-m2): sendMessage
 * drops a send made then, so a Confirm would arm its token and remove the
 * card without sending, and the action would ride the user's next message.
 */
export function decisionSends(approved: boolean, token: string | undefined, cancelled: ReadonlySet<string>, uploading: boolean): boolean {
    if (uploading) return false;
    if (!approved) return true;
    return typeof token === "string" && token.length > 0 && !cancelled.has(token);
}

/** F34: header / bridge commands that must wait for the streaming reply (not be dropped). */
export function commandWaitsForReply(type: string, isLoading: boolean): boolean {
    return isLoading && (type === "send_message" || type === "load_conversation");
}
