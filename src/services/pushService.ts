import axios from './AxiosConfig.tsx';
import {queueRequest} from './AxiosQueueManager.tsx';
import {deviceLabel, readDevices, sameServerKey, vapidKeyBytes, type PushDevice} from '../utils/push.ts';

/**
 * ak-w1o4 (push S-E): Web Push for this browser, against backend2's ak-nzm7
 * contract (agent/ak-nzm7-r2):
 *   GET /push/config, GET|POST /push/subscriptions,
 *   PATCH|DELETE /push/subscriptions/<id>, POST /push/test.
 * The worker is public/sw.js (scope "/", push only). This device's server id
 * is kept in localStorage (a number, nothing personal) so the app can tell
 * "on here" from "on somewhere else" and re-register after a key rotation.
 */

const DEVICE_KEY = 'akk.push.deviceId';
const SW_URL = '/sw.js';

export interface PushConfig {
    supported: boolean;
    vapidPublicKey: string | null;
}

export type PushResult = {ok: true} | {ok: false; message: string};

const fail = (message: string): PushResult => ({ok: false, message});
const errorText = (err: unknown, fallback: string): string => {
    const m = (err as {response?: {data?: {error?: unknown}}})?.response?.data?.error;
    return typeof m === 'string' && m.trim() && m.length <= 160 ? m.trim() : fallback;
};

export function pushApisAvailable(): boolean {
    return typeof window !== 'undefined' && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
}

export function isStandaloneDisplay(): boolean {
    if (typeof window === 'undefined') return false;
    const iosStandalone = (navigator as Navigator & {standalone?: boolean}).standalone === true;
    return iosStandalone || !!window.matchMedia?.('(display-mode: standalone)').matches;
}

export function storedDeviceId(): number | null {
    try {
        const v = Number(localStorage.getItem(DEVICE_KEY));
        return Number.isInteger(v) && v > 0 ? v : null;
    } catch {
        return null;
    }
}

function storeDeviceId(id: number | null): void {
    try {
        if (id === null) localStorage.removeItem(DEVICE_KEY);
        else localStorage.setItem(DEVICE_KEY, String(id));
    } catch {
        // private mode: the device stays registered server-side; fine.
    }
}

export async function fetchPushConfig(): Promise<PushConfig> {
    return queueRequest(() =>
        axios.get('/push/config', {cache: false}).then((res) => ({
            supported: res.data?.supported === true,
            vapidPublicKey: typeof res.data?.vapidPublicKey === 'string' ? res.data.vapidPublicKey : null,
        }))
    );
}

export async function fetchPushDevices(): Promise<PushDevice[]> {
    return queueRequest(() =>
        axios.get('/push/subscriptions', {cache: false}).then((res) => {
            const list = readDevices(res.data);
            if (!list) throw new Error('bad /push/subscriptions body');
            return list;
        })
    );
}

async function postSubscription(sub: PushSubscription): Promise<number> {
    const body = {...sub.toJSON(), label: deviceLabel({userAgent: navigator.userAgent, maxTouchPoints: navigator.maxTouchPoints || 0})};
    const res = await queueRequest(() => axios.post('/push/subscriptions', body));
    const id = res.data?.id;
    if (typeof id !== 'number' || !Number.isInteger(id)) throw new Error('bad /push/subscriptions reply');
    return id;
}

export async function removePushDevice(id: number): Promise<PushResult> {
    try {
        await queueRequest(() => axios.delete(`/push/subscriptions/${id}`));
    } catch (err) {
        if ((err as {response?: {status?: number}})?.response?.status !== 404) {
            return fail(errorText(err, "Couldn't remove that device. Try again."));
        }
    }
    if (storedDeviceId() === id) {
        storeDeviceId(null);
        await currentSubscription().then((s) => s?.unsubscribe()).catch(() => undefined);
    }
    return {ok: true};
}

export async function sendTestPush(): Promise<PushResult> {
    try {
        const res = await queueRequest(() => axios.post('/push/test'));
        return res.data?.queued === false ? fail('A test was already sent this minute. Try again shortly.') : {ok: true};
    } catch (err) {
        return fail(errorText(err, "Couldn't send a test notification."));
    }
}

/** The existing subscription if it was made with this key, else a new one
 * (review m2: after a VAPID key rotation the old subscription is dead). */
async function subscriptionFor(reg: ServiceWorkerRegistration, key: Uint8Array): Promise<PushSubscription> {
    const existing = await reg.pushManager.getSubscription();
    if (existing && sameServerKey(existing.options?.applicationServerKey, key)) return existing;
    if (existing) await existing.unsubscribe().catch(() => undefined);
    return reg.pushManager.subscribe({userVisibleOnly: true, applicationServerKey: key as BufferSource});
}

async function registration(): Promise<ServiceWorkerRegistration | undefined> {
    return navigator.serviceWorker.getRegistration('/');
}

