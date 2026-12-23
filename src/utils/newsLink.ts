// ak-8bt3 (ak-71dv slice 12b): Wealth Digest news items carry an optional
// publisher `source` and article `url`. Both originate from the model; the
// server already keeps only plain public http(s) links, and this re-checks
// the shape in the browser (defence in depth) before anything becomes an
// <a href>. Pure, so it is covered by newsLink.check.ts.

const MAX_URL_LEN = 2048;
const MAX_SOURCE_LEN = 80;

/** The href to render, or null when the value isn't a plain http(s) link. */
export const safeNewsUrl = (raw: unknown): string | null => {
    if (typeof raw !== "string") return null;
    const s = raw.trim();
    if (!s || s.length > MAX_URL_LEN || /[\s"'<>`\\]/.test(s)) return null;
    let u: URL;
    try {
        u = new URL(s);
    } catch {
        return null;
    }
    if (u.protocol !== "http:" && u.protocol !== "https:") return null;
    if (u.username || u.password || !u.hostname.includes(".")) return null;
    return u.href;
};

/** Single-line publisher name, or null. */
export const cleanNewsSource = (raw: unknown): string | null => {
    if (typeof raw !== "string") return null;
    const s = raw.replace(/\s+/g, " ").trim();
    return s ? s.slice(0, MAX_SOURCE_LEN) : null;
};

export interface NewsLinkView {
    href: string | null;   // render <a> only when set
    label: string | null;  // publisher, or "Source" for a link without one
}

/** What NewsCard shows: a link, a plain source, or nothing. */
export const newsLinkView = (source: unknown, url: unknown): NewsLinkView => {
    const href = safeNewsUrl(url);
    const label = cleanNewsSource(source);
    return {href, label: label ?? (href ? "Source" : null)};
};
