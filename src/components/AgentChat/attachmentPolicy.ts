import type { AgentType } from "../../services/agentService";

// ── Attachment policy ───────────────────────────────────────────────────────
// Must match the backend (utils/agent_attachments.py ALLOWED_MIME / MAX_BYTES /
// MAX_PER_MESSAGE) exactly, otherwise users see "upload OK then chat-time
// reject", which is confusing. Claude Code's Read tool natively handles PDF +
// the common image formats below.
export const ATTACHMENT_ALLOWED_TYPES = [
  "application/pdf",
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/gif",
] as const;
export const ATTACHMENT_ACCEPT = ATTACHMENT_ALLOWED_TYPES.join(",");
export const ATTACHMENT_MAX_SIZE = 10 * 1024 * 1024; // 10 MB, backend MAX_BYTES
export const ATTACHMENT_MAX_COUNT = 4; // backend MAX_PER_MESSAGE

// ak-ffhu (Overseer 2026-12-10): all three agents take attachments. The
// investment agent had them alone since ak-1x4; freelance + transaction join
// with BE ak-0uex, which wires read_attachment for them and forces a confirm
// card on every write in a turn that carries attachments.
const AGENTS_WITH_ATTACHMENTS: ReadonlySet<AgentType> = new Set<AgentType>([
  "investment",
  "freelance",
  "transaction",
]);

export const agentSupportsAttachments = (agentType: AgentType): boolean =>
  AGENTS_WITH_ATTACHMENTS.has(agentType);
