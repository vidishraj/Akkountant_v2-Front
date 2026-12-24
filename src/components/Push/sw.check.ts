// Checks for public/sw.js (ak-w1o4): runs the REAL worker file in a vm with a
// fake ServiceWorkerGlobalScope and fires its events. No test runner:
//   npx esbuild src/components/Push/sw.check.ts --bundle --platform=node --format=esm \
//     --outfile=/tmp/sw.check.mjs && node /tmp/sw.check.mjs
import {readFileSync} from "node:fs";
import vm from "node:vm";

let failures = 0;
const check = (label: string, actual: unknown, expected: unknown): void => {
    if (JSON.stringify(actual) === JSON.stringify(expected)) {
        console.log(`ok   ${label}`);
        return;
    }
    failures += 1;
    console.log(`FAIL ${label}: got ${JSON.stringify(actual)}, want ${JSON.stringify(expected)}`);
};

const ORIGIN = "https://app.example.test";
// Run from the repo root (the bundle lives in /tmp).
const SOURCE = readFileSync(process.env.SW_PATH || "public/sw.js", "utf8");

type Listener = (e: Record<string, unknown>) => void;
interface FakeClient {url: string; posted: unknown[]; focused: number; postMessage: (m: unknown) => void; focus: () => Promise<void>}

function boot(clients: FakeClient[] = []) {
    const listeners: Record<string, Listener[]> = {};
    const shown: {title: string; options: Record<string, unknown>}[] = [];
    const opened: string[] = [];
    const subscribed: unknown[] = [];
    let skipped = 0;
    let claimed = 0;
    const self = {
        location: {origin: ORIGIN},
        addEventListener: (t: string, fn: Listener) => {
            (listeners[t] ||= []).push(fn);
        },
        skipWaiting: () => {
            skipped += 1;
        },
        registration: {
            showNotification: (title: string, options: Record<string, unknown>) => {
                shown.push({title, options});
                return Promise.resolve();
            },
            pushManager: {subscribe: (o: unknown) => {
                subscribed.push(o);
                return Promise.resolve({endpoint: "new"});
            }},
        },
        clients: {
            claim: () => {
                claimed += 1;
                return Promise.resolve();
            },
            matchAll: () => Promise.resolve(clients),
            openWindow: (u: string) => {
                opened.push(u);
                return Promise.resolve(null);
            },
        },
    };
    // ak-kw2c: the worker also owns the app-shell cache (tested in utils/precache.check.ts).
    const caches = {keys: () => Promise.resolve([]), delete: () => Promise.resolve(true), open: () => Promise.reject(new Error("unused"))};
    vm.runInNewContext(SOURCE, {self, URL, Promise, caches});
    const fire = async (type: string, extra: Record<string, unknown>) => {
        const waits: Promise<unknown>[] = [];
        for (const fn of listeners[type] || []) fn({...extra, waitUntil: (p: Promise<unknown>) => waits.push(p)});
        await Promise.all(waits);
    };
    return {listeners, shown, opened, subscribed, fire, counts: () => ({skipped, claimed})};
}
const client = (url: string): FakeClient => {
    const c: FakeClient = {url, posted: [], focused: 0, postMessage: (m) => c.posted.push(m), focus: () => {
        c.focused += 1;
        return Promise.resolve();
    }};
    return c;
};
const pushEvent = (payload: unknown) => ({data: payload === undefined ? null : {json: () => {
    if (typeof payload === "string") return JSON.parse(payload);
    return payload;
}}});

(async () => {
    const w = boot();
    // ak-kw2c: + fetch (app-shell precache, never /api) and message (the app's skip-waiting).
    check("push, click, subscription change, install, activate, fetch, message",
        Object.keys(w.listeners).sort(), ["activate", "fetch", "install", "message", "notificationclick", "push", "pushsubscriptionchange"]);
    await w.fire("install", {});
    await w.fire("activate", {});
    check("install waits (the app's Update-ready hands over), activate claims", w.counts(), {skipped: 0, claimed: 1});

    // push: title/body shown exactly as received; url sanitised into data.
    await w.fire("push", pushEvent({title: "Akkountant", body: "Invoice paid by Client Co", url: "/freelance", tag: "invoice_paid", category: "invoice_paid"}));
    check("server text shown verbatim, tag + url carried",
        w.shown[0], {title: "Akkountant", options: {body: "Invoice paid by Client Co", icon: "/Logo.png", data: {url: "/freelance"}, tag: "invoice_paid"}});
    check("nothing from the payload except title/body/tag/url reaches the notification",
        Object.keys(w.shown[0].options).sort(), ["body", "data", "icon", "tag"]);

    await w.fire("push", pushEvent({title: "Akkountant", body: "x", url: "https://evil.test/"}));
    check("off-origin url → /home", (w.shown[1].options.data as {url: string}).url, "/home");
    await w.fire("push", pushEvent({title: "Akkountant", body: "x", url: "//evil.test/freelance"}));
    check("protocol-relative url → /home", (w.shown[2].options.data as {url: string}).url, "/home");

    // A push must ALWAYS show something (silent pushes get revoked).
    await w.fire("push", pushEvent(undefined));
    await w.fire("push", {data: {json: () => {
        throw new Error("not json");
    }}});
    check("empty / unparseable push still shows a plain notification",
        [w.shown[3], w.shown[4]].map((n) => [n.title, n.options.body, (n.options.data as {url: string}).url, "tag" in n.options]),
        [["Akkountant", "", "/home", false], ["Akkountant", "", "/home", false]]);

    // notificationclick: focus + route an open app window in place.
    const open = client(`${ORIGIN}/investments`);
    const other = client("https://other.test/");
    const w2 = boot([other, open]);
    let closed = 0;
    await w2.fire("notificationclick", {notification: {data: {url: "/wealth-digest"}, close: () => {
        closed += 1;
    }}});
    check("click: closes, focuses the open app, posts akk-navigate",
        [closed, open.focused, open.posted, other.posted.length, w2.opened], [1, 1, [{type: "akk-navigate", url: "/wealth-digest"}], 0, []]);

    const w3 = boot([]);
    await w3.fire("notificationclick", {notification: {data: {url: "/transactions"}, close: () => undefined}});
    check("click with no app window → opens the deep link", w3.opened, ["/transactions"]);
    const w4 = boot([]);
    await w4.fire("notificationclick", {notification: {data: {url: "https://evil.test"}, close: () => undefined}});
    check("click never opens an off-origin url", w4.opened, ["/home"]);

    // pushsubscriptionchange: re-subscribe with the old key, ask the app to re-register.
    const app = client(`${ORIGIN}/home`);
    const w5 = boot([app]);
    await w5.fire("pushsubscriptionchange", {oldSubscription: {options: {applicationServerKey: "KEY"}}, newSubscription: null});
    check("re-subscribes with the same key and tells the app",
        [w5.subscribed, app.posted], [[{userVisibleOnly: true, applicationServerKey: "KEY"}], [{type: "akk-push-resync"}]]);
    const app2 = client(`${ORIGIN}/home`);
    const w6 = boot([app2]);
    await w6.fire("pushsubscriptionchange", {oldSubscription: null, newSubscription: {endpoint: "n"}});
    check("browser-supplied new subscription: no extra subscribe, app told", [w6.subscribed.length, app2.posted], [0, [{type: "akk-push-resync"}]]);

    if (failures > 0) {
        console.log(`\n${failures} sw check(s) FAILED`);
        process.exit(1);
    }
    console.log("\nAll sw checks passed");
})();
