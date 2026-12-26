// fkqi slice 2 (Files). Pure helpers for the vault page.

/**
 * F21: a list reload must not bring back items whose soft-delete undo window
 * is still open (they're hidden locally; the BE delete runs when it ends).
 */
export function withoutPending<T extends {id: string}>(items: readonly T[] | null | undefined, pendingIds: ReadonlySet<string>): T[] {
    if (!Array.isArray(items)) return [];
    return pendingIds.size === 0 ? [...items] : items.filter((it) => !pendingIds.has(it?.id));
}

/**
 * F20: whether a preview response is still the latest request. Open A then
 * B: if A's blob arrives last it must not render under B's title.
 */
export function isLatestRequest(token: number, latest: number): boolean {
    return token === latest;
}

/**
 * F25: pdf-lib refuses a password-protected PDF with a fixed message (the
 * class name can be minified, so match the message).
 */
export function isEncryptedPdfError(e: unknown): boolean {
    return e instanceof Error && /\bis encrypted\b/i.test(e.message);
}

export const ENCRYPTED_PDF_WATERMARK_NOTE =
    "This PDF is password-protected, so it can't be watermarked. Use \"Download the original without a watermark\" instead.";
