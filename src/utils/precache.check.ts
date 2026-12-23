// Checks for ak-kw2c (offline cold launch, option A: app-shell precache, no data).
// Runs public/sw.js itself in a node:vm sandbox with fake fetch / caches.
// No test runner:
//   npx esbuild src/utils/precache.check.ts --bundle --platform=node --format=esm \
//     --outfile=node_modules/.cache/precache.check.mjs && node node_modules/.cache/precache.check.mjs
import {readFileSync} from "node:fs";
import vm from "node:vm";
import {buildPrecache, injectPrecache, isShellFile, PRECACHE_MARK} from "./precache.ts";
import {updateAction} from "./swUpdate.ts";

let failures = 0;
const check = (label: string, actual: unknown, expected: unknown): void => {
    if (JSON.stringify(actual) === JSON.stringify(expected)) {
        console.log(`ok   ${label}`);
        return;
    }
    failures += 1;
    console.log(`FAIL ${label}: got ${JSON.stringify(actual)}, want ${JSON.stringify(expected)}`);
};

// ── what is precached ───────────────────────────────────────────────────
check("shell files in", [
    "index.html", "assets/index-D_sDAR5n.js", "assets/Freelance-K956m3l2.js", "assets/index-ccc12345.css",
    "assets/Phosphor-DtdjzkpE.woff2", "manifest.webmanifest", "icons/icon-192.png", "Logo.png",
].map(isShellFile), [true, true, true, true, true, true, true, true]);
check("never data, big extras or host files", [
    "assets/pdf.worker-BA9kU3Pw.mjs", "assets/Phosphor-BXRFlF4V.svg", "assets/Phosphor-CDxgqcPu.ttf",
    "assets/Phosphor-BdqudwT5.woff", "hero.jpg", "img.png", "sw.js", "_redirects", "api/fetchSummary",
].map(isShellFile), [false, false, false, false, false, false, false, false, false]);

const files = [
    {path: "sw.js", hash: "s1"},
    {path: "index.html", hash: "h-index-1"},
    {path: "assets/index-AAAAAAAA.js", hash: "x"},
    {path: "assets/Home-BBBBBBBB.js", hash: "y"},
    {path: "assets/index-CCCCCCCC.css", hash: "z"},
    {path: "manifest.webmanifest", hash: "m1"},
    {path: "assets/pdf.worker-DDDDDDDD.mjs", hash: "p"},
];
const m1 = buildPrecache(files);
check("entries sorted; hashed files carry no revision, the rest a content hash", m1.entries, [
    {url: "/assets/Home-BBBBBBBB.js", revision: null},
    {url: "/assets/index-AAAAAAAA.js", revision: null},
    {url: "/assets/index-CCCCCCCC.css", revision: null},
    {url: "/index.html", revision: "h-index-1"},
    {url: "/manifest.webmanifest", revision: "m1"},
]);
check("version stable for the same build", buildPrecache([...files].reverse()).version, m1.version);
check("version changes when index.html changes",
    buildPrecache(files.map((f) => (f.path === "index.html" ? {...f, hash: "h-index-2"} : f))).version !== m1.version, true);

// ── injection into the real public/sw.js ───────────────────────────────────
const swSource = readFileSync("public/sw.js", "utf8");
check("public/sw.js carries the marker once", swSource.split(PRECACHE_MARK).length - 1, 1);
const injected = injectPrecache(swSource, m1);
check("injected sw.js parses and carries the list", injected.includes(JSON.stringify(m1)) && !injected.includes('"version": "dev"'), true);
let threw = false;
try {
    injectPrecache("self.x = 1;", m1);
} catch {
    threw = true;
}
check("a sw.js without the marker fails the build", threw, true);

// ── the worker itself ──────────────────────────────────────────────────────
const ORIGIN = "https://app.example.invalid";
type Listener = (e: unknown) => void;

