import { Fragment, useState, useRef, useEffect, useLayoutEffect, useCallback } from "react";
import { useAmountsHidden } from "../../contexts/PrivacyContext";
import { maskAmountsInText } from "../../utils/maskAmounts";
import ReactMarkdown from "react-markdown";
// ak-551j: never fetch images from model output (exfil path); links open safely.
import { SAFE_MARKDOWN_COMPONENTS } from "../SafeMarkdown/safeMarkdown";
import rehypeMaskAmounts from "../../utils/rehypeMaskAmounts";
import remarkGfm from "remark-gfm";
import {
  streamAgentChat,
  uploadAttachment,
  listConversations,
  getConversation,
  deleteConversation as deleteConversationApi,
  AgentApiError,
  AgentType,
  AgentMessage,
  ServerConversationMessage,
  ServerAttachmentMeta,
  type ConfirmOutcome,
  type ConfirmPreview,
} from "../../services/agentService";
import { detachable } from "../../services/streamSettle";
import { optionalFileExtras } from "../../utils/fileCardMeta";
import { confirmBlockedReason, confirmReasonNote, formatPreviewField, opVerb, OUTCOME_ICON } from "./confirmPreviewFormat";
import { confirmKey, enqueueConfirm, removeConfirm } from "./confirmQueue";
import { assistantTurnContent } from "./turnContent";
import { historyForApi } from "./apiHistory";
import { commandWaitsForReply, decisionSends, tokensAfterTurn } from "./turnRules";
import { consultStep, pageDataMutations, type Step } from "./consultStep";
import DegradedDedupBanner from "../DegradedDedupBanner/DegradedDedupBanner";
import styles from "./AgentChat.module.scss";
import { useAgentChatBridge } from "../../contexts/AgentChatBridgeContext";
import { commandIsFor } from "../../utils/agentCommandTarget";
import { useMessage } from "../../contexts/MessageContext";
import FileAttachmentCard from "./FileAttachmentCard";
import { decisionLine, decisionTurn } from "./decisionTurn";
import { composerHeightPx, readComposerMetrics } from "./composerSize";
import { FAILED_TURN_TITLE, failedTurnDetail, retryTextFor, type FailedTurn } from "./failedTurn";
import { STOPPED_NOTE, STOPPED_TURN_TEXT, stopAllowed } from "./stoppedTurn";
import useModalA11y from "../../hooks/useModalA11y";
import {appendDraft} from "../../utils/draftInput.ts";
import {
  ATTACHMENT_ACCEPT,
  ATTACHMENT_KINDS_LABEL,
  ATTACHMENT_MAX_COUNT,
  ATTACHMENT_MAX_SIZE,
  agentSupportsAttachments,
  attachmentIcon,
  canonicalAttachmentType,
} from "./attachmentPolicy";

const formatBytes = (bytes: number): string => {
  if (bytes < 1024) return `${bytes}B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)}KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)}MB`;
};

// All AgentType values — used to retire the dead localStorage cache once
// per session (ak-5v9 dropped localStorage as the primary store).
const ALL_AGENT_TYPES: AgentType[] = ["investment", "transaction", "freelance", "main"];
const STORAGE_KEY_PREFIX = "agent-chat-history-";

/**
 * Attachment metadata persisted on a sent ChatMessage so its pills can re-render
 * on history reload. The id here is the backend uuid — single-use and already
 * cleaned up server-side by the time we render history, so when `expired` is
 * true the pill is purely informational (no preview-fetch, no re-attach).
 */
interface AttachmentMeta {
  id: string;
  filename: string;
  size: number;
  contentType: string;
  // True when the meta was loaded from server history; the /tmp file no longer
  // exists (single-use per turn + 1h sweeper), so the pill is purely a record
  // of what was attached — styled to make that obvious.
  expired?: boolean;
}

/**
 * In-flight or staged attachment in the input area (pre-send). Status drives
 * the pill appearance: spinner while uploading, normal chip when ready, red
 * border (clickable to retry) when failed. `tempId` is a client-side handle so
 * we can update the right entry as async uploads resolve.
 */
interface PendingAttachment {
  tempId: string;
  file: File;
  filename: string;
  size: number;
  contentType: string;
  status: "uploading" | "ready" | "error";
  attachmentId?: string;
  error?: string;
}

interface AgentChatProps {
  agentType: AgentType;
  onMutation: (mutations: string[]) => void;
}

/**
 * A single block inside a message body — either a chunk of text (rendered
 * through markdown) or an agent-produced file attachment (rendered as a
 * FileAttachmentCard). Assistant messages that produced attachments during
 * streaming carry the interleaved blocks so the card lands at the position
 * in the narrative where the file was produced, not tacked at the end.
 */
export type MessageBlock =
  | { type: "text"; text: string }
  | ({ type: "file_attachment" } & import("./FileAttachmentCard").AgentFileAttachment);

interface ChatMessage {
  role: "user" | "assistant";
  // A plain string is the legacy shape — pure-text assistant/user messages
  // stay strings for backwards compatibility with existing renders. When an
  // assistant message picked up one or more file attachments during
  // streaming (or from a loaded history that carries them), content is an
  // interleaved block array instead.
  content: string | MessageBlock[];
  // Only set on user messages that were sent with one or more attachments.
  // Rendered as pills above the bubble content; not echoed to the API
  // (the API receives the ids out-of-band via streamAgentChat's attachments param).
  attachments?: AttachmentMeta[];
  // ak-wzgi (I6): finished tool steps for this assistant reply (display
  // only — never sent back to /agent/chat).
  // ak-zc6n: a step is a tool label (string) or a structured consult step.
  steps?: Step[];
  // ak-zwp0 F7: set on the error message of a failed turn (display only;
  // the content keeps the "Error: …" text the history always had).
  failed?: FailedTurn;
  // ak-bs32 F8: the user stopped this reply (display only; content keeps
  // what streamed, or STOPPED_TURN_TEXT when nothing had).
  stopped?: boolean;
}

interface ConfirmState {
  tool: string;
  input: Record<string, unknown>;
  message: string;
  // ak-oa9g: BE-authoritative destructiveness classification from the
  // confirm SSE event (ak-npdf). Optional for backward-compat with
  // pre-ak-npdf payloads; when absent, the render falls back to the
  // legacy startsWith("delete") name heuristic at the compute site.
  destructiveness?: "destructive" | "mutation" | "read";
  // ak-z8uc / ak-dixt (BE): server-signed HMAC confirm token minted
  // per tool-use that the FE echoes back on the retry turn as
  // `confirmed_calls: [confirmId, …]`. Since ak-te3o the BE only
  // authorises destructive tools via this token; a card without one
  // can't be applied (ak-lpdw renders it without a Confirm button).
  confirmId?: string;
  // ak-10f2 / ak-2ye9: structured preview (absent on older BEs → legacy
  // single-string card) and the gate reason.
  preview?: ConfirmPreview;
  reason?: string;
}

/**
 * ak-10f2: a decided proposal, kept OUT of `messages` (so it never reaches
 * the /agent/chat payload) and rendered before the message at
 * `beforeIndex`. The outcome line fills in when the BE's `outcome` event
 * for `confirmId` arrives.
 */
interface ProposalRecord {
  id: string;
  confirmId?: string;
  tool: string;
  opLabel: string;
  verb: string;
  decision: "confirmed" | "cancelled";
  beforeIndex: number;
  outcome?: ConfirmOutcome;
}

/**
 * ak-cvqr / ak-b5sv: one degraded-dedup banner per assistant turn, summing
 * every `ingest_notice` (one per scan-tool call) in that turn. Anchored
 * like ProposalRecord so it never enters the /agent/chat payload.
 */
interface IngestNoticeRecord {
  id: string;
  beforeIndex: number;
  count: number;
  dismissed: boolean;
}

const TOOL_LABELS: Record<string, string> = {
  fetch_portfolio_summary: "Fetching portfolio summary",
  fetch_user_securities: "Fetching securities",
  fetch_security_transactions: "Fetching transactions",
  search_securities: "Searching securities",
  fetch_security_rate: "Fetching rate",
  insert_investment: "Inserting investment",
  delete_single_investment: "Deleting investment",
  delete_all_investments: "Deleting all investments",
  fetch_epg_data: "Fetching EPG data",
  fetch_kite_holdings: "Fetching Kite holdings",
  fetch_kite_positions: "Fetching Kite positions",
  sync_kite_holdings: "Syncing Kite holdings",
  fetch_transactions: "Fetching transactions",
  fetch_calendar_transactions: "Fetching calendar data",
  update_transaction: "Updating transaction",
  fetch_opted_banks: "Fetching banks",
  fetch_file_details: "Fetching file details",
  scan_emails_for_transactions: "Scanning emails",
  scan_statements: "Scanning statements",
  delete_file: "Deleting file",
  create_invoice: "Creating invoice",
  get_invoices: "Fetching invoices",
  get_invoice_by_number: "Fetching invoice",
  update_invoice: "Updating invoice",
  delete_invoice: "Deleting invoice",
  // ak-rj34 (BE ak-e1xj): gated write, confirm card op "payment".
  record_payment: "Recording payment",
  create_customer: "Creating customer",
  get_customers: "Fetching customers",
  update_customer: "Updating customer",
  delete_customer: "Deleting customer",
  get_dashboard_analytics: "Fetching analytics",
  get_earnings_by_date_range: "Fetching earnings",
  fetch_epg_rates: "Fetching EPG rates",
  fetch_investment_history: "Fetching investment history",
  get_jobs_status: "Checking job status",
  trigger_rate_refresh: "Triggering rate refresh",
  get_rate_freshness: "Checking rate freshness",
};

const AGENT_TITLES: Record<AgentType, string> = {
  investment: "Investment Assistant",
  transaction: "Transaction Assistant",
  freelance: "Freelance Assistant",
  // ak-8yzz: the cross-domain main Assistant (BE ak-ajn2).
  main: "Assistant",
};

