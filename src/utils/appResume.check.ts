// Checks for ak-84mp (ak-cgxj b3 P2-1/2/3): resume refetch, Kite re-check,
// new-build prompt. No test runner:
//   npx esbuild src/utils/appResume.check.ts --bundle --platform=node --format=esm \
//     --outfile=node_modules/.cache/appResume.check.mjs && node node_modules/.cache/appResume.check.mjs
import {readFileSync} from "node:fs";
import {
    crossedIstHour,
    entryFromHtml,
    entryName,
    isNewBuild,
    RESUME_MIN_HIDDEN_MS,
    resumeDetail,
} from "./appResume.ts";

let failures = 0;
const check = (label: string, actual: unknown, expected: unknown): void => {
    if (JSON.stringify(actual) === JSON.stringify(expected)) {
        console.log(`ok   ${label}`);
        return;
    }
    failures += 1;
    console.log(`FAIL ${label}: got ${JSON.stringify(actual)}, want ${JSON.stringify(expected)}`);
};
const t = (iso: string): number => Date.parse(iso);
const MIN = 60_000;

// 06:00 IST = 00:30 UTC.
check("04:30 → 06:30 IST crosses the Kite reset", crossedIstHour(t("2026-12-23T23:00:00Z"), t("2026-12-24T01:00:00Z")), true);
check("06:01 → 07:00 IST does not", crossedIstHour(t("2026-12-24T00:31:00Z"), t("2026-12-24T01:30:00Z")), false);
check("ending exactly at 06:00 IST crosses", crossedIstHour(t("2026-12-24T00:00:00Z"), t("2026-12-24T00:30:00Z")), true);
check("starting exactly at 06:00 IST does not", crossedIstHour(t("2026-12-24T00:30:00Z"), t("2026-12-24T03:00:00Z")), false);
check("05:59 → 06:00 UTC (11:29 → 11:30 IST) does not", crossedIstHour(t("2026-12-24T05:59:00Z"), t("2026-12-24T06:00:00Z")), false);
check("two days hidden crosses", crossedIstHour(t("2026-12-22T10:00:00Z"), t("2026-12-24T10:00:00Z")), true);
check("reversed / NaN → false", [crossedIstHour(10, 5), crossedIstHour(NaN, 5)], [false, false]);

check("threshold is 10 min", RESUME_MIN_HIDDEN_MS, 10 * MIN);
const noon = t("2026-12-24T06:30:00Z"); // 12:00 IST
check("hidden 2 min → nothing", resumeDetail(noon - 2 * MIN, noon), null);
check("hidden 10 min → resume", resumeDetail(noon - 10 * MIN, noon), {hiddenMs: 10 * MIN, kiteReset: false});
check("hidden 3 h → resume", resumeDetail(noon - 180 * MIN, noon), {hiddenMs: 180 * MIN, kiteReset: false});
const sixFive = t("2026-12-24T00:35:00Z"); // 06:05 IST
check("hidden 7 min across 06:00 IST → Kite reset", resumeDetail(sixFive - 7 * MIN, sixFive), {hiddenMs: 7 * MIN, kiteReset: true});
check("overnight → resume + Kite reset", resumeDetail(t("2026-12-23T17:00:00Z"), t("2026-12-24T03:00:00Z")),
    {hiddenMs: 600 * MIN, kiteReset: true});
check("never hidden / clock went back → nothing", [resumeDetail(null, noon), resumeDetail(noon + MIN, noon)], [null, null]);

check("entry name from a src", [
    entryName("/assets/index-B3x_9kQa.js"),
    entryName("https://app.example.invalid/assets/index-Dq1-zz.js?v=1"),
    entryName("/src/main.tsx"),
    entryName("/assets/Home-abc123.js"),
    entryName(null),
], ["index-B3x_9kQa.js", "index-Dq1-zz.js", null, null, null]);

const built = (name: string) => `<!doctype html><html><head>
<link rel="modulepreload" crossorigin href="/assets/vendor-aaa.js">
<script type="module" crossorigin src="/assets/${name}"></script>
<link rel="stylesheet" crossorigin href="/assets/index-ccc.css"></head><body><div id="root"></div></body></html>`;
check("entry from built index.html", entryFromHtml(built("index-NEW111.js")), "index-NEW111.js");
check("attribute order / quotes don't matter", entryFromHtml(`<script src='/assets/index-Q9.js' type='module'></script>`), "index-Q9.js");
check("dev / error / non-module HTML → unknown", [
    entryFromHtml(`<script type="module" src="/src/main.tsx"></script>`),
    entryFromHtml("<html><body>502 Bad Gateway</body></html>"),
    entryFromHtml(`<script src="/assets/index-OLD.js"></script>`),
    entryFromHtml(null),
], [null, null, null, null]);

check("new build only when both known and different", [
    isNewBuild("index-A.js", "index-B.js"),
    isNewBuild("index-A.js", "index-A.js"),
    isNewBuild(null, "index-B.js"),
    isNewBuild("index-A.js", null),
], [true, false, false, false]);

// Wiring: the bridge is mounted, Kite re-checks, and every data page refetches.
const src = (p: string): string => readFileSync(`src/${p}`, "utf8");
const main = src("main.tsx");
check("main.tsx mounts <AppResume/>", /<AppResume\s*\/>/.test(main), true);
const bridge = src("components/AppResume/AppResume.tsx");
check("bridge fetches index.html uncached", /cache:\s*"no-store"/.test(bridge), true);
check("bridge never reloads by itself (only the Reload button)",
    // ak-kw2c: the button goes through applyUpdate (hand over to a waiting worker first).
    !/location\.reload\(/.test(bridge) && /onClick=\{\(\) => void applyUpdate\(\)\}/.test(bridge), true);
check("bridge listens for visibilitychange + polls", /"visibilitychange"/.test(bridge) && /setInterval\(/.test(bridge), true);
const kite = src("contexts/KiteContext.tsx");
check("resume Kite check skips the response cache",
    /getKiteStatus\(fresh = false\)/.test(src("services/investmentService.ts")) && /fresh \? \{cache: false\}/.test(src("services/investmentService.ts")), true);
check("KiteContext re-runs refreshStatus on resume (ak-3rr4: when signed in)", /useAppResume\(\(\) => \{\s*if \(!canCheckKite\(auth, currentSessionExpiry\(\)\)\) return;\s*void refreshStatus\(true\);/.test(kite), true);
check("digest context soft-reloads on resume", /useAppResume\(\(\) => \{\s*if \(auth\.currentUser\) void load\(true\);/.test(src("contexts/WealthDigestContext.tsx")), true);
for (const [file, call] of [
    ["pages/Home/Home.tsx", "useAppResume(handleMainMutation)"],
    ["pages/Transactions/Transactions.tsx", "useAppResume(handleAgentMutation)"],
    ["pages/Freelance/Freelance.tsx", "useAppResume(handleAgentMutation)"],
    ["pages/Investments/Investments.tsx", "reloadSummaries();"],
    ["components/MSNHome/MSNHome.tsx", "fetchAndSetUserSecurities(true);\n    });"],
    ["pages/WealthDigest/WealthDigest.tsx", "reloadPortfolio();"],
] as const) {
    const s = src(file);
    check(`${file} refetches on resume`, s.includes("useAppResume(") && s.includes(call), true);
}

if (failures > 0) {
    console.log(`\n${failures} check(s) failed`);
    process.exit(1);
}
console.log("\nall appResume checks passed");
