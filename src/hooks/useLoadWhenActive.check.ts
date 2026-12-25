// ak-t2ps (ak-yr1w #8): one load per change, so one error toast per failure.
//   npx esbuild src/hooks/useLoadWhenActive.check.ts --bundle --platform=node --format=esm \
//     --outfile=node_modules/.cache/useLoadWhenActive.check.mjs && node node_modules/.cache/useLoadWhenActive.check.mjs
import {readFileSync} from "node:fs";
import {shouldLoad} from "./useLoadWhenActive";

let failures = 0;
const check = (label: string, ok: boolean): void => {
    console.log(`${ok ? "ok  " : "FAIL"} ${label}`);
    if (!ok) failures += 1;
};

const A = () => undefined;
const B = () => undefined;
// Replays a sequence of renders and counts the loads it would fire.
const loads = (renders: Array<{load: unknown; trigger: unknown; active: boolean}>): number => {
    let prev: {load: unknown; trigger: unknown; active: boolean} | null = null;
    let n = 0;
    for (const r of renders) { if (shouldLoad(prev, r)) n += 1; prev = r; }
    return n;
};

check("mount while active: exactly one load (was two)", loads([{load: A, trigger: 0, active: true}]) === 1);
check("mount while inactive: one load (as before)", loads([{load: A, trigger: 0, active: false}]) === 1);
check("filter change while active: one load (was two)", loads([{load: A, trigger: 0, active: true}, {load: B, trigger: 0, active: true}]) === 2);
check("refresh trigger: one more load", loads([{load: A, trigger: 0, active: true}, {load: A, trigger: 1, active: true}]) === 2);
check("becoming active reloads", loads([{load: A, trigger: 0, active: false}, {load: A, trigger: 0, active: true}]) === 2);
check("becoming inactive does not reload", loads([{load: A, trigger: 0, active: true}, {load: A, trigger: 0, active: false}]) === 1);
check("re-render with nothing changed does not reload", loads([{load: A, trigger: 0, active: true}, {load: A, trigger: 0, active: true}]) === 1);
check("trigger while inactive still loads (as before)", loads([{load: A, trigger: 0, active: false}, {load: A, trigger: 1, active: false}]) === 2);
{
    const dash = readFileSync("src/components/FreelanceDashboard/FreelanceDashboard.tsx", "utf8");
    check("dashboard uses the hook, no second isActive load effect", dash.includes("useLoadWhenActive(loadDashboardData, isActive, refreshTrigger)") && !/if \(isActive\) loadDashboardData\(\)/.test(dash));
    const mgr = readFileSync("src/components/InvoiceManager/InvoiceManager.tsx", "utf8");
    check("manage uses the hook, no second isActive load effect", mgr.includes("useLoadWhenActive(loadInvoices, isActive, refreshTrigger)") && !/if \(isActive\) \{\s*loadInvoices\(\)/.test(mgr));
}

if (failures > 0) {
    console.log(`\n${failures} failure(s)`);
    process.exit(1);
}
console.log("\nall useLoadWhenActive checks passed");
