// ak-wzyv: one thread message → the /agent/chat `messages` entry.
//
// Assistant turns that carried file_attachment blocks go back as their text
// only, joined in order: the BE recorded the attachment metadata when it
// emitted the event, and the endpoint takes strings. A user turn that was
// sent with attachments says so (`attachments: true`): the BE keeps its
// attachment confirm gate closed while such a turn is in the window, even
// when the stored conversation is gone. Ids and names are never echoed.
import type { AgentMessage } from "../../services/agentService.ts";

type Block = { type: string; text?: string };

export interface HistoryMessage {
  role: AgentMessage["role"];
  content: string | readonly Block[];
  attachments?: readonly unknown[];
  /** Set on a local error turn ("Error: …"); never sent to the model. */
  failed?: unknown;
}

export function historyMessageForApi(msg: HistoryMessage): AgentMessage {
  const content =
    typeof msg.content === "string"
      ? msg.content
      : msg.content
          .filter((b) => b.type === "text")
          .map((b) => b.text ?? "")
          .join("");
  const hadAttachments = msg.role === "user" && Array.isArray(msg.attachments) && msg.attachments.length > 0;
  return hadAttachments ? { role: msg.role, content, attachments: true } : { role: msg.role, content };
}

/**
 * fkqi F36: the /agent/chat history. Local error turns (failed) are the
 * FE's own "Error: …" lines, not the assistant's words; sending them back
 * as assistant history made the model treat them as its own replies. The
 * BE formats history as text, so two user turns in a row are fine.
 */
export function historyForApi(messages: readonly HistoryMessage[]): AgentMessage[] {
  return messages.filter((m) => !m.failed).map(historyMessageForApi);
}
