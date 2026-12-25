// ak-zwp0 F7: a failed turn was a plain assistant bubble with the raw error
// ("Error: …") and no way to retry. The message content stays as it was (it
// is part of the history sent back to /agent/chat); the screen shows a short
// alert, the detail, and Try again when resending the same text is safe.

import {decisionTurn} from "./decisionTurn";

export const FAILED_TURN_TITLE = "The reply stopped before it finished.";

export interface FailedTurn {
    /** The question to send again, or null when a plain resend can't redo the turn. */
    retryText: string | null;
}

/**
 * What Try again resends. Not offered for a turn with attachments (they are
 * not kept after sending, so a resend would drop them) or for an Apply /
 * Cancel decision turn (its server-signed token is single use). A decision
 * turn is recognised by its text too, so a no-token "No, cancel that
 * operation." (sent without overrides) is never resent as a question.
 */
export function retryTextFor(messageText: string, hadAttachments: boolean, sentAsDecision: boolean): string | null {
    const text = messageText.trim();
    if (!text || hadAttachments || sentAsDecision || decisionTurn(text) !== null) return null;
    return text;
}

/** The error detail without the "Error: " / "Connection error: " prefix. */
export function failedTurnDetail(content: unknown): string {
    const s = typeof content === "string" ? content : "";
    return s.replace(/^(Connection error|Error):\s*/, "").trim();
}
