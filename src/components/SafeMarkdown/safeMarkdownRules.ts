// Pure rules behind SafeMarkdown (ak-551j, ak-umgl). Kept free of JSX so the
// component module exports only the components map (react-refresh).

/** Only http(s) URLs may become a (click-only) link. */
export function safeHttpUrl(src: unknown): string | null {
    if (typeof src !== "string" || !src.trim()) return null;
    try {
        const u = new URL(src.trim());
        return u.protocol === "https:" || u.protocol === "http:" ? u.toString() : null;
    } catch {
        return null;
    }
}

/** Visible text for a blocked image. */
export function blockedImageLabel(alt: unknown): string {
    const a = typeof alt === "string" ? alt.trim() : "";
    return a ? `Image: ${a}` : "Image";
}

export const SAFE_LINK_REL = "noopener noreferrer nofollow";

/**
 * ak-umgl: what a markdown link becomes.
 *  - "none": empty/missing href (react-markdown blanks `javascript:` etc. to
 *    "") → plain text; an <a href=""> would reload the app in a new tab.
 *  - "anchor": in-page "#…" (e.g. GFM footnotes) → same tab, no target/rel.
 *  - "external": everything else → new tab, noopener/noreferrer/nofollow.
 */
export function linkKind(href: unknown): "none" | "anchor" | "external" {
    if (typeof href !== "string" || !href.trim()) return "none";
    return href.trim().startsWith("#") ? "anchor" : "external";
}
