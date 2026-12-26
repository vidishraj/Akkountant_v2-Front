import { fetchEventSource } from "@microsoft/fetch-event-source";
import { API_BASE_URL, getFirebaseAuthHeader } from "./AxiosConfig.tsx";
import { reportIfSessionUnauthorized } from "./sessionExpiry.ts";
import { createTurnSettler } from "./streamSettle";
import { optionalFileExtras } from "../utils/fileCardMeta.ts";
import { isNonTerminalError, normalizeSseEvent } from "../utils/sseFrames.ts";

// ak-8yzz (BE ak-ajn2 S1): "main" is the cross-domain Assistant — same
// /agent/chat + /agent/conversations endpoints, agent_type "main".
export type AgentType = "investment" | "transaction" | "freelance" | "main";

export interface AgentMessage {
  role: "user" | "assistant" | "partial_assistant";
  content: string | object[];
  /** ak-wzyv: a user history turn that was sent with attachments. The BE
   *  keeps its attachment confirm gate closed while one is in the window,
   *  even if the stored conversation is lost. */
  attachments?: true;
}

export interface SSEEvent {
  type:
    | "text"
    | "tool_exec"
    | "confirm"
    | "done"
    | "error"
    | "partial_assistant"
    | "conversation_id"
    | "file_attachment"
    | "outcome"
    | "ingest_notice"
    | "consult";
  content?: string;
  tool?: string;
  // ak-zc6n (BE ak-4lb5): `consult` event — another agent was asked (read-only).
  agent?: string;
  agent_label?: string;
  // (`status` is shared with `outcome`; the consult case reads it as a string.)
  duration_ms?: number;
  tools_used?: number;
  input?: Record<string, unknown>;
  message?: string;
  mutations?: string[];
  // ak-z8uc / ak-dixt (BE 2026-11-23): server-signed HMAC confirm token
  // minted per tool-use that lands in a `confirm` SSE event. FE echoes
  // this back on the retry turn as `confirmed_calls: [confirm_id, …]`.
  // Since ak-te3o it is the ONLY way to authorise a destructive tool; a
  // confirm without it can't be applied (ak-lpdw: no Confirm button).
  confirm_id?: string;
  // Set only on the LEADING "conversation_id" event the backend emits before
  // any work; FE captures this to pin the id for subsequent turns in the same chat.
  id?: number;
  // File-attachment payload (ak-cyo). Present only on `file_attachment` events.
  // Backend emits these when a tool call produces a downloadable artifact
  // (Freelance Assistant CSVs, etc). The FE splits the assistant message's
  // in-flight text at the point the event arrives so the card renders
  // inline where the file was produced in the narrative.
  url?: string;
  name?: string;
  size_bytes?: number;
  mime_type?: string;
  uuid?: string;
  // ak-wuln (BE ak-0bwn): optional on file_attachment events.
  expires_at?: string | null;
  row_count?: number | null;
  // ak-oa9g: BE-authoritative destructiveness classification on confirm events.
  // Values from ak-npdf: "destructive" (hard delete / wipe), "mutation" (soft
  // state change — insert/update/sync), "read" (read-only, no gate needed —
  // never surfaces here in practice but kept in the union for completeness).
  // Absent on pre-ak-npdf BE payloads; AgentChat falls back to the legacy
  // startsWith("delete") name heuristic in that case.
  destructiveness?: "destructive" | "mutation" | "read";
  // ak-10f2 / ak-2ye9: field-by-field preview on `confirm` events, built
  // by the BE from the SAME args the confirm_id binds (preview == write).
  preview?: ConfirmPreview;
  // ak-2ye9: why the gate fired — "web_fetch_prior_in_turn" (ak-6k2m) or
  // "args_changed_since_confirm" (Apply turn called the tool with
  // different args; nothing ran, this is a NEW proposal).
  reason?: string;
  // ak-2ye9 `outcome` event fields (confirm_id/tool/message shared above).
  status?: OutcomeStatus;
  recorded?: boolean;
  // ak-u8c4: on cancelled / not_executed — false means the token store
  // errored, so the revoke isn't confirmed (nothing was recorded).
  revoked?: boolean;
  // ak-b5sv `ingest_notice` (scan tools): counts parsed defensively.
  degraded_dedup_rows?: unknown;
  dual_tier_tuples?: unknown;
}

