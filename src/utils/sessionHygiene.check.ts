// Checks for ak-fkqi slice 2, session / jobs / visitors (F29, F42, F43, F44,
// F45, F49). Static wiring checks; no test runner:
//   scripts/run-checks src/utils/sessionHygiene.check.ts
import {readFileSync} from "node:fs";

let failures = 0;
const check = (label: string, actual: unknown, expected: unknown): void => {
    if (JSON.stringify(actual) === JSON.stringify(expected)) {
        console.log(`ok   ${label}`);
        return;
    }
    failures += 1;
    console.log(`FAIL ${label}: got ${JSON.stringify(actual)}, want ${JSON.stringify(expected)}`);
};

const axiosCfg = readFileSync("src/services/AxiosConfig.tsx", "utf8");
const authCtx = readFileSync("src/contexts/AuthContext.tsx", "utf8");
const visitors = readFileSync("src/components/PortfolioVisitorsModal/PortfolioVisitorsModal.tsx", "utf8");
const jobs = readFileSync("src/components/JobsDialogComponent/JobsDialogComponent.tsx", "utf8");
const login = readFileSync("src/pages/Login.tsx", "utf8");
const app = readFileSync("src/App.tsx", "utf8");
const main = readFileSync("src/main.tsx", "utf8");
const wealth = readFileSync("src/services/wealthDigestService.ts", "utf8");

// F45
check("F45 AxiosConfig exposes clearRequestCache over the cache storage",
    /export function clearRequestCache\(\): Promise<void> \{\s*return Promise\.resolve\(axios\.storage\.clear\?\.\(\)\)\.catch\(\(\) => undefined\);/.test(axiosCfg), true);
check("F45 a real sign-out clears it (explicit, and when the grace hold runs out)",
    /holdTimer\.current = null;\s*hadUser\.current = false;\s*clearSessionCaches\(\);\s*setCurrentUser\(null\);/.test(authCtx)
    && /if \(hadUser\.current\) clearSessionCaches\(\);\s*hadUser\.current = false;\s*setCurrentUser\(null\);\s*setLoading\(false\);/.test(authCtx), true);
check("F45 a transient null inside the grace hold does NOT clear (only the timer does)",
    /=== 'hold'\) \{\s*holdTimer\.current = setTimeout\(/.test(authCtx)
    && (authCtx.match(/clearSessionCaches\(\);/g) ?? []).length === 2
    && (authCtx.match(/clearRequestCache\(\)/g) ?? []).length === 1, true);
check("B-m1 sign-out also drops the wealth digest whole-history cache",
    /function clearSessionCaches\(\): void \{\s*void clearRequestCache\(\);\s*resetWealthDigestCache\(\);\s*\}/.test(authCtx)
    && /export function resetWealthDigestCache\(\): void \{\s*allRowsCache = null;\s*\}/.test(wealth), true);

// F29
check("F29 visitors: only the latest page request lands",
    visitors.includes("const token = ++visitorsSeqRef.current;")
    && (visitors.match(/if \(token !== visitorsSeqRef\.current\) return;/g) ?? []).length === 2
    && visitors.includes("if (token === visitorsSeqRef.current) setLoading(false);"), true);

// F44
check("F44 Run now: a ref blocks a second start while one is in flight, released in finally",
    /const handleRunNow = async \(\) => \{\s*if \(startingRunRef\.current\) return;/.test(jobs)
    && /\} finally \{\s*startingRunRef\.current = false;\s*setStartingRun\(false\);\s*\}/.test(jobs), true);
check("F44 Run now button disabled + busy while starting",
    jobs.includes("disabled={!selectedJob || loading || startingRun}") && jobs.includes('{startingRun ? "Starting…" : "Run Now"}'), true);

// F43
check("F43 sign-in navigates once (the effect), not also in submit",
    (login.match(/navigate\(returnPath, \{replace: true\}\)/g) ?? []).length === 1
    && /if \(!authLoading && currentUser\) \{[\s\S]{0,200}navigate\(returnPath, \{replace: true\}\);/.test(login)
    && login.includes("await signInWithEmailAndPassword(auth, email, password);"), true);

// F42
check("F42 a failed Kite exchange cleans the request_token from the URL",
    /\} catch \(error\) \{[\s\S]{0,200}window\.history\.replaceState\(\{\}, document\.title, window\.location\.pathname\);\s*console\.error\('Error processing Kite callback:'/.test(app), true);

// F49
check("F49 router opts into the v7 future flags",
    main.includes("const ROUTER_FUTURE = {v7_startTransition: true, v7_relativeSplatPath: true} as const;")
    && main.includes("<Router future={ROUTER_FUTURE}>"), true);
check("F49 the only splat route is NotFound (relativeSplatPath is safe)",
    (app.match(/path="[^"]*\*"/g) ?? []), ['path="*"']);

if (failures > 0) {
    console.log(`\n${failures} sessionHygiene check(s) FAILED`);
    process.exit(1);
}
console.log("\nAll sessionHygiene checks passed");
