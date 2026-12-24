// ak-eivx (cgxj b3 P1-2 / P1-3): one app-wide connectivity state.
//
// - "offline": the browser says there is no network (navigator.onLine false).
// - "unreachable": the network is up but the server doesn't answer (no
//   response, timeout, 502/503/504).
// - "online": the last request (or probe) reached the server.
//
// One banner (ConnectivityBanner) renders it, so pages don't each fire their
// own "Error fetching ..." toast. A lazy chunk that fails while the server
// can't be reached is NOT a deploy: reloading would land an installed app on
// the browser's error page with no way back. Such failures set pendingReload
// instead, and the reload happens once the server answers again.
//
// Pure helpers (decide*, isNetworkFailure, requestTimeoutFor, probeServer)
// are exported for src/utils/connectivity.check.ts.

export type ConnStatus = "online" | "offline" | "unreachable";

export interface ConnState {
    status: ConnStatus;
    /** A chunk failed to load while down; reload once the server answers. */
    pendingReload: boolean;
    /** Date.now() of the last reported network failure (0 = never). */
    lastFailureAt: number;
}

type Listener = (s: ConnState) => void;

let state: ConnState = {status: "online", pendingReload: false, lastFailureAt: 0};
const listeners = new Set<Listener>();

function set(next: Partial<ConnState>): void {
    const merged = {...state, ...next};
    if (merged.status === state.status && merged.pendingReload === state.pendingReload
        && merged.lastFailureAt === state.lastFailureAt) return;
    state = merged;
    for (const l of [...listeners]) l(state);
}

export const getConnectivity = (): ConnState => state;

export function subscribeConnectivity(l: Listener): () => void {
    listeners.add(l);
    return () => {
        listeners.delete(l);
    };
}

/** Calls `cb` each time the state goes from down (offline / unreachable) to
 *  online, e.g. to re-run a load that failed. Returns the unsubscribe. */
export function onReconnect(cb: () => void): () => void {
    let wasDown = state.status !== "online";
    return subscribeConnectivity((s) => {
        const down = s.status !== "online";
        if (wasDown && !down) cb();
        wasDown = down;
    });
}

/** Test hook: back to the initial state. */
export function resetConnectivity(): void {
    state = {status: "online", pendingReload: false, lastFailureAt: 0};
    listeners.clear();
}

const browserOnline = (): boolean =>
    typeof navigator === "undefined" || navigator.onLine !== false;

/** A request failed for network reasons (see isNetworkFailure). */
export function reportNetworkFailure(now: number = Date.now(), online: boolean = browserOnline()): void {
    set({status: online ? "unreachable" : "offline", lastFailureAt: now});
}

/** The server answered. */
export function reportReachable(): void {
    set({status: "online"});
}

export function markPendingReload(): void {
    set({pendingReload: true});
}

export function clearPendingReload(): void {
    set({pendingReload: false});
}

/** An error/warning toast this soon after a network failure is a symptom of
 *  it: the banner already says so, so the toast is dropped (no stacks). */
export const NETWORK_TOAST_WINDOW_MS = 4000;

export function suppressNetworkToast(tone: string, s: ConnState = state, now: number = Date.now()): boolean {
    if (tone !== "error" && tone !== "warning") return false;
    if (s.status === "online") return false;
    return s.lastFailureAt > 0 && now - s.lastFailureAt < NETWORK_TOAST_WINDOW_MS;
}

// ---------------------------------------------------------------- axios

interface AxiosLikeError {
    code?: string;
    message?: string;
    response?: {status?: number; data?: unknown; headers?: unknown};
    request?: unknown;
    __CANCEL__?: boolean;
}

/** The backend itself answered with a JSON error body (e.g. a deliberate 503
 *  "notifications unavailable"), as opposed to a proxy's HTML/empty gateway
 *  page. Covers parsed JSON, a JSON Blob (responseType "blob") and a JSON
 *  content-type. */
export function hasBackendErrorBody(response: AxiosLikeError["response"]): boolean {
    if (!response) return false;
    const data = response.data;
    if (data !== null && typeof data === "object" && !Array.isArray(data)) {
        const blobType = typeof Blob !== "undefined" && data instanceof Blob ? data.type : null;
        if (blobType === null) return true; // parsed JSON object
        if (/json/i.test(blobType)) return true;
    }
    const h = response.headers as Record<string, unknown> | {get?: (k: string) => unknown} | undefined;
    let ct: unknown;
    if (h && typeof (h as {get?: unknown}).get === "function") ct = (h as {get: (k: string) => unknown}).get("content-type");
    if (ct === undefined && h && typeof h === "object") ct = (h as Record<string, unknown>)["content-type"];
    return typeof ct === "string" && /application\/(problem\+)?json/i.test(ct);
}

/** No response at all, a timeout, or a gateway error (server down / restarting).
 *  A 502/503/504 carrying the backend's own JSON error is NOT a network
 *  failure: the server answered, and its message must reach the user.
 *  A cancelled request is not a failure. */
export function isNetworkFailure(error: unknown): boolean {
    if (!error || typeof error !== "object") return false;
    const e = error as AxiosLikeError;
    if (e.__CANCEL__ || e.code === "ERR_CANCELED") return false;
    const status = e.response?.status;
    if (typeof status === "number") {
        if (status !== 502 && status !== 503 && status !== 504) return false;
        return !hasBackendErrorBody(e.response);
    }
    return e.code === "ERR_NETWORK" || e.code === "ECONNABORTED" || e.code === "ETIMEDOUT"
        || /network error|timeout/i.test(e.message ?? "");
}

