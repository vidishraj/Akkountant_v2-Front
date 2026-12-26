import {allowedServedType, extensionOfName, previewTypeForExtension} from "./previewType.ts";
// ak-wuln (BE contract ak-0bwn): what an assistant file card says about its
// file. Pure helpers so the card's states are checkable without a browser.
//
// - expires_at: ISO-8601 UTC ("…Z"), or null / absent = never expires
//   (older attach_file_to_chat files, old history).
// - row_count: an int for CSV / xlsx exports, null for PDFs, absent on old
//   history. Neither field is required; a card without them looks as before.
// - GET /api/user-files/<uuid>: 404 = gone (deleted / not yours),
//   410 = expired (the bytes are swept after expires_at).

import {maskAmountsInText} from "./maskAmounts.ts";

export type FileCardUnavailable = "gone" | "expired";

/** What a failed download / open means: unavailable for good, or worth a retry. */
export type FileCardFailure = FileCardUnavailable | "retry";

// A date-time with no Z / ±hh:mm offset. Date.parse reads that as LOCAL time,
// but the BE's timestamps are UTC, so such a value gets a Z first.
const NO_OFFSET_DATETIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?$/;

/** Epoch ms of a valid `expires_at`, else null (never / missing / junk). No offset = UTC. */
export function expiryMs(expiresAt: unknown): number | null {
    if (typeof expiresAt !== "string" || !expiresAt.trim()) return null;
    const iso = expiresAt.trim();
    const ms = Date.parse(NO_OFFSET_DATETIME.test(iso) ? `${iso}Z` : iso);
    return Number.isFinite(ms) ? ms : null;
}

/** What saveBlobAs needs from the browser (injected so it can be checked without one). */
export interface BlobSaveEnv {
    createObjectURL: (blob: Blob) => string;
    revokeObjectURL: (url: string) => void;
    createAnchor: () => {href: string; download: string; click: () => void};
    attach: (a: unknown) => void;
    detach: (a: unknown) => void;
    later: (fn: () => void, ms: number) => void;
}

/** Delay before the object URL is revoked, so Safari has started the download. */
export const REVOKE_DELAY_MS = 1000;

/**
 * Hands a fetched blob to the browser as a download via a synthesized `<a>`
 * click, then revokes the object URL after REVOKE_DELAY_MS (never before the
 * click, and exactly once, so the blob doesn't stay in memory).
 */
export function saveBlobAs(blob: Blob, filename: string, env: BlobSaveEnv): void {
    const objectUrl = env.createObjectURL(blob);
    const a = env.createAnchor();
    a.href = objectUrl;
    a.download = filename || "download";
    env.attach(a);
    try {
        a.click();
    } finally {
        env.detach(a);
        env.later(() => env.revokeObjectURL(objectUrl), REVOKE_DELAY_MS);
    }
}

/** fkqi F41: the real browser BlobSaveEnv (for callers outside the file card). */
export function browserSaveEnv(): BlobSaveEnv {
    return {
        createObjectURL: (b) => URL.createObjectURL(b),
        revokeObjectURL: (u) => URL.revokeObjectURL(u),
        createAnchor: () => document.createElement("a"),
        attach: (a) => document.body.appendChild(a as HTMLAnchorElement),
        detach: (a) => document.body.removeChild(a as HTMLAnchorElement),
        later: (fn, ms) => { window.setTimeout(fn, ms); },
    };
}

/** True once `expires_at` has passed (a card can show Expired before any request). */
export function isExpiredAt(expiresAt: unknown, nowMs: number): boolean {
    const ms = expiryMs(expiresAt);
    return ms !== null && ms <= nowMs;
}

/**
 * What a failed request means. A refused (foreign) URL or 404 → gone,
 * 410 → expired, anything else (network, 5xx, 401) → retry.
 */
export function failureFor(status: number | null, refused: boolean): FileCardFailure {
    if (refused) return "gone";
    return (status !== null ? unavailableForStatus(status) : null) ?? "retry";
}

/** Which unavailable state an HTTP status means; null = not a "file is gone" answer. */
export function unavailableForStatus(status: number): FileCardUnavailable | null {
    if (status === 410) return "expired";
    if (status === 404) return "gone";
    return null;
}

/** "1 row" / "1,240 rows"; null when the count is missing or not a whole number ≥ 0. */
export function rowCountLabel(rowCount: unknown): string | null {
    if (typeof rowCount !== "number" || !Number.isInteger(rowCount) || rowCount < 0) return null;
    return `${rowCount.toLocaleString("en-IN")} ${rowCount === 1 ? "row" : "rows"}`;
}

const EXPIRY_FMT = new Intl.DateTimeFormat("en-IN", {
    timeZone: "Asia/Kolkata",
    day: "numeric",
    month: "short",
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
});

/** "Available until 26 Dec, 2:30 pm IST"; null when the file never expires. */
export function expiryLabel(expiresAt: unknown): string | null {
    const ms = expiryMs(expiresAt);
    if (ms === null) return null;
    return `Available until ${EXPIRY_FMT.format(new Date(ms))} IST`;
}

export interface FileKind {
    /** Short type label: "CSV", "PDF", "Excel", "Image", "Text", "TSV" or "File". */
    label: string;
    /** Phosphor icon class. */
    icon: string;
}

