import {readFileSync} from "node:fs";
// Checks for the ak-n18d sign-in helpers: resumePoller, oauthReturn,
// oauthWindow (freshness/expiry), googleStatus and tabParams. No test runner:
//   npx esbuild src/utils/oauthFlow.check.ts --bundle --platform=node --format=esm \
//     --outfile=node_modules/.cache/oauthFlow.check.mjs && node node_modules/.cache/oauthFlow.check.mjs
import {createResumePoller} from "./resumePoller.ts";
import {alreadyUsedOutcome, oauthErrorMessage, parseOAuthReturn} from "./oauthReturn.ts";
import {clearLegacyOAuthKeys, LEGACY_OAUTH_KEYS} from "./legacyStorage.ts";
import {isFresh, parseExpiry} from "./oauthWindow.ts";
import {readGoogleStatus} from "./googleStatus.ts";
import {freelanceTabParams, readEnumParam, readFreelanceTabs, withParams} from "./tabParams.ts";

let failures = 0;
const check = (label: string, actual: unknown, expected: unknown): void => {
    if (JSON.stringify(actual) === JSON.stringify(expected)) {
        console.log(`ok   ${label}`);
        return;
    }
    failures += 1;
    console.log(`FAIL ${label}: got ${JSON.stringify(actual)}, want ${JSON.stringify(expected)}`);
};