// ak-wzgi (I2): design subtitles. The investment line ("never places
// trades") is checked against BE agent_tools.INVESTMENT_TOOLS — no order /
// GTT / alert-creating tool exists (get_kite_gtts / get_kite_alerts read only).
const AGENT_SUBTITLES: Record<AgentType, string> = {
  investment: "Records, reads and researches your portfolio — never places trades",
  transaction: "Searches, sums and explains your ledger",
  freelance: "Invoices, customers and earnings",
  // ak-8yzz: consults the three. ak-86w4 (fkqi F11): main also carries the
  // write tools (BE MAIN_WRITE_TOOL_NAMES: record, edit, delete), each run
  // only after a confirm card, so it must not claim to make no changes.
  main: "Reads across transactions, invoices and investments — asks the specialist assistants for detail; changes anything only after you confirm",
};

// ak-wzgi (I4): empty-state prompt groups. Every prompt maps to a real BE
// tool for that agent (agent_tools.py). ak-0l9f: re-checked against the
// ak-v7mb inventory (realized P&L has no fiscal-year filter; opted banks
// lists supported banks, not the user's own). Clicking SENDS at once (live
// behaviour, lead: until the Overseer decides on "fill, do not send").
const CAPABILITIES: Record<AgentType, { label: string; icon: string; items: string[] }[]> = {
  investment: [
    { label: "Record", icon: "ph-plus-circle", items: ["I want to add a new Mutual Fund investment.", "I want to add a new PPF deposit."] },
    { label: "Read your portfolio", icon: "ph-chart-pie-slice", items: ["What's my MF allocation right now?", "How much profit have I booked on closed stock trades?"] },
    { label: "Research · cited", icon: "ph-globe-simple", items: ["What news moved my top holding this week?", "What's the current repo rate?"] },
    { label: "Kite & monitoring", icon: "ph-plugs", items: ["My Kite token is expired — give me the reconnect link.", "What are my open GTTs and how close are they to firing?"] },
    { label: "Emails & statements", icon: "ph-envelope-simple", items: ["Find my latest NPS statement email and show me the balance."] },
  ],
  transaction: [
    { label: "Search & sum", icon: "ph-magnifying-glass", items: ["How much did I spend on food delivery last month?", "Show my largest debits this week."] },
    { label: "Statements & emails", icon: "ph-envelope-simple", items: ["Which banks can Akkountant read statements from?", "Scan my emails for new transactions."] },
  ],
  freelance: [
    { label: "Invoices", icon: "ph-receipt", items: ["Which invoices are overdue?", "Draft a follow-up for my oldest overdue invoice."] },
    { label: "Earnings", icon: "ph-chart-line-up", items: ["How much did I earn this quarter?", "Who are my top customers by revenue?"] },
  ],
  // ak-8yzz: each prompt maps to a BE MAIN_READ_TOOL_NAMES tool (or ask_agent).
  main: [
    { label: "Across your money", icon: "ph-squares-four", items: ["What are my account balances and how is my portfolio split right now?", "Did my last invoice payment reach the bank?"] },
    { label: "Spending & income", icon: "ph-receipt", items: ["How much did I spend by category last month?", "Is anything waiting for my review?"] },
    { label: "Invoices & investments", icon: "ph-chart-line-up", items: ["Who owes me money, and how overdue is it?", "What are my investment returns so far?"] },
  ],
};

// ak-wzgi (I4): what the agent can't do — investment only (the design's
// note), verified against INVESTMENT_TOOLS. The design's "scanned PDFs need
// a text layer" line is left out: not verifiable from the tool list.
const AGENT_LIMITS: Partial<Record<AgentType, string>> = {
  investment:
    "Can't place or modify orders, GTTs or alerts, edit cost basis directly, or read bank transactions (that's the Transactions assistant).",
};

// ak-wzgi (I12): two follow-up suggestions above the composer.
const COMPOSER_PROMPTS: Record<AgentType, string[]> = {
  investment: ["What's my MF allocation right now?", "My Kite token is expired — give me the reconnect link."],
  transaction: ["Show my largest debits this week.", "How much did I spend last month?"],
  freelance: ["Which invoices are overdue?", "How much did I earn this quarter?"],
  main: ["What are my account balances?", "Who owes me money right now?"],
};

// ak-wzgi (I1): at this width the panel docks beside the page instead of
// covering it (design: docked aside, page stays usable).
// cgxj T9 (Overseer): from 1100px, so iPad landscape (1180) gets a ~380px
// panel beside a ~800px page; 1024 stays an overlay. Keep in step with
// index.css `body.agent-docked`.
const DOCK_MIN_WIDTH = 1100;
const DOCK_QUERY = `(min-width: ${DOCK_MIN_WIDTH}px)`;

// One-shot per browser session: clear the legacy localStorage cache that
// ak-5v9 retires. Idempotent thereafter — repeated calls are no-ops once the
// keys are gone.
let legacyCacheCleared = false;
// ak-8yzz: how many drawers are docked right now (see the dock effect).
let dockedCount = 0;
// ak-dsva: same refcount for the full-screen (overlay) drawer, so the toast
// region can move off the composer while one is open (index.css).
let overlayCount = 0;

// ak-dsva: the drawer's "past chats" errors, in words (never the raw
// service message, e.g. "listConversations failed: 404").
type ConversationsErrorKind = "list" | "open" | "delete";
const CONVERSATIONS_ERROR_COPY: Record<ConversationsErrorKind, string> = {
  list: "Couldn't load your past chats.",
  open: "Couldn't open that chat. Try again.",
  delete: "Couldn't delete that chat. It's back in the list.",
};
const clearLegacyLocalStorageCache = () => {
  if (legacyCacheCleared) return;
  try {
    for (const agent of ALL_AGENT_TYPES) {
      localStorage.removeItem(`${STORAGE_KEY_PREFIX}${agent}`);
    }
  } catch {
    // Defensive: localStorage can throw in private mode / quota-exhausted.
    // Ignoring is fine — we'll just retry next mount.
  }
  legacyCacheCleared = true;
};

/**
 * Transform a server attachments_meta entry into the camelCase shape the UI
 * components use. Stamped `expired: true` because by the time the FE reloads
 * conversation history the underlying /tmp upload has been swept and the id
 * cannot resolve back to a file.
 */
const transformServerAttachment = (
  meta: ServerAttachmentMeta
): AttachmentMeta => ({
  id: meta.attachment_id,
  filename: meta.filename,
  size: meta.size,
  contentType: meta.content_type,
  expired: true,
});

const transformServerMessages = (
  serverMessages: ServerConversationMessage[]
): ChatMessage[] =>
  serverMessages.map((m) => {
    // Agent-produced attachments on a past assistant message → build a
    // block-array content so the FileAttachmentCards render alongside the
    // text on history load. History doesn't carry positional info (BE
    // stores the flat list separately from the text), so cards render
    // AFTER the text in a single group — same as any legacy assistant
    // message but with an extra file section beneath.
    const hasAgentAttachments =
      m.role === "assistant" &&
      Array.isArray(m.agent_attachments) &&
      m.agent_attachments.length > 0;

    const content: ChatMessage["content"] = hasAgentAttachments
      ? [
          ...(m.content ? [{ type: "text" as const, text: m.content }] : []),
          ...(m.agent_attachments ?? []).map((a) => ({
            type: "file_attachment" as const,
            url: a.url,
            name: a.name,
            size_bytes: a.size_bytes,
            mime_type: a.mime_type,
            uuid: a.uuid,
            // ak-wuln: expiry + row count when the BE sends them (ak-0bwn).
            ...optionalFileExtras(a),
          })),
        ]
      : m.content;

    return {
      role: m.role,
      content,
      ...(m.attachments_meta && m.attachments_meta.length > 0
        ? { attachments: m.attachments_meta.map(transformServerAttachment) }
        : {}),
    };
  });

