// ak-36mz: harden the email-body iframe.
//
// The body HTML is rendered via srcDoc in an iframe sandboxed without
// scripts. Without a CSP, remote images / tracking pixels / remote CSS and
// fonts still load, which leaks "opened at <time> from <IP>" to senders and
// third parties. This injects a CSP meta so only inline styles and inline
// (data:/cid:) images are allowed. Nothing remote loads.

// ak-9i7a: form-action 'none' — a form in the body can't post anywhere.
export const EMAIL_BODY_CSP = "default-src 'none'; img-src data: cid:; style-src 'unsafe-inline'; form-action 'none'";

const META = `<meta http-equiv="Content-Security-Policy" content="${EMAIL_BODY_CSP}">`;

/**
 * ak-9i7a: link containment (prod verify of ak-36mz). The sandbox blocks
 * scripts but NOT the frame navigating itself, so clicking a link in the
 * body replaced the CSP'd srcdoc with the remote page — which has no CSP and
 * loads trackers inside the app. Now every link targets a NEW tab (never the
 * iframe) and sends no referrer:
 * - `<base target="_blank">` makes that the default for every <a>;
 * - `<meta name="referrer" content="no-referrer">` strips the Referer;
 * - hardenEmailLinks() (iframe onLoad) also stamps target/rel on each link
 *   so the new tab gets no opener handle back into the app.
 * The iframe keeps no allow-scripts and no allow-top-navigation.
 */
export const EMAIL_LINK_HEAD = `<meta name="referrer" content="no-referrer"><base target="_blank">`;

/** sandbox for email-body iframes: popups only for the new-tab links. */
export const EMAIL_IFRAME_SANDBOX = "allow-same-origin allow-popups allow-popups-to-escape-sandbox";

/** iframe onLoad: force every link into a new, opener-less, referrer-less tab. */
export function hardenEmailLinks(iframe: HTMLIFrameElement | null): void {
    const doc = iframe?.contentDocument;
    if (!doc) return;
    doc.querySelectorAll("a[href], area[href]").forEach((a) => {
        a.setAttribute("target", "_blank");
        a.setAttribute("rel", "noopener noreferrer");
    });
    // Forms could also navigate the frame; the CSP blocks nothing for forms
    // without form-action, so neutralise them.
    doc.querySelectorAll("form").forEach((f) => {
        f.setAttribute("target", "_blank");
        f.addEventListener("submit", (e) => e.preventDefault());
    });
}

/**
 * ak-36mz review fix: NEVER locate <head> by text search. Sender HTML can
 * defeat that with decoys (a "<head>" inside a comment, an attribute value,
 * or after body content), which leaves the CSP unhonoured. Instead the
 * output always starts with a standards doctype immediately followed by the
 * CSP meta, so the parser's implied <head> receives it before ANY sender
 * byte. A sender's own leading doctype is dropped (a later one is ignored by
 * the parser anyway); its <html>/<head> tags are merged or ignored as usual.
 */
export function withEmailBodyCsp(html: string): string {
    const body = html.replace(/^\uFEFF?\s*<!doctype[^>]*>/i, "");
    return `<!doctype html>${META}${EMAIL_LINK_HEAD}${body}`;
}
