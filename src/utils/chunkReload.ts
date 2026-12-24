// ak-glom (review M5): after a deploy, an open tab still references the OLD
// hashed chunks, so a lazy page / the assistant drawer fails to load with
// "Failed to fetch dynamically imported module" (Chrome), "Importing a module
// script failed" (Safari) or "error loading dynamically imported module"
// (Firefox). Recover by reloading ONCE to pick up the new index.html. A
// sessionStorage timestamp stops a reload loop when the chunk is genuinely
// unavailable: at most one reload per GUARD_MS.
//
// ak-eivx (cgxj b3 P1-2): a chunk that fails because the network dropped is
// NOT a deploy. Reloading offline lands an installed app on the browser's
// error page (chrome-error://) with no browser UI to get back. So reload only
// when the browser is online AND a no-store HEAD of index.html succeeds;
// otherwise mark the reload pending (the connectivity banner says "You're
// offline") and reload once the server answers again.

import {decideChunkRecovery, markPendingReload, probeServer, reportNetworkFailure} from "./connectivity.ts";

const KEY = "akk.chunkReloadAt";
export const GUARD_MS = 60_000;

const PATTERNS = [
    /Failed to fetch dynamically imported module/i,
    /Importing a module script failed/i,
    /error loading dynamically imported module/i,
    /Unable to preload CSS/i,
    /Loading chunk [\w-]+ failed/i,
];

export function isChunkLoadError(err: unknown): boolean {
    const msg = typeof err === "string" ? err
        : err && typeof err === "object" && "message" in err ? String((err as {message: unknown}).message) : "";
    return PATTERNS.some((re) => re.test(msg));
}

interface StorageLike {
    getItem(k: string): string | null;
    setItem(k: string, v: string): void;
}

/**
 * Reload once per GUARD_MS. Returns true when a reload was triggered.
 * Review m1: with NO usable sessionStorage (absent / blocked / throws) the
 * guard can't be recorded, so an auto-reload could loop forever: return
 * false and let the caller offer a MANUAL reload instead.
 */
export function reloadOnce(storage: StorageLike | null, reload: () => void, now: number = Date.now()): boolean {
    if (!storage) return false;
    try {
        const last = Number(storage.getItem(KEY) ?? 0);
        if (Number.isFinite(last) && last > 0 && now - last < GUARD_MS) return false;
        storage.setItem(KEY, String(now));
        if (storage.getItem(KEY) !== String(now)) return false; // write silently dropped
    } catch {
        return false;
    }
    reload();
    return true;
}

/** m2: would reloadOnce allow a reload right now? Read-only (no write). */
export function canReloadNow(storage: StorageLike | null, now: number = Date.now()): boolean {
    if (!storage) return false;
    try {
        const last = Number(storage.getItem(KEY) ?? 0);
        return !(Number.isFinite(last) && last > 0 && now - last < GUARD_MS);
    } catch {
        return false;
    }
}

function safeSession(): StorageLike | null {
    try {
        return window.sessionStorage;
    } catch {
        return null;
    }
}

/** One guarded reload (shared with the connectivity banner / 'online' listener). */
export function guardedReload(): boolean {
    return reloadOnce(safeSession(), () => window.location.reload());
}

const browserOnline = (): boolean => typeof navigator === "undefined" || navigator.onLine !== false;

/**
 * ak-eivx: recover from a chunk failure without reloading into a dead page.
 * Online + server answers → guarded reload. Otherwise → pending; the reload
 * happens when connectivity returns (see connectivity.ts checkConnectivity).
 * Resolves to what was done (for checks).
 */
export async function recoverFromChunkError(
    reload: () => boolean = guardedReload,
    online: boolean = browserOnline(),
    probe: () => Promise<boolean> = () => probeServer(),
): Promise<"reloaded" | "pending" | "blocked"> {
    const decision = await decideChunkRecovery(online, probe);
    if (decision === "wait") {
        reportNetworkFailure(Date.now(), online);
        markPendingReload();
        return "pending";
    }
    return reload() ? "reloaded" : "blocked";
}

/** ak-eivx: a manual "Reload page" button. Reload only when the server
 *  answers; otherwise leave the page as is and let the banner say why (the
 *  reload then happens on reconnect). */
export async function reloadIfReachable(
    reload: () => void = () => window.location.reload(),
    online: boolean = browserOnline(),
    probe: () => Promise<boolean> = () => probeServer(),
): Promise<boolean> {
    if ((await decideChunkRecovery(online, probe)) === "reload") {
        reload();
        return true;
    }
    reportNetworkFailure(Date.now(), online);
    markPendingReload();
    return false;
}

/** Install the global handlers (call once at startup). */
export function installChunkReload(): void {
    // Vite fires this when a dynamic import's preload fails. Swallow the error
    // only when we're about to reload (online AND the guard allows it);
    // otherwise let it reach the boundary, which renders its fallback (and
    // its manual Reload) while the reload waits for the network / the guard.
    window.addEventListener("vite:preloadError", (e) => {
        if (browserOnline() && canReloadNow(safeSession())) e.preventDefault();
        void recoverFromChunkError();
    });
    window.addEventListener("unhandledrejection", (e) => {
        if (isChunkLoadError(e.reason)) void recoverFromChunkError();
    });
}

/** For error boundaries: recover when the caught error is a chunk failure.
 *  Returns true when a recovery (reload now or once back online) started. */
export function handleChunkError(err: unknown): boolean {
    if (!isChunkLoadError(err)) return false;
    void recoverFromChunkError();
    return true;
}