const AgentChat = ({ agentType, onMutation }: AgentChatProps) => {
  // ak-glom (review M2): Hide amounts masks rupee amounts in what the chat
  // DISPLAYS (replies, the live stream, steps, your own bubbles). Stored and
  // sent text is untouched. Chat text isn't truncated (large maxLen).
  const { amountsHidden } = useAmountsHidden();
  const shown = (t: string): string => (amountsHidden ? maskAmountsInText(t, 200_000) : t);
  // ak-2n75: markdown replies are masked AFTER rendering (per block, across
  // bold / code / table cells), so markup can't split a value past the mask.
  const markdownMask = amountsHidden ? [rehypeMaskAmounts] : [];
  const [isOpen, setIsOpen] = useState(false);
  const [isWide, setIsWide] = useState<boolean>(
    () => typeof window !== "undefined" && !!window.matchMedia?.(DOCK_QUERY).matches,
  );
  // ak-wzgi (I10): this thread was loaded from server history.
  const [loadedFromHistory, setLoadedFromHistory] = useState(false);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [inputText, setInputText] = useState("");
  const [isLoading, setIsLoading] = useState(false);
  const [streamedText, setStreamedText] = useState("");
  const [activeTool, setActiveTool] = useState<string | null>(null);
  // ak-ffhu m1: pending confirm cards, in arrival order, each with its own
  // token. A turn can propose several gated writes; none may be dropped.
  const [confirmQueue, setConfirmQueue] = useState<ConfirmState[]>([]);
  // ak-z8uc / ak-dixt / ak-te3o: server-signed HMAC confirm tokens the BE
  // mints per tool-use — the only confirmation path (the legacy
  // confirmed_tools name list was retired by ak-te3o; ak-lpdw).
  const [confirmedCalls, setConfirmedCalls] = useState<string[]>([]);
  // ak-10f2: decided proposals + their outcome lines.
  const [proposals, setProposals] = useState<ProposalRecord[]>([]);
  const [ingestNotices, setIngestNotices] = useState<IngestNoticeRecord[]>([]);
  // ak-10f2 / ak-2ye9 delta 5: confirm_ids the user cancelled. Revocation
  // is best-effort across BE workers (until ak-erkm), so a cancelled id is
  // NEVER sent again — not in confirmed_calls, not in cancelled_calls.
  // Session-lifetime on purpose (survives conversation switches).
  const cancelledIdsRef = useRef<Set<string>>(new Set());
  // ak-wzyv: set by handleConfirm; cleared on the first render with no reply
  // streaming (the send finished, or none started).
  const decisionInFlightRef = useRef(false);
  // ak-bs32 F8: the in-flight turn's abort, and whether Stop is offered for it.
  const turnAbortRef = useRef<AbortController | null>(null);
  const [stoppable, setStoppable] = useState(false);
  // ak-1fh: leaving the page (these chats unmount with it) detaches an
  // in-flight reply: it keeps running so the server saves all of it, but its
  // callbacks stop calling into the gone page. Stop still aborts on purpose.
  const detachedRef = useRef(false);
  useEffect(() => {
    detachedRef.current = false;
    return () => {
      detachedRef.current = true;
    };
  }, []);
  useEffect(() => {
    if (!isLoading) decisionInFlightRef.current = false;
  });
  const [isRecording, setIsRecording] = useState(false);
  const [activeConversationId, setActiveConversationId] = useState<number | null>(null);
  const [conversationsLoading, setConversationsLoading] = useState(false);
  const [conversationsError, setConversationsError] = useState<ConversationsErrorKind | null>(null);

  const [pendingAttachments, setPendingAttachments] = useState<PendingAttachment[]>([]);

  const {
    command,
    clearCommand,
    conversationsFor,
    setConversations,
    upsertConversation,
    removeConversation,
    openAgent,
    setOpenAgent,
  } = useAgentChatBridge();
  // ak-z8uc: toast surface for the token-expired recovery path —
  // used by the onError handler when the BE rejects a stale confirm
  // token so the overseer gets a one-liner nudge to re-confirm.
  const { setPayload } = useMessage();
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  // ak-zwp0 F6: the composer grows with its text, within the CSS
  // min-height / max-height (it scrolls past the max).
  const fitComposer = useCallback(() => {
    const el = inputRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${composerHeightPx(readComposerMetrics(el, getComputedStyle(el)))}px`;
  }, []);
  useLayoutEffect(() => {
    fitComposer();
  }, [inputText, isOpen, fitComposer]);
  // The width (wrapping) and the max-height (short-viewport rule) change on
  // rotate / resize, so refit then too.
  useEffect(() => {
    window.addEventListener("resize", fitComposer);
    window.addEventListener("orientationchange", fitComposer);
    return () => {
      window.removeEventListener("resize", fitComposer);
      window.removeEventListener("orientationchange", fitComposer);
    };
  }, [fitComposer]);
  const recognitionRef = useRef<SpeechRecognition | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  // FE-7 (ak-6lyp) a11y plumbing — drawer panel + initial-focus target
  // consumed by useModalA11y below.
  const drawerRef = useRef<HTMLDivElement>(null);

  // Focus / restore / tab-trap wired via the shared hook. The initial
  // focus target is the composer textarea — that's the dialog's primary
  // interaction surface, and dropping the user there matches how chat UIs
  // behave elsewhere (Slack, Teams, ChatGPT). Esc-to-close is NOT handled
  // by the hook (chat may want Esc to clear a draft rather than close);
  // the backdrop click already provides the explicit close.
  // ak-wzgi (I1): track the dock breakpoint.
  useEffect(() => {
    const mq = window.matchMedia?.(DOCK_QUERY);
    if (!mq) return;
    const onChange = () => setIsWide(mq.matches);
    onChange();
    mq.addEventListener?.("change", onChange);
    return () => mq.removeEventListener?.("change", onChange);
  }, []);
  const docked = isOpen && isWide;
  // Docked → the page reserves room for the panel (index.css
  // `body.agent-docked`); the drawer stays an overlay on narrow screens.
  // ak-8yzz: two drawers can hand over (main ↔ page), so the class is
  // reference-counted — one closing never strips it from the other.
  useEffect(() => {
    if (!docked) return;
    dockedCount += 1;
    document.body.classList.add("agent-docked");
    return () => {
      dockedCount = Math.max(0, dockedCount - 1);
      if (dockedCount === 0) document.body.classList.remove("agent-docked");
    };
  }, [docked]);

  // ak-dsva: overlay drawer on narrow screens → body.agent-overlay-open plus
  // --agent-composer-h, so toasts stack just above the composer instead of
  // over it (and never over the drawer's title / close button).
  const overlayOpen = isOpen && !isWide;
  const composerRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!overlayOpen) return;
    overlayCount += 1;
    document.body.classList.add("agent-overlay-open");
    const el = composerRef.current;
    const ro = el && typeof ResizeObserver !== "undefined"
      ? new ResizeObserver(() => {
          document.body.style.setProperty("--agent-composer-h", `${Math.ceil(el.getBoundingClientRect().height)}px`);
        })
      : null;
    if (el && ro) ro.observe(el);
    return () => {
      ro?.disconnect();
      overlayCount = Math.max(0, overlayCount - 1);
      if (overlayCount === 0) {
        document.body.classList.remove("agent-overlay-open");
        document.body.style.removeProperty("--agent-composer-h");
      }
    };
  }, [overlayOpen]);
  // ak-dsva: the overlay drawer follows the VISUAL viewport, so the on-screen
  // keyboard shrinks it and the composer stays above the keys (iOS does not
  // resize the layout viewport for the keyboard).
  const [visualBox, setVisualBox] = useState<{top: number; height: number} | null>(null);
  useEffect(() => {
    const vv = typeof window !== "undefined" ? window.visualViewport : null;
    if (!overlayOpen || !vv) {
      setVisualBox(null);
      return;
    }
    const sync = () => setVisualBox({top: vv.offsetTop, height: vv.height});
    sync();
    vv.addEventListener("resize", sync);
    vv.addEventListener("scroll", sync);
    return () => {
      vv.removeEventListener("resize", sync);
      vv.removeEventListener("scroll", sync);
    };
  }, [overlayOpen]);

  // ak-8yzz: one drawer open at a time. Opening claims the bridge slot; a
  // drawer that is open when another claims it closes itself.
  useEffect(() => {
    if (isOpen) setOpenAgent(agentType);
  }, [isOpen, agentType, setOpenAgent]);
  useEffect(() => {
    if (openAgent && openAgent !== agentType) setIsOpen(false);
  }, [openAgent, agentType]);

  // Docked is non-modal (the page stays usable) → no focus trap there.
  useModalA11y({
    open: isOpen && !isWide,
    panelRef: drawerRef,
    firstFocusableRef: inputRef as React.RefObject<HTMLElement>,
    onBack: () => setIsOpen(false),
    backGroup: "assistant-drawer",
  });

  const attachmentsEnabled = agentSupportsAttachments(agentType);
  const hasUploadingAttachment = pendingAttachments.some(
    (p) => p.status === "uploading"
  );
  const readyAttachmentCount = pendingAttachments.filter(
    (p) => p.status === "ready"
  ).length;

  const refreshConversations = useCallback(
    async (agent: AgentType) => {
      setConversationsLoading(true);
      setConversationsError(null);
      try {
        const list = await listConversations(agent);
        setConversations(list, agent);
        // First successful sync per session retires the legacy cache keys; no
        // migration of those chats (Overseer-approved drop).
        clearLegacyLocalStorageCache();
      } catch {
        setConversationsError("list");
      } finally {
        setConversationsLoading(false);
      }
    },
    [setConversations]
  );

  // Reset per-conversation state and fetch the server list on mount /
  // agentType change. The localStorage primary store is retired (ak-5v9) —
  // GET /agent/conversations is authoritative; we accept the cold-fetch cost
  // for correctness.
  useEffect(() => {
    setActiveConversationId(null);
    setMessages([]);
    setLoadedFromHistory(false);
    // Stops consumed tokens from accumulating across agent-type /
    // conversation switches (BE enforces one-time-use + TTL anyway).
    setConfirmedCalls([]);
    setConfirmQueue([]);  // ak-ds0q
    setProposals([]);
    setIngestNotices([]);
    setPendingAttachments([]);
    void refreshConversations(agentType);
  }, [agentType, refreshConversations]);

  const startNewChat = useCallback(() => {
    if (isLoading) return;
    setActiveConversationId(null);
    setMessages([]);
    setLoadedFromHistory(false);
    setConfirmedCalls([]);  // ak-z8uc m1
    setConfirmQueue([]);  // ak-ds0q: cards belong to the conversation they came from
    setProposals([]);
    setIngestNotices([]);
    setPendingAttachments([]);
  }, [isLoading]);

  const switchConversation = useCallback(
    async (id: number) => {
      if (isLoading || id === activeConversationId) return;
      // Optimistically set the active id so the active-chip styling responds
      // before the fetch resolves. If it 404s we drop it back to null; on
      // transient 5xx / network we surface the error but keep the row so the
      // user can retry.
      setActiveConversationId(id);
      setMessages([]);
      setLoadedFromHistory(false);
      setConfirmedCalls([]);  // ak-z8uc m1
      setConfirmQueue([]);  // ak-ds0q: cards belong to the conversation they came from
      setProposals([]);
      setIngestNotices([]);
      setPendingAttachments([]);
      setConversationsError(null);
      try {
        const conv = await getConversation(id);
        setMessages(transformServerMessages(conv.messages));
        setLoadedFromHistory(conv.messages.length > 0);
      } catch (err) {
        setActiveConversationId(null);
        if (err instanceof AgentApiError && err.status === 404) {
          // Confirmed gone (not owner / deleted) — evict from the list.
          removeConversation(id);
        } else {
          // Transient (5xx / network / auth blip) — keep the row so the user
          // can retry; surface the failure via the error banner.
          setConversationsError("open");
        }
      }
    },
    [isLoading, activeConversationId, removeConversation]
  );

  const handleDeleteConversation = useCallback(
    async (id: number) => {
      // Optimistic remove — server returns 200 with a `{message: ...}` body
      // on success (we don't consume the body); if it errors we surface it
      // via the error banner and refetch to repair state.
      removeConversation(id);
      if (activeConversationId === id) {
        setActiveConversationId(null);
        setMessages([]);
        setLoadedFromHistory(false);
        setConfirmedCalls([]);  // ak-z8uc m1
        setConfirmQueue([]);  // ak-ds0q: cards belong to the conversation they came from
        setProposals([]);
        setIngestNotices([]);
        setPendingAttachments([]);
      }
      try {
        await deleteConversationApi(id);
      } catch {
        setConversationsError("delete");
        // Reconcile against the server in case the optimistic remove diverged.
        void refreshConversations(agentType);
      }
    },
    [activeConversationId, agentType, refreshConversations, removeConversation]
  );

  const scrollToBottom = useCallback(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, []);

  useEffect(() => {
    scrollToBottom();
  }, [messages, streamedText, activeTool, confirmQueue, scrollToBottom]);

  // ── Attachment upload pipeline ────────────────────────────────────────────

  const uploadPending = useCallback(async (tempId: string, file: File) => {
    try {
      const attachment = await uploadAttachment(file);
      setPendingAttachments((prev) =>
        prev.map((p) =>
          p.tempId === tempId
            ? {
                ...p,
                status: "ready" as const,
                attachmentId: attachment.id,
                // Trust the server's sanitized filename / declared size / content_type
                // over what the browser claimed pre-upload.
                filename: attachment.filename,
                size: attachment.size,
                contentType: attachment.contentType,
              }
            : p
        )
      );
    } catch (err) {
      setPendingAttachments((prev) =>
        prev.map((p) =>
          p.tempId === tempId
            ? {
                ...p,
                status: "error" as const,
                error: err instanceof Error ? err.message : "Upload failed",
              }
            : p
        )
      );
    }
  }, []);

  const handleFilesPicked = useCallback(
    (files: FileList | null) => {
      if (!files || files.length === 0) return;
      const room = ATTACHMENT_MAX_COUNT - pendingAttachments.length;
      if (room <= 0) return;

      const accepted: PendingAttachment[] = [];
      for (let i = 0; i < files.length && accepted.length < room; i++) {
        const file = files[i];
        // Client-side validation mirrors the backend exactly. Wrong types / oversized
        // files surface as immediate error pills with a clear reason — no round trip.
        // ak-egfr: CSV/TXT/XLSX are decided by extension + alias list (BE ak-vllj).
        const contentType = canonicalAttachmentType(file.name, file.type);
        if (contentType === null) {
          accepted.push({
            tempId: crypto.randomUUID(),
            file,
            filename: file.name,
            size: file.size,
            contentType: file.type || "application/octet-stream",
            status: "error",
            error: `Unsupported file type (use ${ATTACHMENT_KINDS_LABEL})`,
          });
          continue;
        }
        if (file.size > ATTACHMENT_MAX_SIZE) {
          accepted.push({
            tempId: crypto.randomUUID(),
            file,
            filename: file.name,
            size: file.size,
            contentType,
            status: "error",
            error: "File exceeds 10 MB limit",
          });
          continue;
        }
        accepted.push({
          tempId: crypto.randomUUID(),
          file,
          filename: file.name,
          size: file.size,
          contentType,
          status: "uploading",
        });
      }

      setPendingAttachments((prev) => [...prev, ...accepted]);
      // Fire uploads only for entries that passed client-side validation.
      for (const pending of accepted) {
        if (pending.status === "uploading") {
          void uploadPending(pending.tempId, pending.file);
        }
      }
    },
    [pendingAttachments.length, uploadPending]
  );

  const triggerFilePicker = useCallback(() => {
    fileInputRef.current?.click();
  }, []);

  const removePending = useCallback((tempId: string) => {
    // We intentionally don't call a delete endpoint here — even successful
    // uploads sit in /tmp and the backend's 1-hour sweeper will collect them.
    // Keeps the API surface minimal and avoids a roundtrip when the user is
    // just second-guessing their selection.
    setPendingAttachments((prev) => prev.filter((p) => p.tempId !== tempId));
  }, []);

  const retryPending = useCallback(
    (tempId: string) => {
      const target = pendingAttachments.find((p) => p.tempId === tempId);
      if (!target) return;
      // Skip retry for client-side rejections (wrong type / oversized) — those
      // would fail again identically. User can remove and pick a different file.
      if (
        canonicalAttachmentType(target.filename, target.file.type) === null ||
        target.size > ATTACHMENT_MAX_SIZE
      ) {
        return;
      }
      setPendingAttachments((prev) =>
        prev.map((p) =>
          p.tempId === tempId
            ? { ...p, status: "uploading" as const, error: undefined }
            : p
        )
      );
      void uploadPending(tempId, target.file);
    },
    [pendingAttachments, uploadPending]
  );

  const buildMessagesForAPI = useCallback((): AgentMessage[] => {
    // ak-wzyv: text only for assistant files; a flag on user turns that
    // had attachments. fkqi F36: local error turns are left out (apiHistory.ts).
    return historyForApi(messages);
  }, [messages]);

  const sendMessage = useCallback(
    async (
      text?: string,
      // ak-z8uc MAJOR: explicit per-turn override for the just-
      // confirmed token/name. Threaded past the useCallback closure
      // so the retry POST body contains the token even on the SAME
      // tick as the setState that persists it for later turns.
      // Pre-fix the arming step relied on React batching the
      // setConfirmedCalls BEFORE the sendMessage closure read —
      // which was never guaranteed and MAY have been eating the
      // first-confirm click (BE then re-prompts; token lands on the
      // second click). The override argument closes the timing gap
      // deterministically. Reviewer-suggested shape.
      overrides?: { confirmCall?: string; cancelCall?: string },
    ) => {
      const messageText = text || inputText.trim();
      // Block sends while uploads are still in flight; lets a user with only
      // attachments-and-no-text fire as soon as the upload(s) finish.
      if (isLoading || hasUploadingAttachment) return;
      if (!messageText && readyAttachmentCount === 0) return;

      // Snapshot ready attachments for this turn, then clear the input row.
      // Errored / pending pills are dropped — they were never sent.
      const readyAttachments = pendingAttachments.filter(
        (p) => p.status === "ready" && p.attachmentId
      );
      const attachmentIds = readyAttachments.map((p) => p.attachmentId as string);
      const attachmentMeta: AttachmentMeta[] = readyAttachments.map((p) => ({
        id: p.attachmentId as string,
        filename: p.filename,
        size: p.size,
        contentType: p.contentType,
      }));

      const userMsg: ChatMessage = {
        role: "user",
        content: messageText,
        ...(attachmentMeta.length > 0 ? { attachments: attachmentMeta } : {}),
      };
      // Capture the post-append messages list so optimistic upsert below can
      // count correctly (state updates are async, can't read `messages` for
      // the new total).
      const messagesAfterSend = [...messages, userMsg];
      setMessages(messagesAfterSend);
      setInputText("");
      setPendingAttachments([]);
      setIsLoading(true);
      setStreamedText("");
      setActiveTool(null);
      const turnAbort = new AbortController();
      turnAbortRef.current = turnAbort;
      setStoppable(stopAllowed(messageText, Boolean(overrides)));
      // A new user message supersedes any pending cards; an Apply/Cancel
      // (overrides) decides one card and leaves the others in place.
      if (!overrides) setConfirmQueue([]);

      // Capture the conversation id at send-time. If the backend assigns one
      // via the leading SSE event, this ref holds it for the onDone hook so we
      // can refetch the list with the right placeholder.
      let conversationIdForTurn: number | null = activeConversationId;

      // Build API messages including the new user message
      const apiMessages: AgentMessage[] = [
        ...buildMessagesForAPI(),
        { role: "user", content: messageText },
      ];


      // ak-zwp0 F7: what Try again resends if this turn fails.
      const failedTurn: FailedTurn = {
        retryText: retryTextFor(messageText, attachmentIds.length > 0, Boolean(overrides)),
      };

      // ak-cvqr: this turn's degraded-dedup total (summed across notices).
      const noticeId = `ingest-${Date.now()}`;
      let turnDedupRows = 0;

      // ak-wzgi (I6): finished tool steps for this reply, in order.
      const turnSteps: Step[] = [];

      let fullText = "";
      // Per-turn accumulator that captures the interleaved order of text
      // and file_attachment blocks as SSE events arrive. Stays empty on
      // pure-text turns (onDone falls back to `fullText` as a string) —
      // only materializes when the agent produced at least one file, at
      // which point onDone commits the interleaved array as the final
      // assistant message's content.
      const turnBlocks: MessageBlock[] = [];
      // Text currently being accumulated into the "next" text block. When a
      // file_attachment event arrives, we flush this into a new text block
      // in turnBlocks and reset.
      let pendingText = "";
      const flushPendingText = () => {
        if (pendingText) {
          turnBlocks.push({ type: "text", text: pendingText });
          pendingText = "";
        }
      };

      // ak-z8uc MAJOR: build the effective per-turn lists. The
       // `overrides` arg lets handleConfirm inject the just-confirmed
       // token/name directly into THIS turn's POST body, independent
       // of whether the setState that persists it for subsequent
       // turns has landed yet. State setters still fire for the
       // multi-turn confirm history; the override only guarantees
       // the FIRST retry carries the arming result.
      // ak-10f2 delta 5: a cancelled id never rides along again.
      const effectiveCalls = (
        overrides?.confirmCall
          ? [...confirmedCalls, overrides.confirmCall]
          : confirmedCalls
      ).filter((c) => !cancelledIdsRef.current.has(c));
      // Sent exactly once — on the "No, cancel" turn that cancelled it.
      const cancelCalls = overrides?.cancelCall ? [overrides.cancelCall] : undefined;

      try {
        await streamAgentChat(
          agentType,
          apiMessages,
          detachable<Parameters<typeof streamAgentChat>[2]>({
          onConversationId: (id) => {
            // Pin the id for this turn + any follow-ups in this session. If
            // we already had one (existing convo), the backend should echo it
            // — overwriting with the same value is harmless.
            conversationIdForTurn = id;
            setActiveConversationId(id);
            // Optimistic placeholder so the chip appears immediately; refetch
            // after onDone replaces it with the server-derived title/count.
            // Narrow to string — user messages always carry string content in
            // the current design, but ChatMessage.content is now string |
            // MessageBlock[] (ak-cyo widened it for assistant-side files).
            // The typeof guard keeps the compiler honest without asserting.
            const firstUserContent = messagesAfterSend.find(
              (m) => m.role === "user"
            )?.content;
            const firstUserText =
              typeof firstUserContent === "string" ? firstUserContent : undefined;
            const placeholderTitle = firstUserText
              ? firstUserText.slice(0, 60)
              : attachmentMeta[0]?.filename.slice(0, 60) ?? "New chat";
            upsertConversation({
              id,
              title: placeholderTitle,
              agent_type: agentType,
              updated_at: new Date().toISOString(),
              msg_count: messagesAfterSend.length,
            });
          },
          onText: (content) => {
            fullText += content;
            pendingText += content;
            setStreamedText(fullText);
          },
          onToolExec: (tool) => {
            setActiveTool(tool);
            const label = TOOL_LABELS[tool] || tool;
            if (turnSteps[turnSteps.length - 1] !== label) turnSteps.push(label);
          },
          // ak-zc6n (BE ak-4lb5): one step per consult (never deduped).
          onConsult: (c) => {
            turnSteps.push(consultStep(c));
          },
          onConfirm: (tool, input, message, destructiveness, confirmId, extra) => {
            setActiveTool(null);
            // ak-2ye9 delta 3: "args_changed_since_confirm" arrives as a
            // brand-new proposal (new preview + confirm_id); the old id
            // later closes with outcome not_executed on its own record.
            setConfirmQueue((prev) =>
              enqueueConfirm(prev, {
                tool,
                input,
                message,
                destructiveness,
                confirmId,
                preview: extra?.preview,
                reason: extra?.reason,
              }),
            );
          },
          // fkqi F32: a blocked action (confirm_unavailable) is a notice;
          // the reply keeps streaming.
          onNotice: (message) => {
            if (message) setPayload({type: "warning", message});
          },
          onIngestNotice: (notice) => {
            if (notice.degradedDedupRows <= 0) return;
            turnDedupRows += notice.degradedDedupRows;
            const count = turnDedupRows;
            setIngestNotices((prev) => {
              const rest = prev.filter((n) => n.id !== noticeId);
              // Rendered just before this turn's assistant reply.
              return [
                ...rest,
                { id: noticeId, beforeIndex: messagesAfterSend.length, count, dismissed: false },
              ];
            });
          },
          onOutcome: (outcome) => {
            // Attach to the decided proposal it belongs to; a token whose
            // proposal finished must not be echoed on later turns.
            setProposals((prev) =>
              prev.map((p) =>
                p.confirmId === outcome.confirmId ? { ...p, outcome } : p,
              ),
            );
            setConfirmedCalls((prev) => prev.filter((c) => c !== outcome.confirmId));
            // Terminal for this id: never send it again (ak-2ye9 delta 5;
            // matters most when ak-u8c4 reports revoked:false).
            cancelledIdsRef.current.add(outcome.confirmId);
          },
          onDone: (mutations) => {
            setActiveTool(null);
            // Close any trailing text block so the final message content
            // includes text-after-last-file too.
            flushPendingText();
            // If the agent produced any file attachments this turn, commit
            // the interleaved block array; otherwise fall back to the plain
            // string content path so pure-text turns stay legacy-shape.
            const content = assistantTurnContent(turnBlocks, fullText);
            if (content !== null) {
              setMessages((prev) => [
                ...prev,
                {
                  role: "assistant" as const,
                  content,
                  ...(turnSteps.length ? { steps: [...turnSteps] } : {}),
                },
              ]);
              setStreamedText("");
            }
            setIsLoading(false);
            // Refetch the list so title / msg_count / updated_at land from
            // server truth. Only worth doing once we know the id (otherwise
            // the list is unchanged from this turn).
            if (conversationIdForTurn !== null) {
              void refreshConversations(agentType);
            }
            // ak-4xcu: remembering / forgetting a fact changes no page data.
            const pageMutations = pageDataMutations(mutations);
            if (pageMutations.length > 0) {
              onMutation(pageMutations);
            }
          },
          onError: (message) => {
            setActiveTool(null);
            setIsLoading(false);
            setStreamedText("");
            // ak-ds0q review M1: keep what already streamed (text and files),
            // then append the error, instead of wiping the partial reply.
            flushPendingText();
            const partial = assistantTurnContent(turnBlocks, fullText);
            if (partial !== null) {
              setMessages((prev) => [
                ...prev,
                {
                  role: "assistant" as const,
                  content: partial,
                  ...(turnSteps.length ? { steps: [...turnSteps] } : {}),
                },
              ]);
            }
            // ak-z8uc: detect token-expired / token-rejected rejections
            // from ak-dixt's HMAC verify so we can surface a short toast
            // + clear the stale token list. Loose substring match on
            // "confirm" + ("expired" OR "token") to be robust across BE
            // phrasings without coupling to the exact error string.
            const lower = String(message || "").toLowerCase();
            const isConfirmTokenReject =
              lower.includes("confirm") &&
              (lower.includes("expired") ||
                lower.includes("token") ||
                lower.includes("verify"));
            if (isConfirmTokenReject) {
              // Drop the stale token(s) so the retry path re-prompts
              // the user from scratch rather than echoing a dead token
              // on the next send.
              setConfirmedCalls([]);
              setPayload({
                type: "error",
                message:
                  "Confirmation expired. Please re-confirm the action to continue.",
              });
            }
            // A confirm-token reject is redone from a fresh card, never by resending.
            setMessages((prev) => [
              ...prev,
              {
                role: "assistant",
                content: `Error: ${message}`,
                failed: isConfirmTokenReject ? { retryText: null } : failedTurn,
              },
            ]);
          },
          onStopped: () => {
            setActiveTool(null);
            setIsLoading(false);
            setStreamedText("");
            // Keep what already streamed (text and files), marked as stopped.
            flushPendingText();
            const partial = assistantTurnContent(turnBlocks, fullText);
            setMessages((prev) => [
              ...prev,
              {
                role: "assistant" as const,
                content: partial ?? STOPPED_TURN_TEXT,
                ...(turnSteps.length ? { steps: [...turnSteps] } : {}),
                stopped: true,
              },
            ]);
            if (conversationIdForTurn !== null) {
              void refreshConversations(agentType);
            }
          },
          onFileAttachment: (attachment) => {
            // Flush any text that streamed before this event into its own
            // block, then append the file block. The next onText call starts
            // a fresh text block via the pendingText reset in flush.
            flushPendingText();
            turnBlocks.push({
              type: "file_attachment",
              ...attachment,
            });
          },
          }, () => detachedRef.current),
          attachmentIds.length > 0 ? attachmentIds : undefined,
          activeConversationId ?? undefined,
          // ak-z8uc / ak-te3o: server-signed tokens are the only
          // confirmation path. `effectiveCalls` merges any
          // `overrides.confirmCall` from the arming step with the
          // persisted-tokens list so the first retry doesn't rely on
          // the setState landing before this closure reads it.
          effectiveCalls.length > 0 ? effectiveCalls : undefined,
          cancelCalls,
          turnAbort.signal,
        );
      } catch (err) {
        setIsLoading(false);
        setStreamedText("");
        setMessages((prev) => [
          ...prev,
          {
            role: "assistant",
            content: `Connection error: ${err instanceof Error ? err.message : "Unknown error"}`,
            failed: failedTurn,
          },
        ]);
      } finally {
        if (turnAbortRef.current === turnAbort) turnAbortRef.current = null;
        // fkqi F38: whatever the turn's end (done, error, stop, throw), the
        // tokens it carried are spent; never re-send one on a later turn.
        if (effectiveCalls.length > 0) {
          setConfirmedCalls((prev) => tokensAfterTurn(prev, effectiveCalls));
        }
        // ak-1fh: a reply that finished after its page was left skipped every
        // (detached) callback, including the list refresh. The shared list
        // outlives this chat, so refresh it here; onMutation stays skipped.
        if (detachedRef.current) void refreshConversations(agentType);
      }
    },
    [
      inputText,
      isLoading,
      hasUploadingAttachment,
      readyAttachmentCount,
      pendingAttachments,
      messages,
      activeConversationId,
      agentType,
      confirmedCalls,
      buildMessagesForAPI,
      onMutation,
      refreshConversations,
      upsertConversation,
    ]
  );

  const handleConfirm = useCallback(
    (confirmDialog: ConfirmState, approved: boolean) => {
      // One decision per turn: the buttons are disabled while a reply
      // streams, and sendMessage would drop a send made now.
      if (isLoading) return;
      // fkqi review B-m2: nor while an attachment uploads (sendMessage would
      // drop the send after the token was armed and the card removed).
      if (hasUploadingAttachment) return;
      // ak-bs32 F12: never send a confirm the BE would reject (unread date).
      if (approved && confirmBlockedReason(confirmDialog.preview) !== null) return;
      // ak-wzyv: two clicks in the same tick (two cards) both see the old
      // isLoading; the ref lets only the first one through.
      if (decisionInFlightRef.current) return;
      decisionInFlightRef.current = true;

      const token = confirmDialog.confirmId && confirmDialog.confirmId.length > 0
        ? confirmDialog.confirmId
        : undefined;
      // fkqi F48: record a decision only when a request goes out. A Confirm
      // with no usable token sends nothing (guard; the card shows no Confirm
      // then), so it must not leave "You confirmed" in the thread, nor hold
      // the in-flight ref (nothing would ever release it).
      if (!decisionSends(approved, token, cancelledIdsRef.current, hasUploadingAttachment)) {
        decisionInFlightRef.current = false;
        return;
      }
      const isDestructive =
        confirmDialog.destructiveness === "destructive" ||
        (confirmDialog.destructiveness === undefined &&
          confirmDialog.tool.startsWith("delete"));
      // ak-10f2: keep a record of the decision in the thread; its outcome
      // line fills in from the BE `outcome` event (token path only).
      setProposals((prev) => [
        ...prev,
        {
          id: `${token ?? confirmDialog.tool}-${Date.now()}`,
          confirmId: token,
          tool: confirmDialog.tool,
          opLabel: confirmDialog.preview?.op_label || TOOL_LABELS[confirmDialog.tool] || confirmDialog.tool,
          verb: opVerb(confirmDialog.preview, isDestructive),
          decision: approved ? "confirmed" : "cancelled",
          // Rendered right after the "Yes, proceed / No, cancel" user
          // message that sendMessage appends below.
          beforeIndex: messages.length + 1,
        },
      ]);

      if (approved) {
        // ak-z8uc / ak-dixt: prefer the server-signed token path; the
        // just-confirmed value rides as an explicit override so the
        // retry's POST body carries it regardless of setState timing.
        // ak-lpdw: token-only since ak-te3o. A card without a token has
        // no Confirm button (see the render), so this is just a guard.
        if (token && !cancelledIdsRef.current.has(token)) {
          setConfirmedCalls((prev) => [...prev, token]);
          sendMessage(`Yes, proceed with ${confirmDialog.tool}`, {
            confirmCall: token,
          });
        }
      } else if (token && !cancelledIdsRef.current.has(token)) {
        // ak-2ye9: revoke server-side; remember locally so it is never
        // re-sent (delta 5).
        cancelledIdsRef.current.add(token);
        setConfirmedCalls((prev) => prev.filter((c) => c !== token));
        sendMessage("No, cancel that operation.", { cancelCall: token });
      } else {
        sendMessage("No, cancel that operation.");
      }
      // Only this card leaves the queue; the others keep their tokens.
      setConfirmQueue((prev) => removeConfirm(prev, confirmDialog));
    },
    [isLoading, hasUploadingAttachment, sendMessage, messages.length]
  );

  // ak-10f2: a decided proposal — "You confirmed/cancelled …" plus the BE
  // outcome line once it arrives (design: Investment Assistant gate).
  const renderProposalRecord = (p: ProposalRecord) => {
    const o = p.outcome;
    const waiting = !o && p.decision === "confirmed" && !!p.confirmId && isLoading;
    return (
      <div key={p.id} className={styles.proposalRecord}>
        <span className={styles.proposalDecision}>
          <i className="ph ph-shield-check" aria-hidden />
          {p.decision === "confirmed" ? `You confirmed: ${p.opLabel}` : `You cancelled: ${p.opLabel}`}
        </span>
        {waiting && (
          <span className={styles.proposalPending}>
            <span className={styles.spinner} aria-hidden />
            {`Applying ${p.verb}…`}
          </span>
        )}
        {o && (
          <div
            className={`${styles.outcomeLine} ${styles[`outcome_${o.status}` as "outcome_recorded"]}`}
            role="status"
          >
            <i className={OUTCOME_ICON[o.status]} aria-hidden />
            <span>{o.message ? shown(o.message) : (o.recorded ? "Recorded." : "Nothing recorded.")}</span>
          </div>
        )}
        {o && o.revoked === false && (
          <span className={styles.outcomeRevokeNote}>
            <i className="ph ph-info" aria-hidden />
            The server couldn't confirm this approval was cancelled. Nothing was recorded, and this app won't send it again.
          </span>
        )}
      </div>
    );
  };

  const renderIngestNotice = (n: IngestNoticeRecord) =>
    n.dismissed ? null : (
      <div key={n.id} className={styles.ingestNotice}>
        <DegradedDedupBanner
          count={n.count}
          onDismiss={() =>
            setIngestNotices((prev) =>
              prev.map((x) => (x.id === n.id ? { ...x, dismissed: true } : x)),
            )
          }
        />
      </div>
    );

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      sendMessage();
    }
  };

  const toggleVoice = () => {
    const SpeechRecognitionAPI =
      window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SpeechRecognitionAPI) return;

    if (isRecording && recognitionRef.current) {
      recognitionRef.current.stop();
      setIsRecording(false);
      return;
    }

    const recognition = new SpeechRecognitionAPI();
    recognition.continuous = false;
    recognition.interimResults = true;
    recognition.lang = "en-US";

    recognition.onresult = (event: SpeechRecognitionEvent) => {
      const transcript = Array.from(event.results)
        .map((result) => result[0].transcript)
        .join("");
      setInputText(transcript);

      if (event.results[event.results.length - 1].isFinal) {
        setIsRecording(false);
      }
    };

    recognition.onerror = () => {
      setIsRecording(false);
    };

    recognition.onend = () => {
      setIsRecording(false);
    };

    recognitionRef.current = recognition;
    recognition.start();
    setIsRecording(true);
  };

  const hasSpeechAPI = !!(
    window.SpeechRecognition || window.webkitSpeechRecognition
  );

  // Listen for commands from header input (and from other pages via the
  // bridge, e.g. WealthDigest's "Ask follow-up" button which dispatches
  // open_drawer just before/after navigating here).
  useEffect(() => {
    if (!command) return;
    // ak-8yzz: leave a command meant for another drawer on the bridge.
    if (!commandIsFor(command.target, agentType)) return;
    // fkqi F34: while a reply streams, sendMessage / switchConversation
    // return early, and the command used to be cleared anyway (lost). Keep
    // it on the bridge; this effect runs it once isLoading drops.
    if (commandWaitsForReply(command.type, isLoading)) {
      setIsOpen(true);
      return;
    }
    if (command.type === "send_message") {
      setIsOpen(true);
      setTimeout(() => sendMessage(command.payload), 50);
    } else if (command.type === "load_conversation") {
      // The header dispatches the numeric id as a string (the command bridge
      // is a generic string payload). Parse defensively.
      const id = Number(command.payload);
      if (Number.isFinite(id)) {
        setIsOpen(true);
        void switchConversation(id);
      }
    } else if (command.type === "draft_message") {
      // ak-71dv slice 5: a suggested prompt fills the input and waits for Send.
      // Follow-up: a half-typed message is kept; the draft is appended to it.
      setIsOpen(true);
      const draft = command.payload;
      setInputText((cur) => appendDraft(cur, draft));
      setTimeout(() => {
        const el = inputRef.current;
        if (!el) return;
        el.focus();
        el.setSelectionRange(el.value.length, el.value.length);
      }, 50);
    } else if (command.type === "open_drawer") {
      // Payload is ignored — just open the drawer. Used when the caller
      // wants the drawer visible without sending or switching.
      setIsOpen(true);
    }
    clearCommand();
  }, [command, clearCommand, sendMessage, switchConversation, agentType, isLoading]);

  // Only show the agent's own conversations even though the bridge may briefly
  // hold a prior agent's list during an agentType swap (mount-effect repopulates
  // shortly after).
  const visibleConversations = conversationsFor(agentType).filter(
    (c) => c.agent_type === agentType
  );

  return (
    <>
      {/* Overlay — only for the narrow-screen drawer; docked (I1) the page stays usable. */}
      {isOpen && !docked && (
        <div className={styles.overlay} onClick={() => setIsOpen(false)} />
      )}

      {/* Drawer */}
      {isOpen && (
        <div
          className={`${styles.drawer} ${docked ? styles.drawerDocked : ""}`}
          ref={drawerRef}
          style={visualBox ? {top: visualBox.top, height: visualBox.height} : undefined}
          role={docked ? "complementary" : "dialog"}
          aria-modal={docked ? undefined : true}
          aria-label={AGENT_TITLES[agentType]}
        >
          {/* I2: title + subtitle. */}
          <div className={styles.header}>
            <i className={`ph ph-sparkle ${styles.headerIcon}`} aria-hidden />
            <div className={styles.headerText}>
              <span className={styles.headerTitle}>{AGENT_TITLES[agentType]}</span>
              <span className={styles.headerSub}>{AGENT_SUBTITLES[agentType]}</span>
            </div>
            <button
              type="button"
              className={`btn btn-icon ${styles.closeBtn}`}
              onClick={() => setIsOpen(false)}
              aria-label="Close chat"
              title="Close"
            >
              <i className="ph ph-x" aria-hidden />
            </button>
          </div>

          {/* I3: "New" chip + past conversations. Delete stays one-click
              (held for the Overseer: confirm/undo), now a real button. */}
          <div className={styles.historyBar}>
            <button
              type="button"
              className={`${styles.newChatBtn} ${
                !activeConversationId ? styles.newChatBtnActive : ""
              }`}
              onClick={startNewChat}
              disabled={isLoading}
              title="New chat"
            >
              <i className="ph ph-plus" aria-hidden />
              New
            </button>
            {conversationsLoading && visibleConversations.length === 0 && (
              <span className={styles.historyLoading} role="status">Loading conversations…</span>
            )}
            {visibleConversations.map((conv) => (
              <div
                key={conv.id}
                className={`${styles.historyChip} ${
                  conv.id === activeConversationId
                    ? styles.historyChipActive
                    : ""
                }`}
                title={`${shown(conv.title)} (${conv.msg_count} msgs)`}
              >
                <button
                  type="button"
                  className={styles.chipTitle}
                  onClick={() => switchConversation(conv.id)}
                  disabled={isLoading}
                >
                  {shown(conv.title)}
                </button>
                <button
                  type="button"
                  className={styles.chipDelete}
                  onClick={() => void handleDeleteConversation(conv.id)}
                  disabled={isLoading}
                  aria-label={`Delete conversation ${shown(conv.title)}`}
                >
                  <i className="ph ph-x" aria-hidden />
                </button>
              </div>
            ))}
          </div>

          {conversationsError && (
            <div className={styles.conversationsError} role="alert">
              {CONVERSATIONS_ERROR_COPY[conversationsError]}
              {conversationsError === "list" && (
                <button
                  type="button"
                  className={styles.conversationsRetry}
                  onClick={() => void refreshConversations(agentType)}
                  disabled={conversationsLoading}
                >
                  Retry
                </button>
              )}
            </div>
          )}

          <div className={styles.messages}>
            {/* I10 */}
            {loadedFromHistory && (
              <div className={styles.historyNote}>
                <i className="ph ph-clock-counter-clockwise" aria-hidden />
                Earlier conversation — messages load from your history.
              </div>
            )}

            {/* I4: empty state — grouped example prompts + limits note.
                Prompts send at once (live behaviour; the Overseer decides
                on "fill, don't send"). */}
            {messages.length === 0 && !isLoading && !activeConversationId && (
              <div className={styles.emptyState}>
                <div className={styles.emptyHead}>
                  <span className={styles.emptyTitle}>What can I help with?</span>
                  <span className={styles.emptySub}>Try:</span>
                </div>
                {CAPABILITIES[agentType].map((g) => (
                  <div key={g.label} className={styles.capGroup}>
                    <span className={styles.capLabel}>
                      <i className={`ph ${g.icon}`} aria-hidden />
                      {g.label}
                    </span>
                    {g.items.map((item) => (
                      <button
                        key={item}
                        type="button"
                        className={styles.capPrompt}
                        onClick={() => void sendMessage(item)}
                      >
                        {item}
                      </button>
                    ))}
                  </div>
                ))}
                {AGENT_LIMITS[agentType] && (
                  <span className={styles.limitsNote}>{AGENT_LIMITS[agentType]}</span>
                )}
              </div>
            )}

            {messages.map((msg, i) => {
              // ak-zwp0 F5: an Apply / Cancel turn is not shown as a user
              // bubble. Live, its "You confirmed: …" record follows (index
              // i + 1); in a reloaded history it becomes that line.
              const decision = msg.role === "user" ? decisionTurn(msg.content) : null;
              return (
              <Fragment key={i}>
              {proposals
                .filter((p) => p.beforeIndex === i)
                .map((p) => renderProposalRecord(p))}
              {ingestNotices
                .filter((n) => n.beforeIndex === i)
                .map((n) => renderIngestNotice(n))}
              {decision ? (
                proposals.some((p) => p.beforeIndex === i + 1) ? null : (
                  <div className={styles.proposalRecord}>
                    <span className={styles.proposalDecision}>
                      <i className="ph ph-shield-check" aria-hidden />
                      {decisionLine(decision)}
                    </span>
                  </div>
                )
              ) : (
              <div
                className={`${styles.message} ${
                  msg.role === "user"
                    ? styles.userMessage
                    : styles.assistantMessage
                }`}
              >
                {msg.role === "user" && msg.attachments && msg.attachments.length > 0 && (
                  <div className={styles.messageAttachments}>
                    {msg.attachments.map((att) => {
                      const pillClass = att.expired
                        ? `${styles.attachmentPill} ${styles.attachmentPillStatic} ${styles.attachmentPillExpired}`
                        : `${styles.attachmentPill} ${styles.attachmentPillStatic}`;
                      const titleText = att.expired
                        ? `${att.filename} (${att.contentType}) — expired, no longer fetchable`
                        : `${att.filename} (${att.contentType})`;
                      return (
                        <span
                          key={`${att.id}-${i}`}
                          className={pillClass}
                          title={titleText}
                        >
                          <i className={`${attachmentIcon(att.contentType)} ${styles.attachmentPillIcon}`} aria-hidden />
                          <span className={styles.attachmentPillName}>
                            {att.filename}
                          </span>
                          <span className={styles.attachmentPillSize}>
                            {formatBytes(att.size)}
                          </span>
                          {att.expired && (
                            <span className={styles.attachmentPillExpiredTag}>
                              expired
                            </span>
                          )}
                        </span>
                      );
                    })}
                  </div>
                )}
                {/* I6: finished tool steps kept with the reply. */}
                {msg.role === "assistant" && msg.steps && msg.steps.length > 0 && (
                  <ul className={styles.steps} aria-label="Steps taken">
                    {msg.steps.map((st, si) => (
                      <li key={si} className={styles.step}>
                        {typeof st === "string" ? (
                          <>
                            <i className="ph ph-check-circle" aria-hidden />
                            {shown(st)}
                          </>
                        ) : (
                          <>
                            <i className={st.ok ? "ph ph-users-three" : "ph ph-warning-circle"} aria-hidden />
                            <span>
                              {shown(st.label)}
                              {st.note && <span className={styles.stepNote}> · {st.note}</span>}
                            </span>
                          </>
                        )}
                      </li>
                    ))}
                  </ul>
                )}
                {msg.failed ? (
                  // ak-zwp0 F7: a failed turn reads as an alert, with Try
                  // again on the latest one when a resend can redo it.
                  <div className={styles.failedTurn} role="alert">
                    <span className={styles.failedTurnTitle}>
                      <i className="ph ph-warning-circle" aria-hidden />
                      {FAILED_TURN_TITLE}
                    </span>
                    {failedTurnDetail(msg.content) && (
                      <span className={styles.failedTurnDetail}>{shown(failedTurnDetail(msg.content))}</span>
                    )}
                    {msg.failed.retryText && i === messages.length - 1 && (
                      <button
                        type="button"
                        className={`btn btn-secondary ${styles.failedTurnRetry}`}
                        onClick={() => void sendMessage(msg.failed?.retryText ?? undefined)}
                        disabled={isLoading}
                      >
                        <i className="ph ph-arrow-clockwise" aria-hidden />
                        Try again
                      </button>
                    )}
                  </div>
                ) : msg.stopped && msg.content === STOPPED_TURN_TEXT ? null : typeof msg.content === "string" ? (
                  msg.role === "assistant" ? (
                    <ReactMarkdown remarkPlugins={[remarkGfm]} rehypePlugins={markdownMask} components={SAFE_MARKDOWN_COMPONENTS}>
                      {msg.content}
                    </ReactMarkdown>
                  ) : (
                    shown(msg.content)
                  )
                ) : (
                  // Block-array content — walk the interleaved text +
                  // file_attachment blocks so cards render at the position
                  // in the narrative where the agent produced them.
                  msg.content.map((block, bi) =>
                    block.type === "text" ? (
                      msg.role === "assistant" ? (
                        <ReactMarkdown key={bi} remarkPlugins={[remarkGfm]} rehypePlugins={markdownMask} components={SAFE_MARKDOWN_COMPONENTS}>
                          {block.text}
                        </ReactMarkdown>
                      ) : (
                        <span key={bi}>{shown(block.text)}</span>
                      )
                    ) : (
                      <FileAttachmentCard key={bi} attachment={block} />
                    )
                  )
                )}
                {msg.stopped && (
                  <span className={styles.stoppedNote}>
                    <i className="ph ph-stop-circle" aria-hidden />
                    {STOPPED_NOTE}
                  </span>
                )}
              </div>
              )}
              </Fragment>
              );
            })}
            {proposals
              .filter((p) => p.beforeIndex >= messages.length)
              .map((p) => renderProposalRecord(p))}
            {ingestNotices
              .filter((n) => n.beforeIndex >= messages.length)
              .map((n) => renderIngestNotice(n))}

            {isLoading && !activeTool && !streamedText && confirmQueue.length === 0 && (
              <div className={styles.thinkingIndicator}>
                <div className={styles.thinkingDots}>
                  <span />
                  <span />
                  <span />
                </div>
                Thinking…
              </div>
            )}

            {activeTool && (
              <div className={styles.toolChip}>
                <div className={styles.spinner} />
                {TOOL_LABELS[activeTool] || activeTool}…
              </div>
            )}

            {streamedText && (
              <div className={styles.streamingIndicator}>
                <ReactMarkdown remarkPlugins={[remarkGfm]} rehypePlugins={markdownMask} components={SAFE_MARKDOWN_COMPONENTS}>
                  {streamedText}
                </ReactMarkdown>
              </div>
            )}

            {confirmQueue.map((confirmDialog, qi) => {
              // FE-7 (ak-6lyp) confirm-gate visual distinction. Bead §5:
              // confirm-gate MUST be distinct from loading. Bead B
              // insert-after-web-fetch requires a visible confirm that reads
              // differently from the destructive-delete confirm — same
              // affordance pattern, different tone.
              //   - destructive tools   → destructive variant (error tint)
              //   - everything else     → accent variant (mutation)
              //
              // ak-oa9g: consume BE-authoritative `destructiveness` (ak-npdf)
              // instead of the pre-ak-oa9g brittle `startsWith("delete")`
              // name-prefix heuristic — future-proofs against new destructive
              // naming (`purge_*`, `remove_*`, `wipe_*`, `clear_history_*`).
              // When the field is absent (pre-ak-npdf BE payload), fall back
              // to the legacy name heuristic so already-known destructive
              // tools keep rendering with destructive tone during BE rollout.
              const isDestructive =
                confirmDialog.destructiveness === "destructive" ||
                (confirmDialog.destructiveness === undefined &&
                  confirmDialog.tool.startsWith("delete"));
              const variantClass = isDestructive
                ? styles.confirmDialogDestructive
                : styles.confirmDialogMutation;
              const yesClass = isDestructive
                ? styles.confirmYesDestructive
                : styles.confirmYesMutation;
              const preview = confirmDialog.preview;
              const verb = opVerb(preview, isDestructive);
              const yesLabel = preview
                ? `Confirm ${verb}`
                : isDestructive ? "Confirm delete" : "Apply";
              const blockedReason = confirmBlockedReason(preview);
              const blockedId = `confirm-blocked-${qi}`;
              return (
                <div
                  key={confirmKey(confirmDialog)}
                  className={`${styles.confirmDialog} ${variantClass}`}
                  role="alertdialog"
                  aria-label={isDestructive ? "Confirm destructive action" : "Confirm agent action"}
                >
                  <div className={`${styles.confirmKicker} ${preview ? styles.confirmTitle : ""}`}>
                    <i
                      className={`${isDestructive ? "ph ph-warning" : "ph-fill ph-shield-check"}`}
                      aria-hidden
                    />
                    <span>
                      {preview
                        ? `Permission needed · ${preview.op_label}`
                        : isDestructive ? "Destructive action" : "Agent wants to apply a change"}
                      {confirmQueue.length > 1 && ` · ${qi + 1} of ${confirmQueue.length}`}
                    </span>
                  </div>
                  {(() => {
                    const note = confirmReasonNote(confirmDialog.reason);
                    return note ? (
                      <div className={styles.confirmChanged} role="status">
                        <i className={note.icon} aria-hidden />
                        <span>{note.text}</span>
                      </div>
                    ) : null;
                  })()}
                  {preview ? (
                    <>
                      <div className={styles.confirmSub}>
                        Nothing changes until you confirm. Review exactly what will be saved:
                      </div>
                      <dl className={styles.confirmFields}>
                        {preview.fields.map((f) => {
                          const row = formatPreviewField(f);
                          return (
                            <Fragment key={`${f.key}-${f.label}`}>
                              <dt className={styles.confirmFieldLabel}>{row.label}</dt>
                              <dd className={styles.confirmFieldValue}>
                                <span className={row.warn ? styles.confirmFieldWarn : undefined}>
                                  {row.warn && <i className="ph ph-warning" aria-hidden />} {row.value}
                                </span>
                                {row.note && (
                                  <span className={row.warn ? styles.confirmFieldNoteWarn : styles.confirmFieldNote}>
                                    {row.note}
                                  </span>
                                )}
                              </dd>
                            </Fragment>
                          );
                        })}
                      </dl>
                    </>
                  ) : (
                    /* Legacy / older BE: single-string card (ak-2ye9 fallback). */
                    <div className={styles.confirmMessage}>
                      {shown(confirmDialog.message)}
                    </div>
                  )}
                  {!confirmDialog.confirmId && (
                    /* ak-lpdw: since ak-te3o only a server-signed token can
                       authorise this, so without one there is nothing to
                       confirm (the BE now sends confirm_unavailable instead;
                       this is the defensive path). */
                    <div className={styles.confirmChanged} role="status">
                      <i className="ph ph-prohibit" aria-hidden />
                      <span>This action can't be confirmed right now. Nothing was changed.</span>
                    </div>
                  )}
                  {confirmDialog.confirmId && blockedReason && (
                    /* ak-bs32 F12: the save would be rejected, so Confirm is off. */
                    <div id={blockedId} className={styles.confirmChanged} role="status">
                      <i className="ph ph-prohibit" aria-hidden />
                      <span>{blockedReason}</span>
                    </div>
                  )}
                  <div className={styles.confirmActions}>
                    {confirmDialog.confirmId && (
                      <button
                        type="button"
                        className={`${styles.confirmBtn} ${yesClass}`}
                        onClick={() => handleConfirm(confirmDialog, true)}
                        disabled={isLoading || hasUploadingAttachment || blockedReason !== null}
                        aria-describedby={blockedReason ? blockedId : undefined}
                      >
                        {yesLabel}
                      </button>
                    )}
                    <button
                      type="button"
                      className={`${styles.confirmBtn} ${styles.confirmNo}`}
                      onClick={() =>
                        confirmDialog.confirmId
                          ? handleConfirm(confirmDialog, false)
                          : setConfirmQueue((prev) => removeConfirm(prev, confirmDialog))
                      }
                      disabled={(isLoading || hasUploadingAttachment) && Boolean(confirmDialog.confirmId)}
                    >
                      {confirmDialog.confirmId ? "Cancel" : "Dismiss"}
                    </button>
                  </div>
                </div>
              );
            })}

            <div ref={messagesEndRef} />
          </div>

          {attachmentsEnabled && pendingAttachments.length > 0 && (
            <div className={styles.attachmentRow}>
              {pendingAttachments.map((p) => {
                const pillClass =
                  p.status === "error"
                    ? `${styles.attachmentPill} ${styles.attachmentPillError}`
                    : p.status === "uploading"
                      ? `${styles.attachmentPill} ${styles.attachmentPillUploading}`
                      : styles.attachmentPill;
                const isRetryable =
                  p.status === "error" &&
                  canonicalAttachmentType(p.filename, p.file.type) !== null &&
                  p.size <= ATTACHMENT_MAX_SIZE;
                return (
                  <span
                    key={p.tempId}
                    className={pillClass}
                    title={
                      p.status === "error"
                        ? `${p.filename} — ${p.error || "failed"}${
                            isRetryable ? " (click to retry)" : ""
                          }`
                        : `${p.filename} (${p.contentType})`
                    }
                    onClick={
                      isRetryable ? () => retryPending(p.tempId) : undefined
                    }
                    style={
                      isRetryable ? { cursor: "pointer" } : undefined
                    }
                  >
                    {p.status === "uploading" ? (
                      <span className={styles.attachmentPillSpinner} />
                    ) : (
                      <i className={`${attachmentIcon(p.contentType)} ${styles.attachmentPillIcon}`} aria-hidden />
                    )}
                    <span className={styles.attachmentPillName}>
                      {p.filename}
                    </span>
                    <span className={styles.attachmentPillSize}>
                      {formatBytes(p.size)}
                    </span>
                    <button
                      type="button"
                      className={styles.attachmentPillRemove}
                      onClick={(e) => {
                        e.stopPropagation();
                        removePending(p.tempId);
                      }}
                      aria-label={`Remove ${p.filename}`}
                    >
                      <i className="ph ph-x" aria-hidden />
                    </button>
                  </span>
                );
              })}
            </div>
          )}

          {/* I12: follow-up suggestions once a conversation is going (send at once). */}
          {messages.length > 0 && !isLoading && (
            <div className={styles.promptChips}>
              {COMPOSER_PROMPTS[agentType].map((pr) => (
                <button key={pr} type="button" className={styles.promptChip} onClick={() => void sendMessage(pr)}>
                  {pr}
                </button>
              ))}
            </div>
          )}

          <div className={styles.inputArea} ref={composerRef}>
            {attachmentsEnabled && (
              <>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept={ATTACHMENT_ACCEPT}
                  multiple
                  style={{ display: "none" }}
                  onChange={(e) => {
                    handleFilesPicked(e.target.files);
                    // Reset so picking the same file twice in a row still fires onChange.
                    e.target.value = "";
                  }}
                />
                <button
                  type="button"
                  className={`btn btn-icon ${styles.attachBtn}`}
                  onClick={triggerFilePicker}
                  disabled={
                    isLoading ||
                    pendingAttachments.length >= ATTACHMENT_MAX_COUNT
                  }
                  title={
                    pendingAttachments.length >= ATTACHMENT_MAX_COUNT
                      ? `Max ${ATTACHMENT_MAX_COUNT} attachments`
                      : `Attach ${ATTACHMENT_KINDS_LABEL} (max ${Math.round(ATTACHMENT_MAX_SIZE / (1024 * 1024))} MB, up to ${ATTACHMENT_MAX_COUNT})`
                  }
                  aria-label="Attach a file"
                >
                  <i className="ph ph-paperclip" aria-hidden />
                </button>
              </>
            )}
            <textarea
              ref={inputRef}
              className={`input ${styles.textInput}`}
              value={inputText}
              onChange={(e) => setInputText(e.target.value)}
              onKeyDown={handleKeyDown}
              placeholder="Ask about your data…"
              rows={1}
              disabled={isLoading}
            />
            {hasSpeechAPI && (
              <button
                type="button"
                className={`btn btn-icon ${styles.micBtn} ${isRecording ? styles.micActive : ""}`}
                onClick={toggleVoice}
                title={isRecording ? "Stop recording" : "Voice input"}
                aria-label={isRecording ? "Stop recording" : "Voice input"}
                aria-pressed={isRecording}
              >
                <i className={`ph ${isRecording ? "ph-stop" : "ph-microphone"}`} aria-hidden />
              </button>
            )}
            {isLoading && stoppable ? (
              /* ak-bs32 F8: stop a question that's taking too long. */
              <button
                type="button"
                className={`btn btn-secondary btn-icon ${styles.sendBtn}`}
                onClick={() => turnAbortRef.current?.abort()}
                title="Stop"
                aria-label="Stop the reply"
              >
                <i className="ph-fill ph-stop" aria-hidden />
              </button>
            ) : (
            <button
              type="button"
              className={`btn btn-primary btn-icon ${styles.sendBtn}`}
              onClick={() => sendMessage()}
              disabled={
                isLoading ||
                hasUploadingAttachment ||
                (!inputText.trim() && readyAttachmentCount === 0)
              }
              title="Send"
              aria-label="Send message"
            >
              <i className="ph ph-paper-plane-right" aria-hidden />
            </button>
            )}
          </div>
        </div>
      )}
    </>
  );
};

export default AgentChat;