const extOf = (name: string): string => {
    const m = /\.([a-z0-9]{1,8})$/i.exec((name || "").trim());
    return m ? m[1].toLowerCase() : "";
};

/** Type label + icon from the mime type, falling back to the file extension. */
export function fileKind(mime: string, name: string): FileKind {
    const m = (mime || "").toLowerCase().split(";")[0].trim();
    const ext = extOf(name);
    if (m === "text/csv" || m.endsWith("/csv") || ext === "csv") return {label: "CSV", icon: "ph-file-csv"};
    if (m === "application/pdf" || m.endsWith("/pdf") || ext === "pdf") return {label: "PDF", icon: "ph-file-pdf"};
    if (m.includes("spreadsheet") || m === "application/vnd.ms-excel" || ext === "xlsx" || ext === "xls")
        return {label: "Excel", icon: "ph-file-xls"};
    if (m.startsWith("image/")) return {label: "Image", icon: "ph-file-image"};
    if (m === "text/tab-separated-values" || ext === "tsv") return {label: "TSV", icon: "ph-file-text"};
    if (m === "text/plain" || ext === "txt") return {label: "Text", icon: "ph-file-text"};
    return {label: "File", icon: "ph-file"};
}

/** "820 B" / "12.4 KB" / "1.2 MB"; "" when unknown. */
export function humanBytes(n: number | undefined | null): string {
    if (typeof n !== "number" || !isFinite(n) || n < 0) return "";
    if (n < 1024) return `${n} B`;
    if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
    if (n < 1024 * 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(1)} MB`;
    return `${(n / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

/** A browser tab can preview it natively (the Open button shows). */
/**
 * ak-yq0c: the type an attachment is OPENED with (a blob URL in a new tab runs
 * on the app origin). Pinned from the name's extension via the shared
 * allowlist (PDF / raster images); the served type only counts when it is
 * exactly one of those. svg / html / anything else: no Open (Download works).
 */
export function attachmentPreviewType(mime: string | null | undefined, name?: string | null): string | null {
    const ext = extensionOfName(name);
    if (ext) return previewTypeForExtension(ext);
    return allowedServedType(mime);
}

export function isPreviewable(mime: string, name?: string | null): boolean {
    return attachmentPreviewType(mime, name) !== null;
}

/** The name the card shows: "File" when blank; masked like the chat text under Hide amounts. */
export function cardName(name: string | null | undefined, amountsHidden: boolean): string {
    const n = (name || "").trim() || "File";
    return amountsHidden ? maskAmountsInText(n, 300) : n;
}

/** ak-bs32 F9: the tail a narrow card keeps visible (date range + extension). */
export const NAME_TAIL_CHARS = 16;

const ISO_DATE = /(19|20)\d{2}-\d{2}(-\d{2})?/;

/**
 * Split a name for middle truncation. The head gives way first (CSS), so the
 * tail is what a narrow card keeps:
 *  - a name with an ISO date keeps everything from the first date on, so a
 *    range ("…2026-11-01_2026-11-30…") stays whole and exports tell apart;
 *  - otherwise the last NAME_TAIL_CHARS (the extension and what precedes it),
 *    starting just after an "_" or a space when one is near.
 * Short names, and names that start with the date, are not split.
 */
export function middleSplit(name: string): {head: string; tail: string} {
    const chars = Array.from(name);
    if (chars.length <= NAME_TAIL_CHARS + 4) return {head: name, tail: ""};
    const date = ISO_DATE.exec(name);
    if (date) {
        const at = Array.from(name.slice(0, date.index)).length;
        return at >= 4 ? {head: chars.slice(0, at).join(""), tail: chars.slice(at).join("")} : {head: name, tail: ""};
    }
    let at = chars.length - NAME_TAIL_CHARS;
    for (let i = at; i <= at + 6; i += 1) {
        if (chars[i - 1] === "_" || chars[i - 1] === " ") {
            at = i;
            break;
        }
    }
    return {head: chars.slice(0, at).join(""), tail: chars.slice(at).join("")};
}

/** The card's meta line: type · size · rows, each part only when known (never an amount). */
export function fileCardMetaLine(
    kindLabel: string,
    sizeLabel: string,
    rowCount: unknown,
): string {
    return [kindLabel || null, sizeLabel || null, rowCountLabel(rowCount)]
        .filter((p): p is string => !!p)
        .join(" · ");
}

/** The unavailable card's line. */
export function unavailableText(kind: FileCardUnavailable): string {
    return kind === "expired"
        ? "This file has expired. Ask the assistant to export it again."
        : "No longer available. Ask the assistant to make it again.";
}

/** The retry line after a failure that may recover. */
export function retryText(action: "download" | "open"): string {
    return `${action === "open" ? "Couldn't open it." : "Couldn't download it."} Check the connection and try again.`;
}

/** ak-wuln: expires_at / row_count from a file payload, only when well-typed. */
export function optionalFileExtras(raw: {expires_at?: unknown; row_count?: unknown}): {expires_at?: string; row_count?: number} {
  return {
    ...(typeof raw.expires_at === "string" && raw.expires_at ? { expires_at: raw.expires_at } : {}),
    ...(typeof raw.row_count === "number" && Number.isInteger(raw.row_count) && raw.row_count >= 0
      ? { row_count: raw.row_count }
      : {}),
  };
}