function loadWorker(source: string, net: (url: string) => Promise<Response>, opts: {instantTimer?: boolean; online?: boolean} = {}) {
    const listeners: Record<string, Listener[]> = {};
    const stores = new Map<string, Map<string, Response>>();
    const key = (r: string | {url: string}) => new URL(typeof r === "string" ? r : r.url, ORIGIN).href;
    const open = async (name: string) => {
        if (!stores.has(name)) stores.set(name, new Map());
        const s = stores.get(name)!;
        return {
            match: async (r: string | Request) => s.get(key(r))?.clone(),
            put: async (r: string | Request, res: Response) => void s.set(key(r), res),
        };
    };
    const caches = {
        open,
        keys: async () => [...stores.keys()],
        delete: async (n: string) => stores.delete(n),
        match: async (r: string | Request) => {
            for (const s of stores.values()) {
                const hit = s.get(key(r));
                if (hit) return hit.clone();
            }
            return undefined;
        },
    };
    let skipped = 0;
    let claimed = 0;
    const self = {
        location: {origin: ORIGIN},
        navigator: {onLine: opts.online ?? true},
        addEventListener: (type: string, fn: Listener) => (listeners[type] ??= []).push(fn),
        skipWaiting: () => void skipped++,
        clients: {claim: async () => void claimed++, matchAll: async () => []},
        registration: {},
    };
    // A worker resolves relative URLs against its own origin; node's Request needs absolute ones.
    class WorkerRequest extends Request {
        constructor(input: string | Request, init?: RequestInit) {
            super(typeof input === "string" ? new URL(input, ORIGIN).href : input, init);
        }
    }
    const ctx = vm.createContext({
        self, URL, Request: WorkerRequest, Response, Promise, console, caches,
        fetch: (r: string | Request) => net(key(r)),
        setTimeout: opts.instantTimer ? (fn: () => void) => Promise.resolve().then(fn) : setTimeout,
    });
    vm.runInContext(source, ctx);
    const fire = async (type: string, extra: Record<string, unknown> = {}) => {
        const waits: Promise<unknown>[] = [];
        let responded: Promise<Response> | null = null;
        const e = {...extra, waitUntil: (p: Promise<unknown>) => waits.push(p), respondWith: (p: Promise<Response>) => (responded = p)};
        for (const fn of listeners[type] ?? []) fn(e);
        await Promise.all(waits);
        return responded as Promise<Response> | null;
    };
    return {ctx, stores, fire, counts: () => ({skipped, claimed})};
}

const shellHtml = (entry: string) => `<!doctype html><script type="module" crossorigin src="${entry}"></script>`;
const okNet = (body: Record<string, string>) => async (url: string) => {
    const path = new URL(url).pathname;
    return path in body ? new Response(body[path], {status: 200}) : new Response("nf", {status: 404});
};
const BUILD = {"/index.html": shellHtml("/assets/index-AAAAAAAA.js"), "/assets/index-AAAAAAAA.js": "js", "/assets/Home-BBBBBBBB.js": "js2",
    "/assets/index-CCCCCCCC.css": "css", "/manifest.webmanifest": "{}"};

