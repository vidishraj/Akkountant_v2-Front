import React, { useState } from "react";
import { API_BASE_URL, getFirebaseAuthHeader } from "../../services/AxiosConfig.tsx";
import { attachmentRequestUrl } from "../../utils/attachmentUrl.ts";
import { reportIfSessionUnauthorized } from "../../services/sessionExpiry.ts";
import {
  fileCardMetaLine,
  isExpiredAt,
  unavailableForStatus,
  unavailableText,
  type FileCardUnavailable,
} from "../../utils/fileCardMeta.ts";
import styles from "./AgentChat.module.scss";

/**
 * Agent-produced file attachment metadata. Shape is emitted by the backend
 * on a new SSE event; matches the MCP `file_attachment` content-block. The
 * `url` is server-controlled (never client-supplied) and is fetched with the
 * same X-Firebase-ID header pattern as other user-scoped endpoints — the
 * backend cross-user check returns 404 on wrong user, which FE degrades to
 * the "no longer available" state.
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
  /** ak-wuln (BE ak-0bwn): rows in a CSV / xlsx export; null for PDFs. */
  row_count?: number | null;
}

/** A non-OK answer from the file route, with its status (404 gone, 410 expired). */
class AttachmentHttpError extends Error {
  readonly status: number;
  constructor(what: string, status: number) {
    super(`${what} failed: ${status}`);
    this.status = status;
  }
}

/** Unavailable state for a failed fetch, or null when it may recover (network, 5xx). */
function unavailableFor(err: unknown): FileCardUnavailable | null {
  if (err instanceof RefusedAttachmentUrl) return "gone";
  if (err instanceof AttachmentHttpError) return unavailableForStatus(err.status);
  return null;
}

interface FileAttachmentCardProps {
  attachment: AgentFileAttachment;
}

// mime prefix → icon glyph. Matches the bead's list; unknown falls back to
// a generic doc glyph. Kept as text emoji rather than icon-fonts so the
// card stays lightweight and dark-mode-safe without extra CSS.
function iconFor(mime: string): string {
  const m = (mime || "").toLowerCase();
  if (m.startsWith("image/")) return "🖼️";
  if (m === "application/pdf" || m.endsWith("/pdf")) return "📕";
  if (
    m === "text/csv" ||
    m === "text/tab-separated-values" ||
    m.endsWith("/csv") ||
    m.endsWith("/tsv")
  ) {
    return "📄";
  }
  if (
    m === "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" ||
    m === "application/vnd.ms-excel" ||
    m.includes("spreadsheet")
  ) {
    return "📊";
  }
  return "📃";
}

/**
 * Whether a browser tab can natively preview this mime type. Used to decide
 * whether the "Open in new tab" secondary action shows. Downloadable types
 * (CSVs, xlsx) still get a card — just no preview button.
 */
function isPreviewable(mime: string): boolean {
  const m = (mime || "").toLowerCase();
  return m.startsWith("image/") || m === "application/pdf";
}

