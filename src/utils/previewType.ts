// ak-gowv X2 / ak-yq0c: the MIME type a file is PREVIEWED with (vault preview
// and assistant attachment "Open"). Never the served type: a blob URL runs on
// the app origin, so an HTML- or SVG-typed blob could run script there. The
// bytes are re-wrapped with a type taken from the extension: PDF, or a raster
// image. Anything else (svg, html, xml, ...) has no preview; Download works.

const PREVIEW_TYPES: Record<string, string> = {
    pdf: "application/pdf",
    png: "image/png",
    jpg: "image/jpeg",
    jpeg: "image/jpeg",
    gif: "image/gif",
    bmp: "image/bmp",
    webp: "image/webp",
};

/** The pinned type for an extension (trimmed, dot and case ignored), else null. */
export function previewTypeForExtension(ext: string | null | undefined): string | null {
    const e = (ext ?? "").trim().replace(/^\./, "").trim().toLowerCase();
    return e && Object.prototype.hasOwnProperty.call(PREVIEW_TYPES, e) ? PREVIEW_TYPES[e] : null;
}

/** The extension of a file name ("a.PDF " -> "PDF"), or "". */
export function extensionOfName(name: string | null | undefined): string {
    return /\.([a-z0-9]+)\s*$/i.exec(name ?? "")?.[1] ?? "";
}

/** The served type only when it IS one of the pinned types (exact, params dropped). */
export function allowedServedType(mime: string | null | undefined): string | null {
    const m = (mime ?? "").toLowerCase().split(";")[0].trim();
    return Object.values(PREVIEW_TYPES).includes(m) ? m : null;
}