/** ak-b5sv: one per scan-tool call that reported a non-zero count. */
export interface IngestNotice {
  tool: string;
  degradedDedupRows: number;
  /** Second WARN count — parsed, not shown (lead decision pending). */
  dualTierTuples: number;
}

/** ak-2ye9: one row of the confirm preview, in display order. */
export interface ConfirmPreviewField {
  key: string;
  label: string;
  /** Unformatted (numbers are JSON numbers); `changes` is a string list. */
  value: string | number | boolean | string[];
  /** nav: computed by the BE as amount ÷ units (stored unrounded). */
  derived?: boolean;
  /** date: the insert's parser can't read it — the write will reject it. */
  unparsed?: boolean;
  /**
   * ak-rj34 (BE ak-e1xj): ISO 4217 code. A money field ALWAYS carries it, a
   * non-money field never does; the value is then a JSON number (2 dp).
   */
  currency?: string;
  /** ak-rj34: converted at today's rate, not a booked figure → shown "≈". */
  approximate?: boolean;
}

export type ConfirmOp = "insert" | "delete" | "delete_all" | "update" | "sync" | "scan";

export interface ConfirmPreview {
  op: ConfirmOp | string;
  op_label: string;
  fields: ConfirmPreviewField[];
}

export type OutcomeStatus = "recorded" | "failed" | "not_executed" | "cancelled";

/** ak-2ye9: final line for a token-path proposal. */
export interface ConfirmOutcome {
  confirmId: string;
  tool: string;
  status: OutcomeStatus;
  recorded: boolean;
  message: string;
  /** ak-u8c4: cancelled/not_executed only; false = revoke unconfirmed. */
  revoked?: boolean;
}

/**
 * Conversation row as returned by GET /agent/conversations.
 * Excludes soft-deleted, ordered updated_at DESC.
 */
export interface Conversation {
  id: number;
  title: string;
  agent_type: AgentType;
  updated_at: string;
  msg_count: number;
}

/**
 * Attachment metadata on a historical user message, as returned by
 * GET /agent/conversations/<id>. The backend keys are snake_case; we keep them
 * as-is here and transform at the UI boundary to the camelCase shape the
 * AgentChat component uses for in-flight + history pills.
 *
 * Note: by the time a conversation is replayed, the underlying /tmp file has
 * been swept (single-use per turn + 1h sweeper), so the attachment_id is no
 * longer resolvable — we render history pills with an "expired" styling.
 */
export interface ServerAttachmentMeta {
  attachment_id: string;
  filename: string;
  content_type: string;
  size: number;
}

export interface ServerConversationMessage {
  role: "user" | "assistant";
  content: string;
  attachments_meta?: ServerAttachmentMeta[];
  // Agent-produced files that were emitted during THIS message's stream
  // (ak-cyo). Rendered as FileAttachmentCards below the message text on
  // history load. Present only on assistant messages that produced files;
  // absent on user messages and on legacy assistant messages that predate
  // the file_attachment feature.
  agent_attachments?: {
    url: string;
    name: string;
    size_bytes: number;
    mime_type: string;
    uuid: string;
    /** ak-wuln (BE ak-0bwn): ISO-8601 UTC or null (never); absent on old rows. */
    expires_at?: string | null;
    /** ak-wuln (BE ak-0bwn): export row count; null for PDFs. */
    row_count?: number | null;
  }[];
}

export interface ConversationWithMessages {
  id: number;
  title: string;
  agent_type: AgentType;
  messages: ServerConversationMessage[];
}

/**
 * Metadata for an attachment that has been uploaded to the agent attach endpoint
 * and is referenced by id on the user's next chat message. The lifecycle is
 * ephemeral (per-turn): the backend deletes the file in its stream_chat finally
 * block and a sweeper purges stale uploads > 1h old, so this id is single-use.
 */
export interface Attachment {
  id: string;
  filename: string;
  size: number;
  contentType: string;
}

