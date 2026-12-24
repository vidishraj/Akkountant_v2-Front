// ak-kw2c: the app side of public/sw.js's precache. The worker is registered
// for everyone in production (it holds app code only, never data), and a new
// worker WAITS until the user accepts "Update ready · Reload" (or the next
// cold launch), so a page never switches code under an open form.

export const SW_URL = "/sw.js";
export const SKIP_WAITING_MESSAGE = {type: "akk-skip-waiting"} as const;
/** If the new worker doesn't take over in time, reload anyway. */
export const TAKEOVER_TIMEOUT_MS = 4000;

export type UpdateAction = "skip-waiting" | "reload";

/** A waiting worker AND a controlled page: activate it first, then reload. */
export function updateAction(hasWaiting: boolean, hasController: boolean): UpdateAction {
    return hasWaiting && hasController ? "skip-waiting" : "reload";
}

function swAvailable(): boolean {
    return typeof navigator !== "undefined" && "serviceWorker" in navigator;
}

/** Register the one worker (same URL + scope as push, so it's the same registration). */
export function registerAppWorker(): void {
    if (!import.meta.env.PROD || !swAvailable()) return;
    void navigator.serviceWorker.register(SW_URL, {scope: "/"}).catch(() => undefined);
}

/** Ask the browser to look for a new sw.js now (e.g. on resume). */
export function checkWorkerUpdate(): void {
    if (!swAvailable()) return;
    void navigator.serviceWorker.getRegistration("/")
        .then((reg) => reg?.update())
        .catch(() => undefined);
}

/** The Update-ready button: hand over to the waiting worker, then reload once. */
export async function applyUpdate(reload: () => void = () => window.location.reload()): Promise<void> {
    let reg: ServiceWorkerRegistration | undefined;
    try {
        reg = swAvailable() ? await navigator.serviceWorker.getRegistration("/") : undefined;
    } catch {
        reg = undefined;
    }
    const waiting = reg?.waiting ?? null;
    if (!waiting || updateAction(true, swAvailable() && !!navigator.serviceWorker.controller) === "reload") {
        reload();
        return;
    }
    let done = false;
    const once = () => {
        if (done) return;
        done = true;
        reload();
    };
    navigator.serviceWorker.addEventListener("controllerchange", once, {once: true});
    window.setTimeout(once, TAKEOVER_TIMEOUT_MS);
    waiting.postMessage(SKIP_WAITING_MESSAGE);
}
