// Checks for ak-alg5 H5: Home "Recent activity" tells loading / failed apart
// from empty. No test runner:
//   npx esbuild src/utils/recentActivity.check.ts --bundle --platform=node --format=esm \
//     --outfile=node_modules/.cache/recentActivity.check.mjs && node node_modules/.cache/recentActivity.check.mjs
// Run from the repo root.
import {readFileSync} from "node:fs";
import {recentActivityView} from "./recentActivity.ts";

let failures = 0;
const check = (label: string, actual: unknown, expected: unknown): void => {
    const ok = JSON.stringify(actual) === JSON.stringify(expected);
    if (ok) { console.log(`ok   ${label}`); return; }
    failures += 1;
    console.log(`FAIL ${label}: got ${JSON.stringify(actual)}, want ${JSON.stringify(expected)}`);
};

check("both loading, no rows → loading (not 'No recent activity')", recentActivityView("loading", "loading", 0), {kind: "loading"});
check("one loaded empty, one still loading → loading", recentActivityView("ok", "loading", 0), {kind: "loading"});
check("transactions failed, invoices empty → failed", recentActivityView("failed", "ok", 0), {kind: "failed"});
check("both failed → failed", recentActivityView("failed", "failed", 0), {kind: "failed"});
check("both loaded, nothing → empty", recentActivityView("ok", "ok", 0), {kind: "empty"});
check("rows shown, all ok → list", recentActivityView("ok", "ok", 5), {kind: "list", partial: false});
check("rows from invoices, transactions failed → list + partial note", recentActivityView("failed", "ok", 3), {kind: "list", partial: true});
check("rows shown while the other source still loads → list, no note yet", recentActivityView("ok", "loading", 2), {kind: "list", partial: false});
check("a reload over shown rows keeps them (no loading flash)", recentActivityView("loading", "loading", 7), {kind: "list", partial: false});

const home = readFileSync("src/pages/Home/Home.tsx", "utf8");
check("Home tracks both sources' load state",
    [/setInvLoad\("ok"\)/.test(home), /setInvLoad\("failed"\)/.test(home), /setTxLoad\(Array\.isArray\(res\.results\) \? "ok" : "failed"\)/.test(home), /setTxLoad\("failed"\)/.test(home)],
    [true, true, true, true]);
check("Home resets both to loading when it (re)fetches", /setTxLoad\("loading"\);\s*setInvLoad\("loading"\);/.test(home), true);
check("Home renders from recentActivityView", home.includes("const activityView = recentActivityView(txLoad, invLoad, activity.length);"), true);
check("'No recent activity found.' only in the empty branch",
    /activityView\.kind === "empty" \? \(\s*<span className=\{style\.activityEmpty\}>\s*No recent activity found\./.test(home) && (home.match(/No recent activity found\./g) || []).length === 1, true);
check("failed state is an alert with Retry", /role="alert">\s*Couldn't load recent activity\.\{" "\}\{activityRetry\}/.test(home), true);
check("partial note with Retry under the rows", /activityView\.partial && \([\s\S]{0,200}Some activity couldn't load\.\{" "\}\{activityRetry\}/.test(home), true);
check("Retry re-reads via reloadTick", home.includes("const retryActivity = () => setReloadTick((t) => t + 1);"), true);

const css = readFileSync("src/pages/Home/Home.module.scss", "utf8");
check("Retry is 44px on touch screens", /\.kpiRetry,\s*\.activityRetry \{\s*min-height: 44px;/.test(css), true);

if (failures > 0) {
    console.log(`\n${failures} recentActivity check(s) FAILED`);
    process.exit(1);
}
console.log("\nAll recentActivity checks passed");