/**
 * Uploads a single file to POST /agent/attach (multipart/form-data, field name "file").
 * Returns the attachment metadata the chat call needs to reference the file.
 *
 * The browser sets the multipart boundary automatically when a FormData body is
 * passed — do NOT add a Content-Type header here, or the boundary will be missing
 * and the backend will reject the upload as malformed.
 */
export async function uploadAttachment(file: File): Promise<Attachment> {
  const authHeader = await getFirebaseAuth();
  const form = new FormData();
  form.append("file", file);
  const response = await fetch(`${API_BASE_URL}agent/attach`, {
    method: "POST",
    headers: { "X-Firebase-ID": authHeader },
    body: form,
  });
  // ak-p612: expired session → re-auth state, not just an upload error.
  if (response.status === 401) reportIfSessionUnauthorized(401);
  if (!response.ok) {
    const errorText = await response.text();
    throw new Error(`Upload failed: ${response.status} ${errorText || ""}`.trim());
  }
  const data = await response.json();
  return {
    id: data.attachment_id,
    filename: data.filename,
    size: data.size,
    contentType: data.content_type,
  };
}

/**
 * Payload for an agent-produced file attachment SSE event. Matches the MCP
 * `file_attachment` content-block shape one-for-one (ak-cyo backend
 * contract). The FE renders each of these as an inline FileAttachmentCard
 * in the assistant message, at the position in the narrative where the
 * event arrived during streaming.
 */
export interface StreamedFileAttachment {
  url: string;
  name: string;
  size_bytes: number;
  mime_type: string;
  uuid: string;
  /** ak-wuln (BE ak-0bwn): only when the event carries a string. */
  expires_at?: string;
  /** ak-wuln (BE ak-0bwn): only when the event carries a whole number. */
  row_count?: number;
}

interface StreamCallbacks {
  onText: (content: string) => void;
  onToolExec: (tool: string, input: Record<string, unknown>) => void;
  // ak-zc6n (BE ak-4lb5): the agent consulted another agent (ask_agent).
  onConsult?: (consult: {agent?: string; agent_label?: string; status?: string; duration_ms?: number}) => void;
  // ak-z8uc: `confirmId` is the ak-dixt server-signed token from the
  // confirm SSE event's `confirm_id` field. Undefined on pre-ak-dixt
  // BE payloads; the caller falls back to the legacy name-list path
  // as a one-release safety net (per ak-z8uc scope).
  onConfirm: (
    tool: string,
    input: Record<string, unknown>,
    message: string,
    destructiveness?: "destructive" | "mutation" | "read",
    confirmId?: string,
    // ak-10f2: structured preview + gate reason (absent on older BEs →
    // render the legacy single-string card from `message`).
    extra?: { preview?: ConfirmPreview; reason?: string },
  ) => void;
  // ak-10f2 / ak-2ye9: outcome of a token-path proposal.
  onOutcome?: (outcome: ConfirmOutcome) => void;
  // ak-cvqr / ak-b5sv: degraded-dedup notice from a scan tool. Arrives
  // with the buffered tool events, and also before an `error` frame.
  onIngestNotice?: (notice: IngestNotice) => void;
  // fkqi F32: a non-terminal server notice (an `error` frame with code
  // confirm_unavailable: the action was blocked, the reply carries on).
  onNotice?: (message: string) => void;
  onDone: (mutations: string[]) => void;
  onError: (message: string) => void;
  // ak-bs32 F8: the caller aborted the turn (Stop). Terminal, like onDone /
  // onError; nothing else fires after it.
  onStopped?: () => void;
  onPartialAssistant?: (content: object[]) => void;
  // Fires once per stream, BEFORE any other event, with the conversation id the
  // backend assigned (auto-create) or echoed (existing convo). FE uses this to
  // pin the id for subsequent turns + show the conversation in the history list.
  onConversationId?: (id: number) => void;
  // Fires whenever the backend emits a file_attachment MCP block during the
  // stream. FE splits the in-flight text at this event's arrival so the card
  // renders inline where the file was produced in the narrative (ak-cyo).
  onFileAttachment?: (attachment: StreamedFileAttachment) => void;
}