// ── resumePoller, with a manual clock and timers ──
function harness(results: Array<boolean | "throw">, opts: {hidden?: () => boolean} = {}) {
    let t = 0;
    let nextId = 1;
    const timers = new Map<number, {at: number; fn: () => void}>();
    const done: boolean[] = [];
    let calls = 0;
    const poller = createResumePoller({
        check: () => {
            const r = results[Math.min(calls, results.length - 1)];
            calls += 1;
            return r === "throw" ? Promise.reject(new Error("net")) : Promise.resolve(r);
        },
        onDone: (c) => done.push(c),
        intervalMs: 3000,
        windowMs: 120000,
        now: () => t,
        isHidden: opts.hidden,
        setTimer: (fn, ms) => {
            const id = nextId++;
            timers.set(id, {at: t + ms, fn});
            return id;
        },
        clearTimer: (id) => timers.delete(id as number),
    });
    const flushMicro = () => new Promise<void>((r) => setTimeout(r, 0));
    return {
        poller,
        done,
        get calls() {
            return calls;
        },
        get pending() {
            return timers.size;
        },
        /** Advance the clock by ms, firing due timers in order. */
        async advance(ms: number) {
            const end = t + ms;
            for (;;) {
                const due = [...timers.entries()].filter(([, v]) => v.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
                if (!due) break;
                timers.delete(due[0]);
                t = due[1].at;
                due[1].fn();
                await flushMicro();
            }
            t = end;
        },
        flushMicro,
    };
}

await (async () => {
    // Connects on the third check.
    const h = harness([false, false, true]);
    h.poller.start();
    check("no check before the first interval", h.calls, 0);
    await h.advance(3000);
    check("first check after 3s", h.calls, 1);
    await h.advance(6000);
    check("connected on the third check", h.done, [true]);
    check("stopped after success", h.poller.running, false);
    check("no timer left", h.pending, 0);
})();

await (async () => {
    // Never connects: times out after the 2-minute window.
    const h = harness([false]);
    h.poller.start();
    await h.advance(130000);
    check("times out as not connected", h.done, [false]);
    check("about 40 checks in 2 min", h.calls >= 39 && h.calls <= 41, true);
})();

await (async () => {
    // Hidden: no checks while the sign-in sheet is on top; nudge checks at once.
    let hidden = true;
    const h = harness([true], {hidden: () => hidden});
    h.poller.start();
    await h.advance(30000);
    check("no checks while hidden", h.calls, 0);
    hidden = false;
    h.poller.nudge();
    await h.flushMicro();
    check("nudge checks immediately", h.calls, 1);
    check("nudge result finishes", h.done, [true]);
})();

await (async () => {
    // A nudge extends the window: return at 110s, still polling at 200s.
    let hidden = true;
    const h = harness([false], {hidden: () => hidden});
    h.poller.start();
    await h.advance(110000);
    hidden = false;
    h.poller.nudge();
    await h.flushMicro();
    await h.advance(90000);
    check("window extended by the return", h.poller.running, true);
    await h.advance(40000);
    check("ends 2 min after the return", h.done, [false]);
})();

await (async () => {
    // Errors count as "not yet".
    const h = harness(["throw", true]);
    h.poller.start();
    await h.advance(6000);
    check("error then success", h.done, [true]);
})();

await (async () => {
    // stop() cancels without onDone; nudge before start is ignored.
    const h = harness([false]);
    h.poller.nudge();
    check("nudge before start does nothing", h.calls, 0);
    h.poller.start();
    h.poller.stop();
    await h.advance(10000);
    check("stopped: no checks", h.calls, 0);
    check("stopped: no onDone", h.done, []);
})();

// ── oauthReturn ──
check("kite connected", parseOAuthReturn("?kite=connected"), {
    provider: "kite", purpose: null, ok: true, reason: null, message: "Kite connected.", search: "",
});
check("kite error keeps other params", parseOAuthReturn("?x=1&kite=error&reason=denied"), {
    provider: "kite", purpose: null, ok: false, reason: "denied", message: "Kite sign-in was cancelled.", search: "?x=1",
});
check("google gdrive connected", parseOAuthReturn("?google=connected&purpose=gdrive")?.message, "Google Drive connected.");
check("google gmail expired", parseOAuthReturn("?google=error&reason=expired&purpose=gmail")?.message,
    "The Gmail sign-in link expired. Try connecting again.");
check("google params stripped", parseOAuthReturn("?google=error&reason=bad_state&purpose=gmail")?.search, "");
check("unknown reason is generic", parseOAuthReturn("?kite=error&reason=<script>")?.message, "Couldn't connect Kite. Try again.");
check("unknown reason not echoed", parseOAuthReturn("?kite=error&reason=zzz")?.reason, null);
check("unknown purpose falls back to Google", parseOAuthReturn("?google=connected&purpose=evil")?.message, "Google connected.");
check("unknown outcome ignored", parseOAuthReturn("?kite=maybe"), null);
check("no params", parseOAuthReturn("?tab=invoices"), null);
check("legacy request_token untouched", parseOAuthReturn("?request_token=abc&status=success"), null);
check("rate limited message", oauthErrorMessage("Kite", "rate_limited"), "Too many attempts. Wait a minute and try again.");
check("not configured message", oauthErrorMessage("Gmail", "not_configured"), "Gmail connection isn't set up on the server.");
check("exchange failed message", oauthErrorMessage("Kite", "exchange_failed"), "Kite didn't accept the sign-in. Try connecting again.");

// ── oauthWindow freshness ──
const now = Date.parse("2026-12-23T10:00:00Z");
check("parseExpiry ISO", parseExpiry("2026-12-23T10:10:00Z"), now + 600000);
check("parseExpiry junk", parseExpiry("soon"), null);
check("parseExpiry missing", parseExpiry(undefined), null);
check("fresh with 9 min left", isFresh({url: "u", expiresAt: now + 540000}, now), true);
check("stale inside the 1-min margin", isFresh({url: "u", expiresAt: now + 30000}, now), false);
check("unknown expiry is not fresh", isFresh({url: "u", expiresAt: null}, now), false);
check("empty url is not fresh", isFresh({url: "", expiresAt: now + 540000}, now), false);
check("null is not fresh", isFresh(null, now), false);

// ── googleStatus ──
check("google connected", readGoogleStatus("gmail", {purpose: "gmail", connected: true, reason: null}),
    {purpose: "gmail", connected: true, reason: null});
check("google weekly reconnect", readGoogleStatus("gdrive", {connected: false, reason: "reconnect_required"}),
    {purpose: "gdrive", connected: false, reason: "reconnect_required"});
check("google not connected", readGoogleStatus("gmail", {connected: false, reason: "not_connected"}).reason, "not_connected");
check("google junk body", readGoogleStatus("gmail", "oops"), {purpose: "gmail", connected: false, reason: "not_connected"});
check("google truthy non-boolean is not connected", readGoogleStatus("gmail", {connected: "yes"}).connected, false);

// ── tabParams ──
const P = (s: string) => new URLSearchParams(s);
check("enum param valid", readEnumParam(P("view=statements"), "view", ["ledger", "statements"] as const, "ledger"), "statements");
check("enum param unknown falls back", readEnumParam(P("view=hack"), "view", ["ledger", "statements"] as const, "ledger"), "ledger");
check("withParams sets/deletes, keeps others", withParams(P("a=1&view=x"), {view: null, b: "2"}).toString(), "a=1&b=2");
check("freelance default", readFreelanceTabs(P("")), {top: "dashboard", sub: "create"});
check("freelance sub implies invoices", readFreelanceTabs(P("sub=manage")), {top: "invoices", sub: "manage"});
check("freelance explicit tab wins", readFreelanceTabs(P("tab=customers&sub=manage")), {top: "customers", sub: "manage"});
check("freelance junk tab", readFreelanceTabs(P("tab=zzz")), {top: "dashboard", sub: "create"});
check("freelance junk sub ignored", readFreelanceTabs(P("sub=zzz")), {top: "dashboard", sub: "create"});
check("to customers drops sub", freelanceTabParams(P("tab=invoices&sub=manage"), "customers").toString(), "tab=customers");
check("to invoices keeps current sub", freelanceTabParams(P("tab=invoices&sub=signer"), "invoices").toString(), "tab=invoices&sub=signer");
check("to invoices sub", freelanceTabParams(P("tab=dashboard"), "invoices", "manage").toString(), "tab=invoices&sub=manage");

// ── already_used (BE ak-n18d r2) ──
const au = parseOAuthReturn("?kite=error&reason=already_used");
check("already_used is a known reason", au?.reason, "already_used");
check("already_used params stripped", au?.search, "");
check("already_used + connected = success", au && alreadyUsedOutcome(au, true), {ok: true, message: "Kite connected."});
check("already_used + not connected = error", au && alreadyUsedOutcome(au, false),
    {ok: false, message: "That Kite sign-in link was already used. Try connecting again."});
check("already_used + check failed = can't confirm", au && alreadyUsedOutcome(au, null)?.ok, false);
const gu = parseOAuthReturn("?google=error&reason=already_used&purpose=gmail");
check("google already_used keeps purpose", gu?.purpose, "gmail");
check("google already_used + connected", gu && alreadyUsedOutcome(gu, true)?.message, "Gmail connected.");
check("google already_used without purpose", parseOAuthReturn("?google=error&reason=already_used")?.purpose, null);

// ── legacy localStorage cleanup (review m1) ──
const store = new Map<string, string>([["client_secret", "s"], ["client_id", "i"], ["oauth_uri", "o"], ["redirect_uri", "r"], ["akk.amountsHidden", "1"]]);
check("removes the 4 legacy keys", clearLegacyOAuthKeys({removeItem: (k) => void store.delete(k)}), 4);
check("legacy keys gone, others kept", [...store.keys()], ["akk.amountsHidden"]);
check("key list", [...LEGACY_OAUTH_KEYS], ["client_secret", "client_id", "oauth_uri", "redirect_uri"]);
check("blocked storage doesn't throw", clearLegacyOAuthKeys({removeItem: () => { throw new Error("blocked"); }}), 0);
check("no storage", clearLegacyOAuthKeys(null), 0);

// ak-n18d n1: the status checks n18d relies on stay uncached after the merge
// with ak-84mp's opt-in `fresh` (KiteContext / App / investmentService).
const rd = (p: string) => readFileSync(p, "utf8");
const kite = rd("src/contexts/KiteContext.tsx");
const app = rd("src/App.tsx");
const inv = rd("src/services/investmentService.ts");
check("getKiteStatus: fresh opt-in skips the cache", /getKiteStatus\(fresh = false\)/.test(inv) && /fresh \? \{cache: false\}/.test(inv), true);
check("checkConnected defaults to fresh", /const checkConnected = useCallback\(async \(fresh = true\): Promise<boolean> => \{\s*const status = await getKiteStatus\(fresh\);/.test(kite), true);
check("refreshStatus passes its fresh to checkConnected", /await checkConnected\(fresh === true\);/.test(kite), true);
check("post-callback Kite refresh is fresh", /CLEAR_RECONNECT'\}\);\s*void refreshKiteStatus\(true\);/.test(app), true);
check("already_used check uses the fresh default", /\? checkKiteConnected\(\)/.test(app), true);

if (failures > 0) {
    console.log(`\n${failures} failure(s)`);
    process.exit(1);
}
console.log("\nall oauthFlow checks passed");
