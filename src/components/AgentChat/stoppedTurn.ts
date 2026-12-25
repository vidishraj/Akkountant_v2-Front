// ak-bs32 F8: Stop for a turn in flight. Stopping closes the stream on this
// side only; the server isn't told, so it may still finish the reply and save
// it to the conversation.
import {decisionTurn} from "./decisionTurn";

/** History text for a turn stopped before any reply text arrived. */
export const STOPPED_TURN_TEXT = "Stopped.";

/** The note under a stopped reply. */
export const STOPPED_NOTE = "You stopped this reply.";

/**
 * Stop is offered for a question, never for an Apply / Cancel decision turn:
 * a confirmed change may already be saving on the server, and Stop would
 * only hide its outcome, not undo it.
 */
export function stopAllowed(messageText: string, sentAsDecision: boolean): boolean {
    return !sentAsDecision && decisionTurn(messageText) === null;
}