/** Default per-request timeout: a hung request must end, so the page can show
 *  an error with Retry instead of "Loading..." forever. */
export const DEFAULT_TIMEOUT_MS = 30_000;
/** Uploads, statement/email scans, PDF generation and bulk jobs. */
export const LONG_TIMEOUT_MS = 5 * 60_000;

const LONG_ENDPOINTS = [
    /(^|\/)uploadSecuritiesFile/,
    /(^|\/)files\/upload/,
    /(^|\/)startJob/,
    /(^|\/)jobs\/run-now/,
    /(^|\/)processJobEmails/,
    /(^|\/)readEmails(?!\/status)/,
    /(^|\/)readStatements/,
    /(^|\/)job-scanner\/(scan|gmail-refresh)/,
    /(^|\/)kite\/sync-holdings/,
    /(^|\/)freelance\/invoices\/pdf/,
    /(^|\/)freelance\/invoices\/[^/?]+\/sign/,
    /(^|\/)files\/[^/?]+\/(download|view)/,
    /(^|\/)freelance\/emails\/batch-relink/,
    /(^|\/)deleteAllInvestments/,
    // ak-u8m8: a live Gmail messages.get (InvestmentService.fetchEmailBody). The
    // other email reads (fetchInvestmentEmails, freelance/emails/search,
    // freelance/customers/<id>/emails) query processedEmails in the DB and
    // keep the default.
    /(^|\/)fetchEmailBody(?![\w-])/,
];

const isFormData = (d: unknown): boolean =>
    typeof FormData !== "undefined" && d instanceof FormData;

/**
 * Timeout for one request. An explicit per-call timeout (anything other than
 * the instance default) wins; FormData uploads, blob/arraybuffer downloads and
 * the long endpoints get LONG_TIMEOUT_MS; everything else DEFAULT_TIMEOUT_MS.
 */
export function requestTimeoutFor(url: string | undefined, data?: unknown, current?: number, responseType?: string): number {
    if (typeof current === "number" && current > 0 && current !== DEFAULT_TIMEOUT_MS) return current;
    if (isFormData(data)) return LONG_TIMEOUT_MS;
    if (responseType === "blob" || responseType === "arraybuffer") return LONG_TIMEOUT_MS;
    const u = url ?? "";
    return LONG_ENDPOINTS.some((re) => re.test(u)) ? LONG_TIMEOUT_MS : DEFAULT_TIMEOUT_MS;
}

// ---------------------------------------------------------------- probe

type FetchLike = (input: string, init?: {method?: string; cache?: "no-store"; signal?: AbortSignal}) => Promise<{ok: boolean; status: number}>;

export const PROBE_TIMEOUT_MS = 5000;

const probeUrl = (): string => {
    try {
        const base = (import.meta as {env?: {BASE_URL?: string}}).env?.BASE_URL ?? "/";
        return `${base.endsWith("/") ? base : `${base}/`}index.html`;
    } catch {
        return "/index.html";
    }
};

/** Can we load the app shell right now? A no-store HEAD of index.html (a
 *  reload needs exactly this to succeed). Never throws. */
export async function probeServer(
    fetchImpl: FetchLike | undefined = typeof fetch === "function" ? (fetch as unknown as FetchLike) : undefined,
    timeoutMs: number = PROBE_TIMEOUT_MS,
    url: string = probeUrl(),
): Promise<boolean> {
    if (!fetchImpl) return false;
    const ctl = typeof AbortController === "function" ? new AbortController() : undefined;
    const timer = setTimeout(() => ctl?.abort(), timeoutMs);
    try {
        const res = await fetchImpl(`${url}?probe=${Date.now()}`, {method: "HEAD", cache: "no-store", signal: ctl?.signal});
        return res.ok;
    } catch {
        return false;
    } finally {
        clearTimeout(timer);
    }
}

/** Chunk-load failure: reload only when the browser is online AND the probe
 *  succeeds; otherwise wait (pendingReload) and say so in the banner. */
export async function decideChunkRecovery(online: boolean, probe: () => Promise<boolean>): Promise<"reload" | "wait"> {
    if (!online) return "wait";
    return (await probe()) ? "reload" : "wait";
}

/**
 * Probe, then update the state. Returns true when the server answered.
 * `reload` runs only if a chunk reload was pending (the banner's Retry and
 * the 'online' listener share this).
 */
export async function checkConnectivity(
    reload: () => boolean | void,
    probe: () => Promise<boolean> = () => probeServer(),
    online: boolean = browserOnline(),
): Promise<boolean> {
    if (!online) {
        set({status: "offline"});
        return false;
    }
    const ok = await probe();
    if (!ok) {
        set({status: "unreachable"});
        return false;
    }
    const wasPending = state.pendingReload;
    set({status: "online", pendingReload: false});
    // The reload guard can refuse (one auto-reload per minute): keep it
    // pending so the banner offers a manual "Reload page".
    if (wasPending && reload() === false) set({pendingReload: true});
    return true;
}

let installed = false;

/** Browser online/offline events (call once at startup). */
export function installConnectivityListeners(reload: () => boolean | void = () => window.location.reload()): void {
    if (installed || typeof window === "undefined") return;
    installed = true;
    if (!browserOnline()) set({status: "offline"});
    window.addEventListener("offline", () => set({status: "offline"}));
    window.addEventListener("online", () => {
        void checkConnectivity(reload);
    });
}