// ── Conversation API client ────────────────────────────────────────────────

/**
 * Typed error thrown by every /agent/conversations client fn on non-2xx.
 * Callers can `instanceof` + inspect `.status` to distinguish 404 (evict the
 * row) from transient 5xx / network failures (keep the row, show a banner).
 */
export class AgentApiError extends Error {
  constructor(public status: number, message: string) {
    super(message);
    this.name = "AgentApiError";
  }
}

async function authedFetch(
  path: string,
  init: RequestInit = {}
): Promise<Response> {
  const authHeader = await getFirebaseAuth();
  const headers = new Headers(init.headers);
  headers.set("X-Firebase-ID", authHeader);
  if (init.body && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }
  return fetch(`${API_BASE_URL}${path}`, { ...init, headers });
}

/**
 * Response envelope for the list endpoint. BE returns `{conversations: [...]}`
 * even though the individual-conversation endpoints return bare objects — the
 * unwrap happens here so callers see a plain array.
 */
interface ConversationsListResponse {
  conversations: Conversation[];
}

export async function listConversations(
  agentType: AgentType
): Promise<Conversation[]> {
  const res = await authedFetch(
    `agent/conversations?agent_type=${encodeURIComponent(agentType)}`
  );
  if (!res.ok) {
    throw new AgentApiError(res.status, `listConversations failed: ${res.status}`);
  }
  const data = (await res.json()) as ConversationsListResponse;
  return data.conversations;
}

export async function getConversation(
  id: number
): Promise<ConversationWithMessages> {
  const res = await authedFetch(`agent/conversations/${id}`);
  if (!res.ok) {
    throw new AgentApiError(res.status, `getConversation failed: ${res.status}`);
  }
  return res.json();
}

export async function createConversation(
  agentType: AgentType,
  title?: string
): Promise<Conversation> {
  const res = await authedFetch("agent/conversations", {
    method: "POST",
    body: JSON.stringify({ agent_type: agentType, ...(title ? { title } : {}) }),
  });
  if (!res.ok) {
    throw new AgentApiError(res.status, `createConversation failed: ${res.status}`);
  }
  return res.json();
}

export async function deleteConversation(id: number): Promise<void> {
  const res = await authedFetch(`agent/conversations/${id}`, {
    method: "DELETE",
  });
  // BE returns 200 with `{"message": "..."}` body on success (not 204 as the
  // spec sketch suggested); 404 if not owner / already deleted. Either way we
  // only care about the ok-ness — we do not consume the body.
  if (!res.ok) {
    throw new AgentApiError(res.status, `deleteConversation failed: ${res.status}`);
  }
}

// ak-t7ax: resolve the X-Firebase-ID header value (JWT via getIdToken; no
// raw-uid fallback since ak-p612) via the shared AxiosConfig helper.
// Rejects if no user is authenticated — matches the pre-ak-t7ax contract
// so the caller's existing error-path (401 / login redirect) still fires.
async function getFirebaseAuth(): Promise<string> {
  const header = await getFirebaseAuthHeader();
  if (!header) throw new Error("User not authenticated");
  return header;
}

/**
 * Marker used by onopen to short-circuit onmessage / retry on a non-2xx.
 * We already reported the error via callbacks.onError; the top-level catch
 * checks for this to avoid double-reporting.
 */
class ServerResponseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ServerResponseError";
  }
}

/** ak-b5sv: non-number / NaN / negative → 0 (same rule as ak-dngn). */
function nonNegativeCount(v: unknown): number {
  return typeof v === "number" && Number.isFinite(v) && v > 0 ? v : 0;
}

/** Defensive shape check — a malformed preview falls back to the legacy card. */
function isConfirmPreview(p: unknown): p is ConfirmPreview {
  if (!p || typeof p !== "object") return false;
  const o = p as { op_label?: unknown; fields?: unknown };
  return (
    typeof o.op_label === "string" &&
    Array.isArray(o.fields) &&
    o.fields.every(
      (f) =>
        !!f &&
        typeof f === "object" &&
        typeof (f as { key?: unknown }).key === "string" &&
        typeof (f as { label?: unknown }).label === "string",
    )
  );
}