/** Humanizes byte count to "12.4 KB" / "1.2 MB" style. */
function humanBytes(n: number | undefined): string {
  if (typeof n !== "number" || !isFinite(n) || n < 0) return "";
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  if (n < 1024 * 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(1)} MB`;
  return `${(n / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

/** Thrown (before any request) when an attachment URL isn't ours to fetch. */
class RefusedAttachmentUrl extends Error {
  constructor() {
    super("attachment url refused");
    this.name = "RefusedAttachmentUrl";
  }
}

/**
 * ak-umgl (security): the backend emits `/api/user-files/{uuid}`. Resolve it
 * against API_BASE_URL and refuse anything that isn't under
 * `<API_BASE_URL>user-files/` on the API's origin — these fetches carry the
 * user's X-Firebase-ID token, so an absolute URL to another host must never
 * be requested (it used to be passed straight through).
 */
function resolveUrl(url: string): string {
  const resolved = attachmentRequestUrl(url, API_BASE_URL, window.location.origin);
  if (!resolved) throw new RefusedAttachmentUrl();
  return resolved;
}

// ak-t7ax: resolve the X-Firebase-ID header value (JWT via getIdToken; no
// raw-uid fallback since ak-p612) via the shared AxiosConfig helper.
// Rejects if no user is authenticated — matches the pre-ak-t7ax contract
// so the caller's error-path (card flips to "not available") still fires.
async function getFirebaseAuth(): Promise<string> {
  const header = await getFirebaseAuthHeader();
  if (!header) throw new Error("User not authenticated");
  return header;
}

/**
 * Fetches the attachment as a blob with auth headers (browser's default
 * `<a href download>` can't attach custom headers), then hands it to the
 * browser via a synthesized `<a>` click. The Content-Disposition attachment
 * header the backend sends still drives the "Save as…" prompt where the
 * browser honours it. Object URL is revoked after the click fires.
 */
async function downloadWithAuth(url: string, filename: string): Promise<void> {
  const target = resolveUrl(url); // throws before any token is read or sent
  const authHeader = await getFirebaseAuth();
  const res = await fetch(target, {
    headers: { "X-Firebase-ID": authHeader },
  });
  // ak-p612: expired session → re-auth state.
  if (res.status === 401) reportIfSessionUnauthorized(401);
  if (!res.ok) {
    // Bubble up so the caller can flip the card to the not-available state.
    throw new AttachmentHttpError("download", res.status);
  }
  const blob = await res.blob();
  const objectUrl = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = objectUrl;
  a.download = filename || "download";
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  // Small delay before revoke so Safari has a chance to start the download.
  setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
}

/**
 * Opens the attachment in a new tab for previewable types. Same auth path
 * as download — fetch the blob, wrap in object URL, `window.open`. The
 * object URL is intentionally NOT revoked here because the new tab still
 * owns the reference; browser cleans up on tab close.
 */
async function previewWithAuth(url: string): Promise<void> {
  const target = resolveUrl(url); // throws before any token is read or sent
  const authHeader = await getFirebaseAuth();
  const res = await fetch(target, {
    headers: { "X-Firebase-ID": authHeader },
  });
  if (res.status === 401) reportIfSessionUnauthorized(401);
  if (!res.ok) throw new AttachmentHttpError("preview", res.status);
  const blob = await res.blob();
  const objectUrl = URL.createObjectURL(blob);
  window.open(objectUrl, "_blank", "noopener,noreferrer");
}

/**
 * Card that renders an agent-produced file attachment inline in a chat
 * message. Click anywhere on the body → download via browser (blob path
 * so auth headers can attach); "Open in new tab" for image/PDF preview.
 *
 * When the backend has cleaned the file up or returns 404 for any reason
 * (wrong-user cross-isolation, deleted attachment), the card flips to an
 * un-clickable "no longer available" state — never disappears silently,
 * matches the archive modal's inline "no digest for {date}" pattern.
 */
const FileAttachmentCard: React.FC<FileAttachmentCardProps> = ({ attachment }) => {
  // ak-wuln: a card whose expires_at has passed starts as Expired (no request).
  const [unavailable, setUnavailable] = useState<FileCardUnavailable | null>(() =>
    isExpiredAt(attachment.expires_at, Date.now()) ? "expired" : null
  );
  const [busy, setBusy] = useState(false);
  const previewable = isPreviewable(attachment.mime_type);
  const sizeLabel = humanBytes(attachment.size_bytes);
  const metaLine = fileCardMetaLine(sizeLabel, attachment.row_count, attachment.expires_at);
  const displayName = attachment.name || "Attachment";

  const handleDownload = async () => {
    if (unavailable || busy) return;
    // The page may have stayed open past expires_at: don't fetch a swept file.
    if (isExpiredAt(attachment.expires_at, Date.now())) {
      setUnavailable("expired");
      return;
    }
    setBusy(true);
    try {
      await downloadWithAuth(attachment.url, displayName);
    } catch (err) {
      // 404 → gone, 410 → expired (ak-wuln), for this session. Anything
      // else (network, 5xx) may recover, so the card stays clickable.
      // ak-umgl: a refused (foreign) URL is never fetched; show it as unavailable.
      const kind = unavailableFor(err);
      if (kind) {
        setUnavailable(kind);
      } else {
        // eslint-disable-next-line no-console
        console.error("FileAttachmentCard download failed:", err);
      }
    } finally {
      setBusy(false);
    }
  };

  const handlePreview = async (e: React.MouseEvent) => {
    e.stopPropagation();
    if (unavailable || busy) return;
    if (isExpiredAt(attachment.expires_at, Date.now())) {
      setUnavailable("expired");
      return;
    }
    setBusy(true);
    try {
      await previewWithAuth(attachment.url);
    } catch (err) {
      const kind = unavailableFor(err);
      if (kind) {
        setUnavailable(kind);
      } else {
        // eslint-disable-next-line no-console
        console.error("FileAttachmentCard preview failed:", err);
      }
    } finally {
      setBusy(false);
    }
  };

  if (unavailable) {
    const line = unavailableText(unavailable);
    return (
      <div
        className={`${styles.fileAttachmentCard} ${styles.fileAttachmentCardGone}`}
        role="note"
        aria-label={`${displayName}: ${unavailable === "expired" ? "expired" : "no longer available"}`}
      >
        <span className={styles.fileAttachmentIcon} aria-hidden>
          {iconFor(attachment.mime_type)}
        </span>
        <span className={styles.fileAttachmentBody}>
          <span className={styles.fileAttachmentName}>{displayName}</span>
          <span className={styles.fileAttachmentMeta}>{line}</span>
        </span>
      </div>
    );
  }

  return (
    <div
      className={styles.fileAttachmentCard}
      role="button"
      tabIndex={0}
      onClick={handleDownload}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          void handleDownload();
        }
      }}
      aria-label={`Download ${displayName}${metaLine ? `, ${metaLine}` : ""}`}
    >
      <span className={styles.fileAttachmentIcon} aria-hidden>
        {iconFor(attachment.mime_type)}
      </span>
      <span className={styles.fileAttachmentBody}>
        <span className={styles.fileAttachmentName}>{displayName}</span>
        {metaLine && (
          <span className={styles.fileAttachmentMeta}>{metaLine}</span>
        )}
      </span>
      {previewable && (
        <button
          type="button"
          className={styles.fileAttachmentPreviewBtn}
          onClick={handlePreview}
          disabled={busy}
          aria-label={`Open ${displayName} in new tab`}
        >
          Open ↗
        </button>
      )}
    </div>
  );
};

export default FileAttachmentCard;
