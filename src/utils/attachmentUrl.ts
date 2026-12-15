// ak-umgl (security): where an agent file attachment may be fetched from.
//
// FileAttachmentCard fetches the file with the user's X-Firebase-ID token
// (a JWT). Before this, resolveUrl() passed any absolute http(s) URL
// straight through, so an attachment whose url pointed at another host
// (model output, a tampered message) would have sent the token there.
//
// Rule: the URL is resolved and NORMALISED first (so "../", "//host" and
// "%2e%2e" tricks collapse), then accepted only if it lies under
// `<API_BASE_URL>user-files/` on the API's own origin. Anything else is
// refused: no request is made and no token leaves the app.

export const ATTACHMENT_PATH = "user-files/";

/**
 * The absolute URL to fetch for an attachment, or null when it must not be
 * fetched with credentials.
 *  - `url`: what the BE sent (normally "/api/user-files/<uuid>").
 *  - `apiBase`: API_BASE_URL ("/api/" or an absolute "https://host/api/").
 *  - `origin`: window.location.origin (resolves a relative apiBase).
 */
export function attachmentRequestUrl(url: unknown, apiBase: string, origin: string): string | null {
    if (typeof url !== "string" || !url.trim()) return null;
    let base: URL;
    try {
        base = new URL(apiBase.endsWith("/") ? apiBase : `${apiBase}/`, origin);
    } catch {
        return null;
    }
    const raw = url.trim();
    let target: URL;
    try {
        if (/^[a-z][a-z0-9+.-]*:/i.test(raw) || raw.startsWith("//")) {
            // Absolute (any scheme) or protocol-relative: take it as given and
            // let the origin/prefix check below decide.
            target = new URL(raw, base);
        } else {
            // Server path: "/api/user-files/x" or "user-files/x" → under the API base.
            const path = raw.replace(/^\/+/, "");
            const basePath = base.pathname.replace(/^\/+/, "");
            target = new URL(path.startsWith(basePath) ? `/${path}` : path, base);
        }
    } catch {
        return null;
    }
    if (target.protocol !== "https:" && target.protocol !== "http:") return null;
    if (target.origin !== base.origin) return null;
    if (target.username || target.password) return null;
    const allowedPrefix = `${base.pathname}${ATTACHMENT_PATH}`;
    if (!target.pathname.startsWith(allowedPrefix) || target.pathname.length === allowedPrefix.length) return null;
    return target.toString();
}
