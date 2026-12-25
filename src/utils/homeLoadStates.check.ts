// ak-alg5 H6/H7: Home digest panel and side cards show loading / failed states.
//   npx esbuild src/utils/homeLoadStates.check.ts --bundle --platform=node --format=esm \
//     --outfile=<scratch>/homeLoadStates.check.mjs && node <scratch>/homeLoadStates.check.mjs
import {readFileSync} from "node:fs";
import {DIGEST_AREA_SUB, homeDigestState} from "./homeDigestState.ts";

let failures = 0;
const check = (label: string, actual: unknown, expected: unknown): void => {
    const ok = JSON.stringify(actual) === JSON.stringify(expected);
    console.log(`${ok ? "ok  " : "FAIL"} ${label}${ok ? "" : `: got ${JSON.stringify(actual)}, want ${JSON.stringify(expected)}`}`);
    if (!ok) failures += 1;
};

// H6: state machine.
check("digest present wins", homeDigestState(true, true, "transient"), "ready");
check("loading", homeDigestState(false, true, null), "loading");
check("before the first fetch settles = loading (no 'not generated' flash)", homeDigestState(false, false, null), "loading");
check("transient = error", homeDigestState(false, false, "transient"), "error");
check("not_generated = empty", homeDigestState(false, false, "not_generated"), "empty");
check("not_configured = empty", homeDigestState(false, false, "not_configured"), "empty");
check("area sub copy", DIGEST_AREA_SUB, {loading: "Loading…", error: "Couldn't load", empty: "No digest yet"});

const home = readFileSync("src/pages/Home/Home.tsx", "utf8");
check("Home uses the digest state", /homeDigestState\(!!digest, digestLoading, digestError\?\.code \?\? null\)/.test(home), true);
check("Home error row retries the digest", /Couldn't load your Wealth Digest\.[\s\S]{0,300}onClick=\{\(\) => void refreshDigest\(\)\}/.test(home), true);
check("Home cards and counts only when ready", (home.match(/digestView === "ready" && \(/g) || []).length, 2);
check("Home passes reloadKey to both cards",
    /<NetWorthCard reloadKey=\{reloadTick\}\/>/.test(home) && /<AccountsCard hidden=\{hide\} reloadKey=\{reloadTick\}\/>/.test(home), true);

// H7: cards render a state instead of null, and refetch on reloadKey.
for (const [file, what] of [
    ["src/components/NetWorth/NetWorthCard.tsx", "net worth"],
    ["src/components/AccountsCard/AccountsCard.tsx", "account balances"],
] as const) {
    const src = readFileSync(file, "utf8");
    check(`${file}: CardLoadState for "${what}"`, src.includes(`what="${what}"`), true);
    check(`${file}: effect re-runs on reloadKey + retry`, /\}, \[reloadKey, attempt\]\);/.test(src), true);
}
const nw = readFileSync("src/components/NetWorth/NetWorthCard.tsx", "utf8");
const nwCard = nw.slice(nw.indexOf("export const NetWorthCard"), nw.indexOf("export const ReviewHub"));
check("NetWorthCard never returns null", /return null;/.test(nwCard), false);
const ac = readFileSync("src/components/AccountsCard/AccountsCard.tsx", "utf8");
check("AccountsCard never returns null", /return null;/.test(ac), false);

// ak-alg5 review m1: the Accounts card's failed phase renders the error state, not the skeleton.
check("AccountsCard: a failed load ('unavailable') renders CardLoadState as error",
    /setPhase\(\(p\) => \(p === "ready" \? "ready" : "unavailable"\)\)/.test(ac)
    && /phase=\{phase === "loading" \? "loading" : "error"\}/.test(ac), true);
check("AccountsCard: only 'loading' maps to the skeleton", (ac.match(/phase === "loading" \? "loading"/g) || []).length, 1);
// Review n1: a failed refresh keeps what's shown.
check("NetWorthCard: refresh failure keeps the shown figures", /setPhase\(\(p\) => \(p === "ready" \? "ready" : "error"\)\)/.test(nwCard) && !/setRaw\(null\)/.test(nwCard), true);
check("AccountsCard: refresh failure keeps the shown balances", !/setData\(null\)/.test(ac), true);

if (failures > 0) {
    console.log(`\n${failures} homeLoadStates check(s) FAILED`);
    process.exit(1);
}
console.log("\nAll homeLoadStates checks passed");
