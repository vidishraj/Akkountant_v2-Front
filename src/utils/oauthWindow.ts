/**
 * ak-n18d: start a Kite / Google sign-in so it also works in the installed
 * app (home-screen PWA).
 *
 * In a normal tab: a full-page redirect (mode "tab"); the server's callback
 * sends the browser back to the app with ?kite= / ?google= (oauthReturn.ts).
 *
 * Installed (standalone): the sign-in opens in a separate window (mode
 * "popup"; on iOS a Safari sheet the user closes with Done). The app stays
 * where it was and watches for the connection to land (resumePoller.ts).
 * window.open must run inside the tap, before any await, or the phone blocks
 * it: with a fresh prefetched URL we open it directly; otherwise we open an
 * empty window at once and point it at the URL once it has been fetched.
 */
import {createResumePoller, type ResumePoller} from "./resumePoller.ts";

export type OAuthMode = "popup" | "tab";

export function isStandalone(): boolean {
    if (typeof window === "undefined") return false;
    const nav = window.navigator as Navigator & {standalone?: boolean};
    if (nav.standalone === true) return true;
    return typeof window.matchMedia === "function" && window.matchMedia("(display-mode: standalone)").matches;
}

/** A sign-in URL with its server-side state expiry (epoch ms; null = unknown). */
export interface SignInUrl {
    url: string;
    expiresAt: number | null;
}

/** Keep a minute of margin so the user has time to sign in before the state expires. */
const EXPIRY_MARGIN_MS = 60 * 1000;

export function isFresh(u: SignInUrl | null, now = Date.now()): u is SignInUrl {
    return u !== null && u.url !== "" && u.expiresAt !== null && u.expiresAt - EXPIRY_MARGIN_MS > now;
}

/** ISO timestamp → epoch ms, or null when missing / unparseable. */
export function parseExpiry(iso: unknown): number | null {
    if (typeof iso !== "string" || iso === "") return null;
    const t = Date.parse(iso);
    return Number.isFinite(t) ? t : null;
}

export type OpenResult = "popup" | "redirect" | "failed";

/**
 * Open the sign-in. Call synchronously from the click handler.
 * `prefetched` is a popup-mode URL fetched earlier (used only if still fresh);
 * `fetchUrl(mode)` gets a new one. Resolves "popup" when a window was opened
 * (start watching), "redirect" when the page is navigating away, "failed"
 * when no URL could be had.
 */
export async function openSignIn(
    fetchUrl: (mode: OAuthMode) => Promise<string | null>,
    prefetched: SignInUrl | null = null,
): Promise<OpenResult> {
    if (isStandalone()) {
        if (isFresh(prefetched)) {
            const direct = window.open(prefetched.url, "_blank");
            if (direct) {
                detachOpener(direct);
                return "popup";
            }
        } else {
            const win = window.open("", "_blank");
            if (win) {
                detachOpener(win);
                let url: string | null = null;
                try {
                    url = await fetchUrl("popup");
                } catch {
                    url = null;
                }
                if (!url) {
                    win.close();
                    return "failed";
                }
                win.location.href = url;
                return "popup";
            }
        }
        // Blocked: fall back to a full-page redirect below.
    }
    const url = await fetchUrl("tab");
    if (!url) return "failed";
    window.location.href = url;
    return "redirect";
}

function detachOpener(win: Window): void {
    try {
        win.opener = null;
    } catch {
        // Cross-origin already; nothing to detach.
    }
}

/**
 * Watch for a sign-in to land: poll `check` (resumePoller) and check at once
 * whenever the app becomes visible or focused again. Returns a stop function.
 */
export function watchForSignIn(check: () => Promise<boolean>, onDone: (connected: boolean) => void): () => void {
    let poller: ResumePoller | null = null;
    const onVisible = () => {
        if (document.visibilityState === "visible") poller?.nudge();
    };
    const onFocus = () => poller?.nudge();
    const detach = () => {
        document.removeEventListener("visibilitychange", onVisible);
        window.removeEventListener("focus", onFocus);
        window.removeEventListener("pageshow", onFocus);
    };
    poller = createResumePoller({
        check,
        isHidden: () => document.visibilityState === "hidden",
        onDone: (connected) => {
            detach();
            onDone(connected);
        },
    });
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("focus", onFocus);
    window.addEventListener("pageshow", onFocus);
    poller.start();
    return () => {
        detach();
        poller?.stop();
    };
}
