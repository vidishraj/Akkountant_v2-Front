// ak-w1o4 (push S-E): pure helpers for Web Push (BE contract on ak-nzm7,
// branch agent/ak-nzm7-r2). The service does the I/O; public/sw.js mirrors
// safeAppPath for notification clicks.

/** Deep links the server may send (contract). */
export const PUSH_PATHS = ["/home", "/wealth-digest", "/investments", "/freelance", "/transactions", "/backups"] as const;

/** A same-origin in-app path, else "/home". Never navigates off the app. */
export function safeAppPath(url: unknown, origin: string): string {
    if (typeof url !== "string" || !url.startsWith("/") || url[1] === "/" || url[1] === "\\") return "/home";
    let u: URL;
    try {
        u = new URL(url, origin);
    } catch {
        return "/home";
    }
    if (u.origin !== origin) return "/home";
    const ok = PUSH_PATHS.some((p) => u.pathname === p || u.pathname.startsWith(`${p}/`));
    return ok ? u.pathname + u.search : "/home";
}

/** VAPID public key (base64url) → bytes for pushManager.subscribe; null if malformed. */
export function vapidKeyBytes(key: unknown): Uint8Array | null {
    if (typeof key !== "string" || !/^[A-Za-z0-9_-]+={0,2}$/.test(key)) return null;
    const b64 = key.replace(/-/g, "+").replace(/_/g, "/").replace(/=+$/, "");
    const padded = b64 + "=".repeat((4 - (b64.length % 4)) % 4);
    let bin: string;
    try {
        bin = atob(padded);
    } catch {
        return null;
    }
    // An uncompressed P-256 point: 65 bytes starting 0x04.
    if (bin.length !== 65 || bin.charCodeAt(0) !== 4) return null;
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
}

/** Whether a subscription was made with this VAPID key (review m2: a rotated
 * server key needs a fresh subscription; the old one can't be sent to). */
export function sameServerKey(current: ArrayBuffer | ArrayBufferView | null | undefined, key: Uint8Array): boolean {
    if (!current) return false;
    const a = current instanceof ArrayBuffer
        ? new Uint8Array(current)
        : new Uint8Array(current.buffer, current.byteOffset, current.byteLength);
    return a.length === key.length && a.every((v, i) => v === key[i]);
}

export interface ClientInfo {
    userAgent: string;
    maxTouchPoints: number;
}

/** iPhone / iPad (iPadOS reports a Mac UA with touch). */
export function isIOS(c: ClientInfo): boolean {
    return /iPhone|iPad|iPod/.test(c.userAgent) || (/Macintosh/.test(c.userAgent) && c.maxTouchPoints > 1);
}

/** A short device label for the devices list, e.g. "iPhone · Safari". No names. */
export function deviceLabel(c: ClientInfo): string {
    const ua = c.userAgent;
    const device = /iPhone/.test(ua) ? "iPhone"
        : /iPad/.test(ua) || (/Macintosh/.test(ua) && c.maxTouchPoints > 1) ? "iPad"
            : /Android/.test(ua) ? "Android"
                : /Windows/.test(ua) ? "Windows"
                    : /Macintosh/.test(ua) ? "Mac"
                        : /Linux/.test(ua) ? "Linux" : "Browser";
    const browser = /Edg\//.test(ua) ? "Edge"
        : /Firefox\/|FxiOS/.test(ua) ? "Firefox"
            : /CriOS|Chrome\//.test(ua) ? "Chrome"
                : /Safari\//.test(ua) ? "Safari" : "";
    return (browser ? `${device} · ${browser}` : device).slice(0, 60);
}

export type PushState =
    | "loading"
    | "unsupported"         // this browser has no Web Push
    | "ios-install"         // iOS: only the Home Screen app can receive push
    | "server-off"          // the server has no VAPID keys yet
    | "blocked"             // the user denied permission for the site
    | "off"                 // can be turned on here
    | "on";                 // this device is registered

export interface PushStateInput {
    hasApis: boolean;               // serviceWorker + PushManager + Notification
    ios: boolean;
    standalone: boolean;
    permission: NotificationPermission | null;
    serverSupported: boolean | null; // null = /push/config not answered yet
    subscribed: boolean;             // a live subscription + a stored device id
}

/** What the "This device" row shows. iOS outside the Home Screen app has no
 * PushManager at all, so the install hint wins over "unsupported" there. */
