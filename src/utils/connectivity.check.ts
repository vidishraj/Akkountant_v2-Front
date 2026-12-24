// Checks for ak-eivx (cgxj b3 P1-2 / P1-3): offline-safe chunk recovery, one
// shared connectivity state, axios timeout. No test runner:
//   npx esbuild src/utils/connectivity.check.ts --bundle --platform=node --format=esm \
//     --outfile=node_modules/.cache/connectivity.check.mjs && node node_modules/.cache/connectivity.check.mjs
import {readFileSync} from "node:fs";
import {
    checkConnectivity, decideChunkRecovery, DEFAULT_TIMEOUT_MS, getConnectivity, isNetworkFailure, LONG_TIMEOUT_MS,
    NETWORK_TOAST_WINDOW_MS, onReconnect, probeServer, reportNetworkFailure, reportReachable, requestTimeoutFor,
    resetConnectivity, suppressNetworkToast, markPendingReload,
} from "./connectivity.ts";
import {canReloadNow, GUARD_MS, recoverFromChunkError, reloadIfReachable} from "./chunkReload.ts";

let failures = 0;
const check = (label: string, ok: boolean): void => {
    console.log(`${ok ? "ok  " : "FAIL"} ${label}`);
    if (!ok) failures += 1;
};

(async () => {
    // ---- axios timeout
    check("default timeout is 30 s", DEFAULT_TIMEOUT_MS === 30_000);
    check("plain GET gets the default", requestTimeoutFor("/fetchTransactions", undefined, DEFAULT_TIMEOUT_MS) === DEFAULT_TIMEOUT_MS);
    check("undefined url gets the default", requestTimeoutFor(undefined) === DEFAULT_TIMEOUT_MS);
    check("files/upload is long", requestTimeoutFor("files/upload", undefined, DEFAULT_TIMEOUT_MS) === LONG_TIMEOUT_MS);
    check("jobs/run-now is long", requestTimeoutFor("jobs/run-now") === LONG_TIMEOUT_MS);
    check("/readEmails is long, /readEmails/status is not",
        requestTimeoutFor("/readEmails") === LONG_TIMEOUT_MS && requestTimeoutFor("/readEmails/status") === DEFAULT_TIMEOUT_MS);
    check("processJobEmails with a query is long", requestTimeoutFor("processJobEmails?dateFrom=a&dateTo=b") === LONG_TIMEOUT_MS);
    check("FormData body is long", requestTimeoutFor("/anything", new FormData(), DEFAULT_TIMEOUT_MS) === LONG_TIMEOUT_MS);
    check("an explicit per-call timeout wins", requestTimeoutFor("files/upload", undefined, 10_000) === 10_000);
    // review m1: signing and blob downloads are long too.
    check("freelance/invoices/<id>/sign is long", requestTimeoutFor("freelance/invoices/INV-0001/sign") === LONG_TIMEOUT_MS);
    check("files/<id>/download and files/<id>/view are long",
        requestTimeoutFor("files/abc123/download") === LONG_TIMEOUT_MS && requestTimeoutFor("files/abc123/view") === LONG_TIMEOUT_MS);
    check("files/<id>/label stays default", requestTimeoutFor("files/abc123/label") === DEFAULT_TIMEOUT_MS);
    check("any blob / arraybuffer response is long",
        requestTimeoutFor("/exportSomething", undefined, DEFAULT_TIMEOUT_MS, "blob") === LONG_TIMEOUT_MS
        && requestTimeoutFor("/x", undefined, undefined, "arraybuffer") === LONG_TIMEOUT_MS);
    // ak-u8m8: only the live-Gmail email read is long; the DB-backed ones stay default.
    check("fetchEmailBody (live Gmail) is long",
        requestTimeoutFor("/fetchEmailBody", undefined, DEFAULT_TIMEOUT_MS) === LONG_TIMEOUT_MS
        && requestTimeoutFor("fetchEmailBody?gmailId=abc") === LONG_TIMEOUT_MS);
    check("DB-backed email reads stay default", [
        requestTimeoutFor("/fetchInvestmentEmails", undefined, DEFAULT_TIMEOUT_MS),
        requestTimeoutFor("freelance/emails/search"),
        requestTimeoutFor("freelance/customers/42/emails"),
        requestTimeoutFor("/fetchEmailBodyPreview"),
    ].every((t) => t === DEFAULT_TIMEOUT_MS));
    check("a json response type stays default", requestTimeoutFor("/x", undefined, DEFAULT_TIMEOUT_MS, "json") === DEFAULT_TIMEOUT_MS);

    // ---- what counts as a network failure
    check("ERR_NETWORK (no response) is a failure", isNetworkFailure({code: "ERR_NETWORK", message: "Network Error"}));
    check("timeout (ECONNABORTED) is a failure", isNetworkFailure({code: "ECONNABORTED", message: "timeout of 30000ms exceeded"}));
    check("502/503/504 with no body are failures", [502, 503, 504].every((status) => isNetworkFailure({response: {status}})));
    check("a proxy's HTML 502/503 page is a failure",
        isNetworkFailure({response: {status: 502, data: "<html>Bad Gateway</html>", headers: {"content-type": "text/html"}}})
        && isNetworkFailure({response: {status: 503, data: "", headers: {}}}));
    // review MAJOR: the BE's own 503s (settings save, push unavailable,
    // holding delete confirm_unavailable) must keep their message.
    check("a 503 with a JSON body is NOT a failure (the server answered)",
        !isNetworkFailure({response: {status: 503, data: {detail: "Notifications are unavailable right now"}}}));
    check("a 503 with a JSON content-type is NOT a failure",
        !isNetworkFailure({response: {status: 503, data: "{}", headers: {"content-type": "application/json; charset=utf-8"}}}));
    check("AxiosHeaders-style get() content-type is read",
        !isNetworkFailure({response: {status: 504, data: "", headers: {get: (k: string) => (k === "content-type" ? "application/problem+json" : undefined)}}}));
    check("a 503 JSON Blob (responseType blob) is NOT a failure",
        !isNetworkFailure({response: {status: 503, data: new Blob(["{}"], {type: "application/json"})}}));
    check("a 502 non-JSON Blob is a failure",
        isNetworkFailure({response: {status: 502, data: new Blob(["<html>"], {type: "text/html"})}}));
    check("500/401/404 are not (the server answered)", [500, 401, 404].every((status) => !isNetworkFailure({response: {status}})));
    check("a cancelled request is not", !isNetworkFailure({code: "ERR_CANCELED", message: "canceled"}) && !isNetworkFailure({__CANCEL__: true}));
    check("null / string are not", !isNetworkFailure(null) && !isNetworkFailure("x"));

    // ---- chunk decision: never reload while offline / unreachable
    let probed = 0;
    const probeOk = async () => { probed++; return true; };
    const probeFail = async () => { probed++; return false; };
    check("offline → wait, without probing", (await decideChunkRecovery(false, probeOk)) === "wait" && probed === 0);
    check("online but probe fails → wait", (await decideChunkRecovery(true, probeFail)) === "wait");
    check("online and probe ok → reload", (await decideChunkRecovery(true, probeOk)) === "reload");

    resetConnectivity();
    let reloads = 0;
    const reload = () => { reloads++; return true; };
    check("offline chunk failure → pending, no reload", (await recoverFromChunkError(reload, false, probeOk)) === "pending" && reloads === 0);
    check("...state is offline + pendingReload", getConnectivity().status === "offline" && getConnectivity().pendingReload);
    resetConnectivity();
    check("unreachable chunk failure → pending, no reload", (await recoverFromChunkError(reload, true, probeFail)) === "pending" && reloads === 0);
    check("...state is unreachable", getConnectivity().status === "unreachable");
    resetConnectivity();
    check("reachable chunk failure (a deploy) → reload", (await recoverFromChunkError(reload, true, probeOk)) === "reloaded" && reloads === 1);
    check("guard refuses → blocked", (await recoverFromChunkError(() => false, true, probeOk)) === "blocked");

    // review m2: the preload handler swallows the error only when the guard
    // would let the reload happen.
    const mem = () => { const m = new Map<string, string>(); return {getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v)}; };
    const st = mem();
    check("guard: no previous reload → can reload", canReloadNow(st, 1_000_000));
    st.setItem("akk.chunkReloadAt", String(1_000_000));
    check("guard: reloaded within GUARD_MS → cannot", !canReloadNow(st, 1_000_000 + GUARD_MS - 1));
    check("guard: after GUARD_MS → can", canReloadNow(st, 1_000_000 + GUARD_MS + 1));
    check("guard: no storage → cannot", !canReloadNow(null));
    check("guard check is read-only", st.getItem("akk.chunkReloadAt") === String(1_000_000));

    // ---- reconnect: reload once the server answers
    resetConnectivity();
    reloads = 0;
    reportNetworkFailure(1, false);
    markPendingReload();
    check("still offline → no reload", !(await checkConnectivity(reload, probeOk, false)) && reloads === 0 && getConnectivity().status === "offline");
    check("online but server down → unreachable, no reload",
        !(await checkConnectivity(reload, probeFail, true)) && reloads === 0 && getConnectivity().status === "unreachable");
    check("server back → online + exactly one reload",
        (await checkConnectivity(reload, probeOk, true)) && reloads === 1 && getConnectivity().status === "online" && !getConnectivity().pendingReload);
    check("no pending reload → reconnect does not reload", (await checkConnectivity(reload, probeOk, true)) && reloads === 1);
    markPendingReload();
    await checkConnectivity(() => false, probeOk, true);
    check("guard refused on reconnect → stays pending (manual Reload offered)", getConnectivity().pendingReload);

    // ---- manual Reload buttons
    resetConnectivity();
    let manual = 0;
    check("manual reload offline → no reload", !(await reloadIfReachable(() => { manual++; }, false, probeOk)) && manual === 0);
    check("manual reload with server up → reload", (await reloadIfReachable(() => { manual++; }, true, probeOk)) && manual === 1);

    // ---- one notice instead of stacked toasts
    resetConnectivity();
    const now = 1_000_000;
    check("online: error toasts show", !suppressNetworkToast("error", getConnectivity(), now));
    reportNetworkFailure(now, true);
    check("right after a network failure: error + warning toasts dropped",
        suppressNetworkToast("error", getConnectivity(), now + 10) && suppressNetworkToast("warning", getConnectivity(), now + 10));
    check("success / info toasts still show", !suppressNetworkToast("success", getConnectivity(), now + 10) && !suppressNetworkToast("info", getConnectivity(), now + 10));
    check("a later error (not a symptom) shows", !suppressNetworkToast("error", getConnectivity(), now + NETWORK_TOAST_WINDOW_MS + 1));
    reportReachable();
    check("back online: errors show again", !suppressNetworkToast("error", getConnectivity(), now + 10));

    // ---- onReconnect
    resetConnectivity();
    let fired = 0;
    const off = onReconnect(() => fired++);
    reportReachable();
    check("online → online does not fire", fired === 0);
    reportNetworkFailure(5, false);
    reportReachable();
    check("down → online fires once", fired === 1);
    off();
    reportNetworkFailure(6, false);
    reportReachable();
    check("unsubscribed → no more calls", fired === 1);

    // ---- probe
    const seen: {url?: string; method?: string; cache?: string} = {};
    const okFetch = async (url: string, init?: {method?: string; cache?: string}) => {
        Object.assign(seen, {url, method: init?.method, cache: init?.cache});
        return {ok: true, status: 200};
    };
    check("probe ok → true", await probeServer(okFetch, 1000, "/index.html"));
    check("probe is a no-store HEAD of index.html", seen.method === "HEAD" && seen.cache === "no-store" && /^\/index\.html\?probe=\d+$/.test(seen.url ?? ""));
    check("probe 503 → false", !(await probeServer(async () => ({ok: false, status: 503}), 1000, "/index.html")));
    check("probe throws → false", !(await probeServer(async () => { throw new TypeError("Failed to fetch"); }, 1000, "/index.html")));
    const hang = (_u: string, init?: {signal?: AbortSignal}) => new Promise<{ok: boolean; status: number}>((_, rej) => {
        init?.signal?.addEventListener("abort", () => rej(new Error("aborted")));
    });
    check("probe that hangs → false after its timeout", !(await probeServer(hang, 20, "/index.html")));
    check("no fetch → false", !(await probeServer(undefined, 20, "/index.html")));

    // ---- wiring (static)
    const read = (p: string) => readFileSync(p, "utf8");
    const axiosCfg = read("src/services/AxiosConfig.tsx");
    check("AxiosConfig: instance has a timeout", /Axios\.create\(\{[^}]*timeout:\s*DEFAULT_TIMEOUT_MS/.test(axiosCfg));
    check("AxiosConfig: per-request timeout via requestTimeoutFor", /config\.timeout = requestTimeoutFor\(/.test(axiosCfg));
    check("AxiosConfig: network failures reported", /isNetworkFailure\(error\)\) reportNetworkFailure\(\)/.test(axiosCfg));
    check("AxiosConfig: real responses report reachable", /reportReachable\(\)/.test(axiosCfg));
    const main = read("src/main.tsx");
    check("main: banner mounted", /<ConnectivityBanner\/>/.test(main));
    check("main: listeners installed with the guarded reload", /installConnectivityListeners\(guardedReload\)/.test(main));
    const toast = read("src/components/NotificationBanner/NotificationBanner.tsx");
    check("toasts: network symptoms dropped", /if \(suppressNetworkToast\(/.test(toast));
    const chunk = read("src/utils/chunkReload.ts");
    check("chunkReload: no unconditional reload in the handlers", !/reloadOnce\(safeSession\(\), reload\)/.test(chunk));
    check("chunkReload: preloadError preventDefault gated on online + guard",
        /if \(browserOnline\(\) && canReloadNow\(safeSession\(\)\)\) e\.preventDefault\(\);/.test(chunk));
    check("AxiosConfig: responseType feeds the timeout", /requestTimeoutFor\(config\.url, config\.data, config\.timeout, config\.responseType\)/.test(axiosCfg));
    for (const p of ["src/components/ErrorBoundary.tsx", "src/components/AgentChat/LazyAgentChat.tsx"]) {
        check(`${p}: Reload button probes first`, !/onClick=\{\(\) => window\.location\.reload\(\)\}/.test(read(p)) && /reloadIfReachable\(\)/.test(read(p)));
    }
    const files = read("src/pages/Files/Files.tsx");
    check("Files: a failed load shows an error card before the empty state",
        /loadError && isEmpty \?[\s\S]{0,400}Couldn't load your files[\s\S]{0,800}\) : isEmpty \?/.test(files));
    const fd = read("src/components/FreelanceDashboard/FreelanceDashboard.tsx");
    check("Freelance: a failed load shows an error card, not 'No dashboard data available'",
        /if \(!dashboardData && loadError\)[\s\S]{0,400}Couldn't load the dashboard[\s\S]{0,600}No dashboard data available/.test(fd));

    if (failures > 0) {
        console.log(`\n${failures} connectivity check(s) FAILED`);
        process.exit(1);
    }
    console.log("\nAll connectivity checks passed");
})();