/**
 * POSTs a chat turn to /agent/chat and streams the SSE response through the
 * provided callbacks. Uses `@microsoft/fetch-event-source` rather than the
 * raw fetch() + response.body.getReader() pattern because iOS Safari / WebKit
 * has a known bug that aborts fetch-streamed POST responses after the first
 * flush if there's a silent gap before the second frame — which is exactly
 * what happens on the attachment path (backend spends N seconds vision-
 * processing images between the leading conversation_id event and the first
 * text token). The polyfill's WebKit fallback path bypasses the fetch-stream
 * layer entirely, so the connection stays open. (ak-7gs)
 */
export async function streamAgentChat(
  agentType: AgentType,
  messages: AgentMessage[],
  callbacks: StreamCallbacks,
  attachments?: string[],
  conversationId?: number,
  // ak-z8uc / ak-dixt / ak-te3o: server-signed confirm tokens echoed back
  // from prior confirm SSE events — the only confirmation path (the
  // legacy `confirmed_tools` name list is no longer sent; ak-lpdw).
  confirmedCalls?: string[],
  // ak-10f2 / ak-2ye9: confirm_ids the user cancelled THIS turn. The BE
  // revokes them before anything runs and emits outcome "cancelled".
  // Callers must send each id at most once (revocation is best-effort
  // across workers until ak-erkm).
  cancelledCalls?: string[],
  // ak-bs32 F8: aborting it closes the stream; the turn ends with onStopped.
  // The server may still finish the reply on its side (it isn't told).
  signal?: AbortSignal,
): Promise<void> {
  const authHeader = await getFirebaseAuth();
  // ak-ds0q: one terminal callback per turn; a silent close becomes an error.
  const settle = createTurnSettler(callbacks.onDone, callbacks.onError, callbacks.onStopped);
  if (signal?.aborted) {
    settle.stop();
    return;
  }

  try {
    await fetchEventSource(`${API_BASE_URL}agent/chat`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Firebase-ID": authHeader,
      },
      body: JSON.stringify({
        agent_type: agentType,
        messages,
        ...(confirmedCalls && confirmedCalls.length > 0
          ? { confirmed_calls: confirmedCalls }
          : {}),
        ...(cancelledCalls && cancelledCalls.length > 0
          ? { cancelled_calls: cancelledCalls }
          : {}),
        // Only include attachments when present — keeps the wire format clean and
        // lets older backends ignore the field entirely.
        ...(attachments && attachments.length > 0 ? { attachments } : {}),
        // conversation_id is omitted on a fresh chat (backend auto-creates and
        // emits the LEADING "conversation_id" SSE event); set on subsequent turns
        // to persist into the existing thread.
        ...(typeof conversationId === "number" ? { conversation_id: conversationId } : {}),
      }),
      // Default behaviour pauses the stream when the tab is backgrounded; the
      // chat turn is short-lived and pausing would look like a hang, so keep
      // the connection alive regardless of visibility.
      openWhenHidden: true,
      signal,
      onopen: async (response) => {
        // Match the pre-polyfill response.ok check. Draining response.text()
        // lets the connection close cleanly instead of dangling.
        // ak-p612: an expired session is a re-auth state, not a chat error.
        if (response.status === 401) reportIfSessionUnauthorized(401);
        if (!response.ok) {
          const errorText = await response.text().catch(() => "");
          settle.error(`Server error: ${response.status} - ${errorText}`);
          // Throwing here aborts the polyfill (no retry, no onmessage calls).
          throw new ServerResponseError(`HTTP ${response.status}`);
        }
      },
      onmessage: (ev) => {
        // The polyfill parses SSE framing itself and hands us the payload as
        // `ev.data` — the string that used to sit after "data: ", minus the
        // trailing "\n\n". Empty data lines (SSE keepalive `:` comments) come
        // through with ev.data === "".
        if (!ev.data || signal?.aborted) return;

        let event: SSEEvent;
        try {
          event = JSON.parse(ev.data);
        } catch {
          // Ignore malformed SSE lines (matches pre-polyfill behaviour).
          return;
        }
        event = normalizeSseEvent(event, ev.event);

        switch (event.type) {
          case "conversation_id":
            // Leading event — fires once at the top of the stream, before any
            // other event. Capture so FE can pin the id for subsequent turns.
            if (typeof event.id === "number") {
              callbacks.onConversationId?.(event.id);
            }
            break;
          case "text":
            callbacks.onText(event.content || "");
            break;
          case "tool_exec":
            callbacks.onToolExec(event.tool || "", event.input || {});
            break;
          case "consult":
            callbacks.onConsult?.({
              agent: event.agent,
              agent_label: event.agent_label,
              status: typeof event.status === "string" ? (event.status as string) : undefined,
              duration_ms: event.duration_ms,
            });
            break;
          case "confirm":
            callbacks.onConfirm(
              event.tool || "",
              event.input || {},
              event.message || "",
              event.destructiveness,
              // ak-z8uc: pass the server-signed confirm token through.
              // Undefined on pre-ak-dixt payloads; the AgentChat consumer
              // falls back to the legacy name-list path when absent.
              event.confirm_id,
              {
                preview: isConfirmPreview(event.preview) ? event.preview : undefined,
                reason: typeof event.reason === "string" ? event.reason : undefined,
              },
            );
            break;
          case "outcome":
            if (
              typeof event.confirm_id === "string" &&
              typeof event.status === "string"
            ) {
              callbacks.onOutcome?.({
                confirmId: event.confirm_id,
                tool: event.tool || "",
                status: event.status,
                recorded: event.recorded === true,
                message: event.message || "",
                ...(typeof event.revoked === "boolean" ? { revoked: event.revoked } : {}),
              });
            }
            break;
          case "partial_assistant":
            callbacks.onPartialAssistant?.(
              (event as unknown as { content: object[] }).content || []
            );
            break;
          case "done":
            settle.done(event.mutations || []);
            break;
          case "error":
            // fkqi F32: confirm_unavailable is sent mid-stream while the BE
            // keeps going; ending the turn here orphaned the rest of it.
            if (isNonTerminalError(event)) {
              callbacks.onNotice?.(event.message || "");
              break;
            }
            settle.error(event.message || "Unknown error");
            break;
          case "ingest_notice":
            callbacks.onIngestNotice?.({
              tool: event.tool || "",
              degradedDedupRows: nonNegativeCount(event.degraded_dedup_rows),
              dualTierTuples: nonNegativeCount(event.dual_tier_tuples),
            });
            break;
          case "file_attachment":
            // Agent produced a downloadable artifact mid-stream. Requires
            // all five fields to be present; a partial payload gets ignored
            // (defensive — matches the malformed-JSON silent-skip pattern
            // elsewhere in this loop).
            if (
              typeof event.url === "string" &&
              typeof event.name === "string" &&
              typeof event.size_bytes === "number" &&
              typeof event.mime_type === "string" &&
              typeof event.uuid === "string"
            ) {
              callbacks.onFileAttachment?.({
                url: event.url,
                name: event.name,
                size_bytes: event.size_bytes,
                mime_type: event.mime_type,
                uuid: event.uuid,
                // ak-wuln: optional extras; a missing or odd value is dropped,
                // never a reason to skip the card.
                ...optionalFileExtras(event),
              });
            }
            break;
        }
      },
      onerror: (err) => {
        // The polyfill's default is to retry with exponential backoff on any
        // error. The caller controls retries at a higher level, so throw here
        // to abort the polyfill's retry loop.
        if (err instanceof ServerResponseError) {
          // Already surfaced via onopen; just rethrow to abort.
          throw err;
        }
        settle.error(err instanceof Error ? err.message : String(err));
        throw err;
      },
    });
  } catch {
    // Every failure path already reported via settle.error. Swallow so
    // the caller's try/catch doesn't stack a second "Connection error: ..."
    // message on top of the one we already surfaced.
  }
  // The body ended without "done"/"error" (clean close, proxy idle timeout):
  // end the turn so the chat leaves its loading state.
  if (signal?.aborted) settle.stop();
  else settle.finish();
}
