import React, { useState } from "react";
import { API_BASE_URL, getFirebaseAuthHeader } from "../../services/AxiosConfig.tsx";
import { attachmentRequestUrl } from "../../utils/attachmentUrl.ts";
import { reportIfSessionUnauthorized } from "../../services/sessionExpiry.ts";
import { useAmountsHidden } from "../../contexts/PrivacyContext";
import {
  cardName,
  middleSplit,
  expiryLabel,
  failureFor,
  fileCardMetaLine,
  fileKind,
  humanBytes,
  isExpiredAt,
  attachmentPreviewType,
  retryText,
  saveBlobAs,
  unavailableText,
  type FileCardUnavailable,
} from "../../utils/fileCardMeta.ts";
import styles from "./AgentChat.module.scss";

/**
 * Agent-produced file attachment metadata. Shape is emitted by the backend
 * on a `file_attachment` SSE event and on history `agent_attachments`. The
 * `url` is server-controlled (never client-supplied) and is fetched with the
 * same X-Firebase-ID header pattern as other user-scoped endpoints.
 */
export interface AgentFileAttachment {
  type: "file_attachment";
  url: string;
  name: string;
  size_bytes: number;
  mime_type: string;
  uuid: string;
  /** ak-wuln (BE ak-0bwn): ISO-8601 UTC; null / absent = never expires. */
  expires_at?: string | null;
  /** ak-wuln (BE ak-0bwn): rows in a CSV / xlsx export (a count, never an amount); null for PDFs. */
  row_count?: number | null;
}

interface FileAttachmentCardProps {
  attachment: AgentFileAttachment;
}

/** Thrown (before any request) when an attachment URL isn't ours to fetch. */
class RefusedAttachmentUrl extends Error {
  constructor() {
    super("attachment url refused");
    this.name = "RefusedAttachmentUrl";
  }
}

/** A non-OK answer from the file route, with its status (404 gone, 410 expired, else retry). */
class AttachmentHttpError extends Error {
  readonly status: number;
  constructor(status: number) {
    super(`attachment request failed: ${status}`);
    this.name = "AttachmentHttpError";
    this.status = status;
  }
}

/**
 * ak-umgl (security): the backend emits `/api/user-files/{uuid}`. Resolve it
 * against API_BASE_URL and refuse anything that isn't under
 * `<API_BASE_URL>user-files/` on the API's origin — these fetches carry the
 * user's X-Firebase-ID token, so an absolute URL to another host must never
 * be requested.
 */
function resolveUrl(url: string): string {
  const resolved = attachmentRequestUrl(url, API_BASE_URL, window.location.origin);
  if (!resolved) throw new RefusedAttachmentUrl();
  return resolved;
}

// ak-t7ax: the X-Firebase-ID header value (JWT via getIdToken; no raw-uid
// fallback since ak-p612). Rejects if no user is signed in.
async function getFirebaseAuth(): Promise<string> {
  const header = await getFirebaseAuthHeader();
  if (!header) throw new Error("User not authenticated");
  return header;
}

/** Auth-fetch the file as a blob. Throws before any request for a refused URL. */
async function fetchBlob(url: string): Promise<Blob> {
  const target = resolveUrl(url); // throws before any token is read or sent
  const authHeader = await getFirebaseAuth();
  const res = await fetch(target, {
    headers: { "X-Firebase-ID": authHeader },
  });
  // ak-p612: expired session → re-auth state.
  if (res.status === 401) reportIfSessionUnauthorized(401);
  if (!res.ok) throw new AttachmentHttpError(res.status);
  return res.blob();
}

/**
 * Fetches the file with auth headers (a plain `<a href download>` can't
 * attach them), then hands it to the browser via a synthesized `<a>` click.
 * The download keeps the file's REAL name, even when the card masks it.
 */
async function downloadWithAuth(url: string, filename: string): Promise<void> {
  const blob = await fetchBlob(url);
  saveBlobAs(blob, filename, {
    createObjectURL: (b) => URL.createObjectURL(b),
    revokeObjectURL: (u) => URL.revokeObjectURL(u),
    createAnchor: () => document.createElement("a"),
    attach: (a) => document.body.appendChild(a as HTMLAnchorElement),
    detach: (a) => document.body.removeChild(a as HTMLAnchorElement),
    later: (fn, ms) => { window.setTimeout(fn, ms); },
  });
}

/**
 * Opens a previewable file (PDF / image) in a new tab. The object URL is not
 * revoked: the new tab owns it; the browser cleans up on tab close.
 */
async function previewWithAuth(url: string, previewType: string): Promise<void> {
  const blob = await fetchBlob(url);
  // ak-yq0c: re-wrap with the pinned type; never open the served type.
  const objectUrl = URL.createObjectURL(new Blob([blob], { type: previewType }));
  window.open(objectUrl, "_blank", "noopener,noreferrer");
}

type Action = "download" | "open";
type CardState = "idle" | "downloading" | "opening" | "retry" | FileCardUnavailable;

