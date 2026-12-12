// ak-glom (review M5): after a deploy, an open tab still references the OLD
// hashed chunks, so a lazy page / the assistant drawer fails to load with
// "Failed to fetch dynamically imported module" (Chrome), "Importing a module
// script failed" (Safari) or "error loading dynamically imported module"
// (Firefox). Recover by reloading ONCE to pick up the new index.html. A
// sessionStorage timestamp stops a reload loop when the chunk is genuinely
// unavailable (offline / server down): at most one reload per GUARD_MS.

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

function safeSession(): StorageLike | null {
    try {
        return window.sessionStorage;
    } catch {
        return null;
    }
}

/** Install the global handlers (call once at startup). */
export function installChunkReload(): void {
    const reload = () => window.location.reload();
    // Vite fires this when a dynamic import's preload fails.
    window.addEventListener("vite:preloadError", (e) => {
        if (reloadOnce(safeSession(), reload)) e.preventDefault();
    });
    window.addEventListener("unhandledrejection", (e) => {
        if (isChunkLoadError(e.reason)) reloadOnce(safeSession(), reload);
    });
}

/** For error boundaries: reload once when the caught error is a chunk failure. */
export function handleChunkError(err: unknown): boolean {
    return isChunkLoadError(err) ? reloadOnce(safeSession(), () => window.location.reload()) : false;
}