export async function currentSubscription(): Promise<PushSubscription | null> {
    if (!pushApisAvailable()) return null;
    const reg = await registration();
    return reg ? reg.pushManager.getSubscription() : null;
}

/** This device is on: a live subscription and a stored server id. */
export async function isSubscribedHere(): Promise<boolean> {
    if (storedDeviceId() === null) return false;
    return (await currentSubscription().catch(() => null)) !== null;
}

/**
 * Turn push on for this device. Call it DIRECTLY from the tap handler:
 * the permission prompt must start inside the user gesture (iOS, Safari),
 * so it is the first thing this does, before any await.
 */
export async function enablePushHere(vapidPublicKey: string | null): Promise<PushResult> {
    if (!pushApisAvailable()) return fail("This browser can't receive notifications.");
    const permissionAsk = Notification.requestPermission();
    const key = vapidKeyBytes(vapidPublicKey);
    const permission = await permissionAsk;
    if (permission !== 'granted') {
        return fail(permission === 'denied'
            ? 'Notifications are blocked for this site. Allow them in the browser or phone settings, then try again.'
            : 'Notifications were not allowed.');
    }
    if (!key) return fail("Notifications aren't set up on the server yet.");
    let reg: ServiceWorkerRegistration;
    try {
        await navigator.serviceWorker.register(SW_URL, {scope: '/'});
        reg = await navigator.serviceWorker.ready;
    } catch {
        // e.g. the host still serves /sw.js as the app page (ak-pg6p).
        return fail("Notifications aren't available on this server yet.");
    }
    let sub: PushSubscription;
    try {
        sub = await subscriptionFor(reg, key);
    } catch {
        return fail("This browser couldn't set up notifications. Try again.");
    }
    try {
        storeDeviceId(await postSubscription(sub));
        return {ok: true};
    } catch (err) {
        await sub.unsubscribe().catch(() => undefined);
        return fail(errorText(err, "Couldn't register this device. Try again."));
    }
}

/** Turn push off for this device (browser subscription and server row). */
export async function disablePushHere(): Promise<PushResult> {
    const id = storedDeviceId();
    if (id !== null) {
        const r = await removePushDevice(id);
        if (!r.ok) return r;
    }
    await currentSubscription().then((s) => s?.unsubscribe()).catch(() => undefined);
    storeDeviceId(null);
    return {ok: true};
}

/**
 * Review m1 (privacy: lock-screen text can carry names): on sign-out this
 * device stops receiving pushes. Unsubscribes the browser, deletes the server
 * row while still signed in (best effort, bounded so sign-out never hangs),
 * and forgets the stored id. Without a sign-in (an expired session) only the
 * local half runs; the server disables the row on the next send (410).
 */
export async function forgetPushHere(opts: {server: boolean} = {server: true}): Promise<void> {
    const id = storedDeviceId();
    storeDeviceId(null);
    const sub = await currentSubscription().catch(() => null);
    await sub?.unsubscribe().catch(() => undefined);
    if (opts.server && id !== null) {
        const del = queueRequest(() => axios.delete(`/push/subscriptions/${id}`)).catch(() => undefined);
        await Promise.race([del, new Promise((r) => setTimeout(r, 3000))]);
    }
}

/**
 * Keep this device's registration current (app start, and when the worker
 * reports pushsubscriptionchange). Only acts when push was turned on here:
 * - removed from another device's list → turn off here too;
 * - subscription gone → drop the server row;
 * - otherwise re-POST (idempotent; a rotated endpoint gets a new row and the
 *   old one is removed).
 */
export async function resyncPushHere(): Promise<void> {
    const id = storedDeviceId();
    if (id === null || !pushApisAvailable() || Notification.permission !== 'granted') return;
    const sub = await currentSubscription().catch(() => null);
    if (!sub) {
        await removePushDevice(id);
        return;
    }
    const devices = await fetchPushDevices().catch(() => null);
    if (!devices) return;                           // offline / server error: try next time
    if (!devices.some((d) => d.id === id)) {
        storeDeviceId(null);
        await sub.unsubscribe().catch(() => undefined);
        return;
    }
    // Review m2: the server's key rotated → subscribe again with the new key.
    const config = await fetchPushConfig().catch(() => null);
    const key = config?.supported ? vapidKeyBytes(config.vapidPublicKey) : null;
    let current = sub;
    if (key && !sameServerKey(sub.options?.applicationServerKey, key)) {
        const reg = await registration();
        const fresh = reg ? await subscriptionFor(reg, key).catch(() => null) : null;
        if (!fresh) return;
        current = fresh;
    }
    const newId = await postSubscription(current).catch(() => null);
    if (newId === null || newId === id) return;
    storeDeviceId(newId);
    await queueRequest(() => axios.delete(`/push/subscriptions/${id}`)).catch(() => undefined);
}