/**
 * The chat card for a file the assistant returns (every assistant's chat).
 *
 * Layout (ak-0bwn, design ux-v2 attachment pill + the Files "Download"
 * button): type icon, name (ellipsis, full name in the tooltip),
 * "CSV · 12.4 KB · 37 rows", an "Available until … IST" line when the BE
 * sends an expiry, and real Download / Open buttons (the card itself is not
 * a button). On a phone the buttons get their own full-width 44px row.
 *
 * States (ak-wuln): 410 or a passed expires_at → "expired" (no request is
 * made once the time has passed, re-checked on each click); 404 or a refused
 * URL → "no longer available"; anything else → a retry line + "Try again".
 * No amounts: the meta is type, size and a row count; under Hide amounts the
 * shown name is masked like the chat text. Nothing about the file is logged.
 */
// ak-bs32 F9: middle truncation. The head ellipsizes and the tail (date range
// + extension) stays, so two exports with the same prefix tell apart on a
// phone, where there is no hover tooltip.
const FileName = ({ name }: { name: string }) => {
  const { head, tail } = middleSplit(name);
  return (
    <span className={styles.fileAttachmentName} title={name}>
      <span className={styles.fileAttachmentNameHead}>{head}</span>
      {tail && <span className={styles.fileAttachmentNameTail}>{tail}</span>}
    </span>
  );
};

const FileAttachmentCard: React.FC<FileAttachmentCardProps> = ({ attachment }) => {
  const { amountsHidden } = useAmountsHidden();
  const [state, setState] = useState<CardState>(() =>
    isExpiredAt(attachment.expires_at, Date.now()) ? "expired" : "idle"
  );
  const [failedAction, setFailedAction] = useState<Action>("download");
  const realName = (attachment.name || "").trim() || "download";
  const name = cardName(attachment.name, amountsHidden);
  const kind = fileKind(attachment.mime_type, attachment.name);
  const meta = fileCardMetaLine(kind.label, humanBytes(attachment.size_bytes), attachment.row_count);
  const expiry = expiryLabel(attachment.expires_at);
  const previewType = attachmentPreviewType(attachment.mime_type, attachment.name);
  const previewable = previewType !== null;
  const busy = state === "downloading" || state === "opening";
  const unavailable: FileCardUnavailable | null = state === "expired" || state === "gone" ? state : null;

  const run = async (action: Action) => {
    if (unavailable || busy) return;
    // The page may have stayed open past expires_at: don't fetch a swept file.
    if (isExpiredAt(attachment.expires_at, Date.now())) {
      setState("expired");
      return;
    }
    setState(action === "download" ? "downloading" : "opening");
    try {
      if (action === "download") await downloadWithAuth(attachment.url, realName);
      else if (previewType) await previewWithAuth(attachment.url, previewType);
      setState("idle");
    } catch (err) {
      setFailedAction(action);
      setState(failureFor(err instanceof AttachmentHttpError ? err.status : null, err instanceof RefusedAttachmentUrl));
    }
  };

  if (unavailable) {
    return (
      <div
        className={`${styles.fileAttachmentCard} ${styles.fileAttachmentCardGone}`}
        role="group"
        aria-label={`${name}, ${unavailable === "expired" ? "expired" : "no longer available"}`}
      >
        <i className={`ph ${kind.icon} ${styles.fileAttachmentIcon}`} aria-hidden />
        <span className={styles.fileAttachmentBody}>
          <FileName name={name} />
          <span className={styles.fileAttachmentMeta}>{unavailableText(unavailable)}</span>
        </span>
      </div>
    );
  }

  const retryDownload = state === "retry" && failedAction === "download";
  return (
    <div
      className={styles.fileAttachmentCard}
      role="group"
      aria-label={`${name}, ${meta}${expiry ? `, ${expiry}` : ""}`}
      aria-busy={busy || undefined}
    >
      <i className={`ph ${kind.icon} ${styles.fileAttachmentIcon}`} aria-hidden />
      <span className={styles.fileAttachmentBody}>
        <FileName name={name} />
        <span className={styles.fileAttachmentMeta}>{meta}</span>
        {state === "retry" ? (
          <span className={styles.fileAttachmentError} role="status">{retryText(failedAction)}</span>
        ) : expiry ? (
          <span className={styles.fileAttachmentMeta}>{expiry}</span>
        ) : null}
      </span>
      <span className={styles.fileAttachmentActions}>
        <button
          type="button"
          className={`btn btn-secondary ${styles.fileAttachmentBtn}`}
          onClick={() => void run("download")}
          disabled={busy}
          aria-label={`${retryDownload ? "Try downloading" : "Download"} ${name}`}
        >
          <i className="ph ph-download-simple" aria-hidden />
          {state === "downloading" ? "Downloading…" : retryDownload ? "Try again" : "Download"}
        </button>
        {previewable && (
          <button
            type="button"
            className={`btn btn-secondary ${styles.fileAttachmentBtn}`}
            onClick={() => void run("open")}
            disabled={busy}
            aria-label={`Open ${name} in a new tab`}
          >
            <i className="ph ph-arrow-square-out" aria-hidden />
            {state === "opening" ? "Opening…" : "Open"}
          </button>
        )}
      </span>
    </div>
  );
};

export default FileAttachmentCard;
