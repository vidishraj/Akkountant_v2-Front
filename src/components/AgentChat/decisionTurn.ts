// ak-zwp0 F5: the confirm card's Apply / Cancel sends a user turn the user
// never typed ("Yes, proceed with delete_transaction" / "No, cancel that
// operation."). The text stays on the wire (the BE reads it as the decision
// turn); on screen it is not a user bubble. Live, the "You confirmed: …"
// record already follows it; in a reloaded history it reads as that line.

/** The exact texts handleConfirm sends (AgentChat.tsx). */
export const CONFIRM_TURN_PREFIX = "Yes, proceed with ";
export const CANCEL_TURN_TEXT = "No, cancel that operation.";

export interface DecisionTurn {
    decision: "confirmed" | "cancelled";
    /** Tool id for a confirm turn; null for a cancel turn (it names none). */
    tool: string | null;
}

/** A decision turn the app sent for the user, else null (anything the user typed). */
export function decisionTurn(content: unknown): DecisionTurn | null {
    if (typeof content !== "string") return null;
    if (content === CANCEL_TURN_TEXT) return {decision: "cancelled", tool: null};
    if (content.startsWith(CONFIRM_TURN_PREFIX)) {
        const tool = content.slice(CONFIRM_TURN_PREFIX.length);
        if (/^[a-z][a-z0-9_]*$/.test(tool)) return {decision: "confirmed", tool};
    }
    return null;
}

/** "delete_transaction" → "Delete transaction". */
export function humanizeTool(tool: string): string {
    const words = tool.split("_").filter(Boolean).join(" ");
    return words ? words.charAt(0).toUpperCase() + words.slice(1) : "";
}

/** The muted line shown for a decision turn that has no live record after it. */
export function decisionLine(turn: DecisionTurn): string {
    if (turn.decision === "cancelled") return "You cancelled the change";
    const what = turn.tool ? humanizeTool(turn.tool) : "";
    return what ? `You confirmed: ${what}` : "You confirmed the change";
}
