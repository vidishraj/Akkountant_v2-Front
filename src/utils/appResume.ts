// ak-84mp (ak-cgxj b3 P2): a warm app (an installed PWA or a tab left open
// for days) never reloads, so it kept the build it opened with and the data it
// loaded then. Pure rules for "the app came back", the Kite day rollover and
// "a newer build is deployed"; components/AppResume wires them to the page.

/** Hidden at least this long → the data on screen is old enough to refetch. */
export const RESUME_MIN_HIDDEN_MS = 10 * 60_000;
/** While visible, look for a new deploy this often. */
export const VERSION_POLL_MS = 30 * 60_000;
/** Kite access tokens lapse at 06:00 IST every day. */
export const KITE_RESET_IST_HOUR = 6;

const DAY_MS = 24 * 60 * 60_000;
const IST_OFFSET_MS = 330 * 60_000; // UTC+05:30, no DST

/** True when an `hour`:00 IST boundary lies in (fromMs, toMs]. */
export function crossedIstHour(fromMs: number, toMs: number, hour: number = KITE_RESET_IST_HOUR): boolean {
    if (!Number.isFinite(fromMs) || !Number.isFinite(toMs) || toMs <= fromMs) return false;
    const shift = IST_OFFSET_MS - hour * 60 * 60_000;
    return Math.floor((toMs + shift) / DAY_MS) > Math.floor((fromMs + shift) / DAY_MS);
}

export interface ResumeDetail {
    hiddenMs: number;
    /** 06:00 IST passed while hidden: the Kite session has lapsed. */
    kiteReset: boolean;
}

/**
 * What a hidden → visible transition means. null = nothing to do: a short
 * switch away that didn't cross the Kite reset.
 */
export function resumeDetail(
    hiddenAt: number | null,
    now: number,
    minHiddenMs: number = RESUME_MIN_HIDDEN_MS,
): ResumeDetail | null {
    if (hiddenAt === null || !Number.isFinite(hiddenAt) || !Number.isFinite(now)) return null;
    const hiddenMs = now - hiddenAt;
    if (hiddenMs <= 0) return null;
    const kiteReset = crossedIstHour(hiddenAt, now);
    return hiddenMs >= minHiddenMs || kiteReset ? {hiddenMs, kiteReset} : null;
}

// Vite's entry chunk: /assets/index-<hash>.js. Its name changes with every
// build whose code changed, so it identifies the deploy.
const ENTRY_RE = /(?:^|\/)(index-[\w-]+\.js)(?:[?#].*)?$/;

/** The entry chunk's file name from a script src, else null. */
export function entryName(src: string | null | undefined): string | null {
    if (typeof src !== "string") return null;
    const m = ENTRY_RE.exec(src.trim());
    return m ? m[1] : null;
}

/** The entry chunk named by a fetched index.html, else null. */
export function entryFromHtml(html: string | null | undefined): string | null {
    if (typeof html !== "string") return null;
    const tags = html.match(/<script\b[^>]*>/gi) ?? [];
    for (const tag of tags) {
        if (!/\btype\s*=\s*["']module["']/i.test(tag)) continue;
        const src = /\bsrc\s*=\s*["']([^"']+)["']/i.exec(tag);
        const name = entryName(src ? src[1] : null);
        if (name) return name;
    }
    return null;
}

/**
 * A newer build is live when both names are known and differ. Unknown on
 * either side (dev server, an error page, a proxy's HTML) is never "new".
 */
export function isNewBuild(running: string | null, deployed: string | null): boolean {
    return !!running && !!deployed && running !== deployed;
}

/** Window event the AppResume bridge fires; pages refetch on it. */
export const APP_RESUME_EVENT = "akk:app-resume";