export function pushState(i: PushStateInput): PushState {
    if (i.ios && !i.standalone) return "ios-install";
    if (!i.hasApis) return "unsupported";
    if (i.serverSupported === null) return "loading";
    if (!i.serverSupported) return "server-off";
    if (i.permission === "denied") return "blocked";
    return i.subscribed && i.permission === "granted" ? "on" : "off";
}

export interface PushPrefs {
    push_digest: boolean;
    push_needs_you: boolean;
    push_invoices: boolean;
    push_large_debit: boolean;
    push_large_debit_threshold: number;
    push_overdue_weekly: boolean;
    push_daily_cap: number;
    /** ak-ey6z (ak-k5la): iPhone backup pushes. Optional: absent on a server
     *  without the backups slice, and then the switches aren't shown. */
    push_backups?: boolean;
    push_backup_success?: boolean;
}

/** ak-ey6z: the optional backup push keys, only when the server sends them as booleans. */
export const BACKUP_PUSH_KEYS = ["push_backups", "push_backup_success"] as const;

export const PUSH_BOOL_KEYS = ["push_digest", "push_needs_you", "push_invoices", "push_large_debit", "push_overdue_weekly"] as const;
export const THRESHOLD_RANGE = {min: 1, max: 100_000_000} as const;
export const CAP_RANGE = {min: 1, max: 50} as const;

const intIn = (v: unknown, r: {min: number; max: number}): v is number =>
    typeof v === "number" && Number.isInteger(v) && v >= r.min && v <= r.max;

/** The push keys of a /userSettings body; null when any is missing or the
 * wrong type (a server without ak-nzm7 yet). No guessing of defaults. */
export function readPushPrefs(raw: unknown): PushPrefs | null {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
    const r = raw as Record<string, unknown>;
    if (!PUSH_BOOL_KEYS.every((k) => typeof r[k] === "boolean")) return null;
    if (!intIn(r.push_large_debit_threshold, THRESHOLD_RANGE) || !intIn(r.push_daily_cap, CAP_RANGE)) return null;
    return {
        push_digest: r.push_digest as boolean,
        push_needs_you: r.push_needs_you as boolean,
        push_invoices: r.push_invoices as boolean,
        push_large_debit: r.push_large_debit as boolean,
        push_large_debit_threshold: r.push_large_debit_threshold,
        push_overdue_weekly: r.push_overdue_weekly as boolean,
        push_daily_cap: r.push_daily_cap,
        ...Object.fromEntries(BACKUP_PUSH_KEYS.filter((k) => typeof r[k] === "boolean").map((k) => [k, r[k] as boolean])),
    };
}

export type IntParse = {ok: true; value: number} | {ok: false; message: string};

/** A whole number typed by the user (commas / spaces / ₹ allowed), in range. */
export function parseWholeNumber(text: string, r: {min: number; max: number}, what: string): IntParse {
    const t = text.replace(/[₹,\s]/g, "");
    const bad: IntParse = {ok: false, message: `${what} must be a whole number from ${r.min.toLocaleString("en-IN")} to ${r.max.toLocaleString("en-IN")}.`};
    if (!/^\d+$/.test(t)) return bad;
    const n = Number(t);
    return Number.isSafeInteger(n) && n >= r.min && n <= r.max ? {ok: true, value: n} : bad;
}

export interface PushDevice {
    id: number;
    label: string | null;
    createdAt: string | null;
    lastSuccessAt: string | null;
    disabled: boolean;
}

const isoOrNull = (v: unknown): string | null => (typeof v === "string" && v ? v : null);

/** GET /push/subscriptions → devices; malformed rows are dropped. */
export function readDevices(raw: unknown): PushDevice[] | null {
    if (!Array.isArray(raw)) return null;
    return raw.flatMap((d): PushDevice[] => {
        if (!d || typeof d !== "object") return [];
        const r = d as Record<string, unknown>;
        if (typeof r.id !== "number" || !Number.isInteger(r.id) || typeof r.disabled !== "boolean") return [];
        return [{
            id: r.id,
            label: typeof r.label === "string" && r.label.trim() ? r.label : null,
            createdAt: isoOrNull(r.createdAt),
            lastSuccessAt: isoOrNull(r.lastSuccessAt),
            disabled: r.disabled,
        }];
    });
}
