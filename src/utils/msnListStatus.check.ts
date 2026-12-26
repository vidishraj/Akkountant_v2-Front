// Checks for ak-1omn: the MSN holdings list marks rows from an earlier load
// when the latest refresh failed (it used to keep them with only a toast).
// Pure helper + static checks on MSNList; no test runner:
//   npx esbuild src/utils/msnListStatus.check.ts --bundle --platform=node --format=esm \
//     --packages=external --outfile=node_modules/.cache/msnListStatus.check.mjs && node node_modules/.cache/msnListStatus.check.mjs
import {readFileSync} from "node:fs";
import {msnListStatus, REFRESHING_LIST_NOTE, STALE_LIST_DETAIL, STALE_LIST_TITLE} from "./msnListStatus.ts";

let failures = 0;
const check = (label: string, actual: unknown, expected: unknown): void => {
    if (JSON.stringify(actual) === JSON.stringify(expected)) {
        console.log(`ok   ${label}`);
        return;
    }
    failures += 1;
    console.log(`FAIL ${label}: got ${JSON.stringify(actual)}, want ${JSON.stringify(expected)}`);
};

// (rows, loading, failed) → status
check("first load in flight", msnListStatus(0, true, false), "loading");
check("nothing loaded and the load failed → error, never 'no holdings'", msnListStatus(0, false, true), "error");
check("loaded, genuinely empty", msnListStatus(0, false, false), "empty");
check("rows shown + refresh failed → stale (the bug: this read as current)", msnListStatus(12, false, true), "stale");
check("rows from the latest load → ready", msnListStatus(12, false, false), "ready");
check("rows shown + refetch in flight → refreshing, not ready (old rows must not read as current)", msnListStatus(12, true, false), "refreshing");
check("a Retry in flight replaces the stale marker with refreshing", msnListStatus(12, true, true), "refreshing");
check("refreshing copy", REFRESHING_LIST_NOTE, "Refreshing holdings...");
check("copy says the rows may be out of date", [STALE_LIST_TITLE, STALE_LIST_DETAIL], ["Couldn't refresh holdings", "Showing the last loaded list; values may be out of date."]);

const tsx = readFileSync("src/components/MSNHome/MSNList.tsx", "utf8");
const scss = readFileSync("src/components/MSNHome/HoldingsTable.module.scss", "utf8");
check("MSNList derives its state from the helper (loading + listError from the context)",
    tsx.includes("const listStatus = msnListStatus(list.length, listLoading, Boolean(state.loadingState?.[ctxKey]?.listError));"), true);
check("empty / error / loading branches use the status", ['listStatus === "loading"', 'listStatus === "error"', 'listStatus === "empty"'].every((k) => tsx.includes(k)), true);
// The status block sits ABOVE the table (rows stay, never blanked).
const statusBlock = /\{\/\* ak-1omn:[\s\S]*?\*\/\}\s*(<div className=\{listStatus === "stale"[\s\S]*?\n        <\/div>)\s*<div className=\{style\.tableScroll\}>/.exec(tsx)?.[1] ?? "";
check("status block found directly above the table", statusBlock.length > 0, true);
const liveSpan = /<span className=\{style\.staleText\} role="status">([\s\S]*?)<\/span>/.exec(statusBlock);
check("ONE role=status span, mounted unconditionally (not inside a listStatus && …), so both notes are announced",
    Boolean(liveSpan) && (statusBlock.match(/role="status"/g) ?? []).length === 1
    // directly after the (conditional) icons: nothing like `cond && (` in front of it
    && /aria-hidden \/>\}\s*<span className=\{style\.staleText\} role="status">/.test(statusBlock), true);
check("the live span's text switches between the stale and refreshing notes (empty when ready)",
    Boolean(liveSpan) && liveSpan![1].includes('{listStatus === "stale" && <><strong>{STALE_LIST_TITLE}</strong> {STALE_LIST_DETAIL}</>}')
    && liveSpan![1].includes('{listStatus === "refreshing" && REFRESHING_LIST_NOTE}'), true);
check("stale: Retry refetches, and sits OUTSIDE the live span",
    /<\/span>\s*\{listStatus === "stale" && \(\s*<button[^>]*onClick=\{\(\) => void fetchAndSetUserSecurities\(true\)\}/.test(statusBlock), true);
check("wrapper styling: stale banner / muted refreshing note / idle",
    statusBlock.includes('className={listStatus === "stale" ? style.staleBanner : listStatus === "refreshing" ? style.refreshingNote : style.listStatusIdle}'), true);
check("refreshing note is muted text, not the warning hue", /\.refreshingNote \{[^}]*color: var\(--color-neutral-500\)/.test(scss) && !/\.refreshingNote \{[^}]*--stale-warn/.test(scss), true);
check("Retry is 44px on touch", /\.staleRetry \{[\s\S]*?@media \(pointer: coarse\) \{\s*min-height:\s*44px/.test(scss), true);
check("the context still clears listError when a refetch starts", readFileSync("src/contexts/MSNContext.tsx", "utf8").includes('payload: {[key]: {list: true, listError: false}}'), true);

if (failures > 0) {
    console.log(`\n${failures} msnListStatus check(s) FAILED`);
    process.exit(1);
}
console.log("\nAll msnListStatus checks passed");