{
    const w = loadWorker(injected, okNet(BUILD));
    const route = (method: string, url: string, mode: string) =>
        (w.ctx.routeFor as (a: string, b: string, c: string, d: string) => string)(method, url, mode, ORIGIN);
    check("routes", [
        route("GET", `${ORIGIN}/home`, "navigate"),
        route("GET", `${ORIGIN}/assets/index-AAAAAAAA.js`, "cors"),
        route("GET", `${ORIGIN}/api/fetchSummary`, "cors"),
        route("POST", `${ORIGIN}/api/fetchTransactions`, "cors"),
        route("GET", `${ORIGIN}/api/kite/callback`, "navigate"),
        route("GET", `https://api.example.invalid/fetchSummary`, "cors"),
        route("GET", `${ORIGIN}/index.html`, "cors"),
        route("GET", `${ORIGIN}/`, "cors"),
        route("GET", `${ORIGIN}/assets/index-AAAAAAAA.js?v=1`, "cors"),
        route("GET", `${ORIGIN}/assets/pdf.worker-DDDDDDDD.mjs`, "cors"),
        // ak-n18d n2: same-origin OAuth callbacks always reach the server.
        route("GET", `${ORIGIN}/kite/callback?request_token=x&state=y`, "navigate"),
        route("GET", `${ORIGIN}/google/callback?code=x&state=y`, "navigate"),
        route("GET", `${ORIGIN}/kite/callback/`, "navigate"),
        route("GET", `${ORIGIN}/kite/callbacks`, "navigate"),
    ], ["navigate", "precache", "network", "network", "network", "network", "network", "network", "network", "network", "network", "network", "network", "navigate"]);

    await w.fire("install");
    check("install precaches every shell file, does NOT skip waiting", {
        n: w.stores.get(`akk-shell-${m1.version}`)?.size, skipped: w.counts().skipped,
    }, {n: 5, skipped: 0});
    await w.fire("activate");
    check("activate claims the page", w.counts().claimed, 1);
    await w.fire("message", {data: {type: "akk-skip-waiting"}});
    await w.fire("message", {data: "akk-skip-waiting"});
    check("skip waiting only on the app's message", w.counts().skipped, 1);

    // Navigations: online → network; offline / 5xx → the cached shell.
    const nav = async (net: (url: string) => Promise<Response>, online = true) => {
        const w2 = loadWorker(injected, net, {instantTimer: true, online});
        w2.stores.set(`akk-shell-${m1.version}`, w.stores.get(`akk-shell-${m1.version}`)!);
        // node's Request rejects mode "navigate"; the worker only reads method / url / mode.
        const p = await w2.fire("fetch", {request: {method: "GET", url: `${ORIGIN}/transactions`, mode: "navigate"}});
        try {
            const res = await p!;
            return `${res.status}:${(await res.text()).slice(0, 15)}`;
        } catch {
            return "error";
        }
    };
    check("navigate online → the network's page", await nav(async () => new Response("<html>fresh", {status: 200})), "200:<html>fresh");
    check("navigate offline → cached shell", await nav(async () => { throw new TypeError("Failed to fetch"); }), `200:${BUILD["/index.html"].slice(0, 15)}`);
    check("navigate server down (502) → cached shell", await nav(async () => new Response("bad gateway", {status: 502})), `200:${BUILD["/index.html"].slice(0, 15)}`);
    // Review m1: the timeout fallback is for a device that reports offline only.
    const slow = () => new Promise<Response>((r) => setTimeout(() => r(new Response("<html>slow", {status: 200})), 30));
    check("navigate slow but online → waits for the server (never an old shell)", await nav(slow, true), "200:<html>slow");
    check("navigate hanging while the device reports offline → cached shell after the timeout",
        await nav(() => new Promise<Response>(() => undefined), false), `200:${BUILD["/index.html"].slice(0, 15)}`);
    check("navigate slow, online, then fails → cached shell",
        await nav(() => new Promise<Response>((_, j) => setTimeout(() => j(new TypeError("x")), 30)), true), `200:${BUILD["/index.html"].slice(0, 15)}`);

    // Data is never stored, whatever was fetched.
    const all = [...w.stores.values()].flatMap((s) => [...s.keys()]);
    check("nothing under /api or another origin in any cache", all.filter((k) => k.includes("/api") || !k.startsWith(ORIGIN)), []);
}

{
    // Mid-deploy: index.html already names a NEWER entry chunk → don't store that shell.
    const w = loadWorker(injected, okNet({...BUILD, "/index.html": shellHtml("/assets/index-NEWNEWNE.js")}));
    await w.fire("install");
    const s = w.stores.get(`akk-shell-${m1.version}`)!;
    check("mixed-deploy index.html is not cached (no broken offline shell)", [s.has(`${ORIGIN}/index.html`), s.size], [false, 4]);
}

{
    // A failing file never fails the install (push must keep working).
    const w = loadWorker(injected, async (url) => (url.endsWith(".css") ? Promise.reject(new TypeError("x")) : okNet(BUILD)(url)));
    let installThrew = false;
    try {
        await w.fire("install");
    } catch {
        installThrew = true;
    }
    check("install survives a failed file", [installThrew, w.stores.get(`akk-shell-${m1.version}`)?.size], [false, 4]);
}

