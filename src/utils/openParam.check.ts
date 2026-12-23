// Checks for ak-nzm7 P2-2 (utils/openParam.ts + the Header consumer). No test runner:
//   npx esbuild src/utils/openParam.check.ts --bundle --platform=node --format=esm \
//     --outfile=/tmp/openParam.check.mjs && node /tmp/openParam.check.mjs
// Run from the repo root.
import {readFileSync} from "node:fs";
import {OPEN_JOBS_HREF, readOpenParam} from "./openParam.ts";
import {safeAppPath} from "./push.ts";

let failures = 0;
const check = (label: string, got: unknown, want: unknown): void => {
    const ok = JSON.stringify(got) === JSON.stringify(want);
    if (ok) { console.log(`ok   ${label}`); return; }
    failures += 1;
    console.log(`FAIL ${label}: got ${JSON.stringify(got)} want ${JSON.stringify(want)}`);
};

check("?open=jobs → jobs, consumed", readOpenParam("?open=jobs"), {open: "jobs", rest: ""});
check("other params kept", readOpenParam("?a=1&open=jobs&b=2"), {open: "jobs", rest: "?a=1&b=2"});
check("no param → nothing", readOpenParam(""), {open: null, rest: ""});
check("unrelated params untouched", readOpenParam("?statements=attention"), {open: null, rest: "?statements=attention"});
check("unknown value left in place", readOpenParam("?open=visitors"), {open: null, rest: "?open=visitors"});
check("empty value left in place", readOpenParam("?open="), {open: null, rest: "?open="});
check("case-sensitive (BE sends lower case)", readOpenParam("?open=Jobs").open, null);
check("search without '?' works", readOpenParam("open=jobs"), {open: "jobs", rest: ""});

// The deep link survives the in-app navigation guard (PushBridge → safeAppPath).
check("safeAppPath keeps /home?open=jobs", safeAppPath(OPEN_JOBS_HREF, "https://akk.example.invalid"), "/home?open=jobs");

// The Header (mounted on every signed-in page) consumes it.
const header = readFileSync("src/components/Header/Header.tsx", "utf8");
const i = header.indexOf("readOpenParam(location.search)");
const effect = i < 0 ? "" : header.slice(i, header.indexOf("}, [", i) + 60);
check("Header reads ?open from location.search", i >= 0, true);
check("only once signed in", /if \(loading \|\| !currentUser\) return;\s*const \{open, rest\} = readOpenParam/.test(header), true);
check("opens the Jobs dialog", /if \(open !== "jobs"\) return;\s*setJobsOpen\(true\);/.test(effect), true);
check("consumes the param with replace", /navigate\(\{pathname: location\.pathname, search: rest, hash: location\.hash\}, \{replace: true\}\)/.test(effect), true);
check("re-runs on in-place navigation (search dep)", /\}, \[location\.search, loading, currentUser\]\)/.test(effect), true);

if (failures > 0) {
    console.log(`\n${failures} openParam check(s) FAILED`);
    process.exit(1);
}
console.log("\nAll openParam checks passed");
