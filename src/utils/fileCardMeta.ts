// ak-wuln (BE contract ak-0bwn): what an assistant file card says about its
// file. Pure helpers so the card's states are checkable without a browser.
//
// - expires_at: ISO-8601 UTC ("…Z"), or null / absent = never expires
//   (older attach_file_to_chat files, old history).
// - row_count: an int for CSV / xlsx exports, null for PDFs, absent on old
//   history. Neither field is required; a card without them looks as before.
// - GET /api/user-files/<uuid>: 404 = gone (deleted / not yours),
//   410 = expired (the bytes are swept after expires_at).

export type FileCardUnavailable = "gone" | "expired";

/** Epoch ms of a valid `expires_at`, else null (never / missing / junk). */
export function expiryMs(expiresAt: unknown): number | null {
    if (typeof expiresAt !== "string" || !expiresAt.trim()) return null;
    const ms = Date.parse(expiresAt);
    return Number.isFinite(ms) ? ms : null;
}

/** True once `expires_at` has passed (a card can show Expired before any request). */
export function isExpiredAt(expiresAt: unknown, nowMs: number): boolean {
    const ms = expiryMs(expiresAt);
    return ms !== null && ms <= nowMs;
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

/** The card's meta line: size · rows · expiry, each part only when known. */
export function fileCardMetaLine(
    sizeLabel: string,
    rowCount: unknown,
    expiresAt: unknown,
): string {
    return [sizeLabel || null, rowCountLabel(rowCount), expiryLabel(expiresAt)]
        .filter((p): p is string => !!p)
        .join(" · ");
}

/** The unavailable card's line. */
export function unavailableText(kind: FileCardUnavailable): string {
    return kind === "expired"
        ? "This file has expired. Ask the assistant to export it again."
        : "This file is no longer available";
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