{
    // Next deploy: hashed files are reused from the old cache, the old cache is dropped on activate.
    const fetched: string[] = [];
    const w = loadWorker(injected, async (url) => (fetched.push(new URL(url).pathname), okNet(BUILD)(url)));
    await w.fire("install");
    const m2 = buildPrecache([...files, {path: "assets/Files-EEEEEEEE.js", hash: "f"}]);
    const next = loadWorker(injectPrecache(swSource, m2), async (url) => (fetched.push(new URL(url).pathname), okNet({...BUILD, "/assets/Files-EEEEEEEE.js": "f"})(url)));
    for (const [k, v] of w.stores) next.stores.set(k, v);
    fetched.length = 0;
    await next.fire("install");
    check("update downloads only new / unhashed files", fetched.sort(), ["/assets/Files-EEEEEEEE.js", "/index.html", "/manifest.webmanifest"]);
    await next.fire("activate");
    check("activate keeps only the current shell cache", [...next.stores.keys()], [`akk-shell-${m2.version}`]);
}

{
    // Review n1: a server that answers 404 / 500 for everything stores nothing.
    for (const status of [404, 500]) {
        const w = loadWorker(injected, async () => new Response("err", {status}));
        await w.fire("install");
        check(`install with every file ${status} stores nothing`, w.stores.get(`akk-shell-${m1.version}`)?.size ?? 0, 0);
    }
}

{
    // Review m2: an SPA fallback (200 text/html) for a chunk is never stored ...
    const html = () => new Response("<!doctype html><title>app</title>", {status: 200, headers: {"Content-Type": "text/html"}});
    const w = loadWorker(injected, async (url) => (url.endsWith("/assets/Home-BBBBBBBB.js") ? html() : okNet(BUILD)(url)));
    await w.fire("install");
    const s = w.stores.get(`akk-shell-${m1.version}`)!;
    check("SPA-fallback HTML for a chunk is not cached; the shell still is", [s.has(`${ORIGIN}/assets/Home-BBBBBBBB.js`), s.has(`${ORIGIN}/index.html`), s.size], [false, true, 4]);
    // ... and index.html is stored only once every file it boots is in the cache.
    const w2 = loadWorker(injected, async (url) => (url.endsWith("/assets/index-AAAAAAAA.js") ? html() : okNet(BUILD)(url)));
    await w2.fire("install");
    const s2 = w2.stores.get(`akk-shell-${m1.version}`)!;
    check("entry chunk not cached → index.html not cached", [s2.has(`${ORIGIN}/assets/index-AAAAAAAA.js`), s2.has(`${ORIGIN}/index.html`)], [false, false]);
    const w3 = loadWorker(injected, async (url) => (url.endsWith("/assets/index-CCCCCCCC.css") ? new Response("nf", {status: 404}) : okNet({...BUILD,
        "/index.html": `<!doctype html><link rel="stylesheet" crossorigin href="/assets/index-CCCCCCCC.css"><link href="https://fonts.example.invalid/css" rel="stylesheet"><script type="module" src="/assets/index-AAAAAAAA.js"></script>`})(url)));
    await w3.fire("install");
    check("a boot stylesheet missing → index.html not cached (other-origin CSS not required)",
        w3.stores.get(`akk-shell-${m1.version}`)!.has(`${ORIGIN}/index.html`), false);
}

{
    // The dev default: nothing precached, nothing intercepted.
    const w = loadWorker(swSource, okNet(BUILD));
    const r = (w.ctx.routeFor as (a: string, b: string, c: string, d: string) => string)("GET", `${ORIGIN}/home`, "navigate", ORIGIN);
    await w.fire("install");
    check("dev sw.js: no interception, no cache", [r, w.stores.size], ["network", 0]);
}

check("update button: skip waiting only with a waiting worker on a controlled page", [
    updateAction(true, true), updateAction(true, false), updateAction(false, true), updateAction(false, false),
], ["skip-waiting", "reload", "reload", "reload"]);

// ── wiring ─────────────────────────────────────────────────────────────────
const vite = readFileSync("vite.config.ts", "utf8");
check("vite build injects the precache", /precacheServiceWorker\(\)/.test(vite) && /injectPrecache\(/.test(vite), true);
const bridge = readFileSync("src/components/AppResume/AppResume.tsx", "utf8");
check("app registers the worker and checks it on resume", /registerAppWorker\(\)/.test(bridge) && /checkWorkerUpdate\(\)/.test(bridge), true);
check("push still handled in the same worker", ["push", "notificationclick", "pushsubscriptionchange"].every((t) => swSource.includes(`addEventListener("${t}"`)), true);

if (failures > 0) {
    console.log(`\n${failures} check(s) failed`);
    process.exit(1);
}
console.log("\nall precache checks passed");
