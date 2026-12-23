/**
 * ak-71dv (design Files.dc.html dlg 'download'): the identity-document
 * watermark carries what the copy is FOR ("Watermark — what's it for?").
 *
 * The PDF path draws with pdf-lib's standard Helvetica, which can only encode
 * WinAnsi (Latin-1 plus a few typographic marks). A character outside that
 * set makes drawText throw, so the purpose is reduced to safe text first:
 * anything else becomes "?". The canvas (image) path uses the same text so
 * both kinds of file carry the same stamp.
 */

export const DEFAULT_WATERMARK = "COPY FOR OVERSEER";
export const WATERMARK_PURPOSE_MAX = 80;

// Printable ASCII, Latin-1 letters, and the WinAnsi marks people type:
// · – — ‘ ’ “ ” …
const SAFE = /[\x20-\x7E\u00A0-\u00FF\u00B7\u2013\u2014\u2018\u2019\u201C\u201D\u2026]/;

/** The purpose as typed, trimmed, capped, single-line and font-safe. */
export function cleanWatermarkPurpose(raw: string): string {
    const oneLine = (raw || "").replace(/\s+/g, " ").trim();
    let out = "";
    for (const ch of Array.from(oneLine)) {
        out += SAFE.test(ch) ? ch : "?";
        if (out.length >= WATERMARK_PURPOSE_MAX) break;
    }
    return out.trim();
}

/** "{purpose or COPY FOR OVERSEER} · {IST date} · not for re-share". */
export function watermarkStamp(purpose: string, dateIst: string): string {
    const lead = cleanWatermarkPurpose(purpose) || DEFAULT_WATERMARK;
    return `${lead} · ${dateIst} · not for re-share`;
}
