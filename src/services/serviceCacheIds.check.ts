// ak-86w4 (audit ak-fkqi F2/F3): GET cache ids and the run-status poll.
//   npx esbuild src/services/serviceCacheIds.check.ts --bundle --platform=node --format=esm \
//     --outfile=/tmp/c.mjs && node /tmp/c.mjs
// (1) No service may build a cache id from raw params: an id that includes the
//     `clearCacheEntry` flag names the refresh request's own entry, so Refresh
//     never evicts the normal entry and reopening serves the stale copy.
// (2) Measured with the real axios-cache-interceptor: open, Refresh, reopen
//     gives the refreshed value when the id comes from requestCacheId.
// (3) The "Run now" status poll is never answered from the cache.
import {readFileSync, readdirSync} from "node:fs";
import {requestCacheId} from "../utils/requestCacheId.ts";

let failures = 0;
const check = (label: string, actual: unknown, expected: unknown): void => {
    if (JSON.stringify(actual) === JSON.stringify(expected)) {
        console.log(`ok   ${label}`);
        return;
    }
    failures += 1;
    console.log(`FAIL ${label}: got ${JSON.stringify(actual)}, want ${JSON.stringify(expected)}`);
};

// (1) source invariant over every service file
const dir = "src/services";
const offenders = readdirSync(dir)
    .filter((f) => /\.tsx?$/.test(f) && !f.includes(".check."))
    .filter((f) => /id:\s*`\$\{endpoint\}-\$\{JSON\.stringify\(/.test(readFileSync(`${dir}/${f}`, "utf8")));
check("no service builds a cache id from raw params", offenders, []);
for (const f of ["jobService.ts", "portfolioVisitorService.ts", "freelanceService.ts", "fileStorageService.ts",
    "reconciliationService.ts", "watchlistService.ts"]) {
    check(`${f} uses requestCacheId`, /id: requestCacheId\(endpoint,/.test(readFileSync(`${dir}/${f}`, "utf8")), true);
}

// (3) run-status poll bypasses the cache
const jobSrc = readFileSync(`${dir}/jobService.ts`, "utf8");
const runStatus = jobSrc.slice(jobSrc.indexOf("export async function getRunStatus"), jobSrc.indexOf("export async function getRunStatus") + 500);
check("getRunStatus passes cache:false", /cache:\s*false/.test(runStatus), true);

// (2) behaviour with the real library and the app's interceptor rule. Loaded at
// run time (non-literal specifier) so the default check bundle stays node-safe.
const lib = (name: string) => import(name);
const Axios = (await lib(["axios"][0])).default;
const {setupCache} = await lib(["axios-cache-interceptor"][0]);
let serverVersion = 0;
const inst = Axios.create({
    adapter: async (config: Record<string, unknown>) => ({data: {v: serverVersion}, status: 200, statusText: "OK", headers: {}, config}),
});
const ax = setupCache(inst);
ax.interceptors.request.use(async (config: {params?: Record<string, unknown>; id?: string}) => {
    const c = config;
    if (c.params && c.params.clearCacheEntry && c.id) await ax.storage.remove(c.id);
    return config;
});
const get = (params: Record<string, unknown>) =>
    ax.get("jobs/summary", {params, id: requestCacheId("api/jobs/summary", params)} as Record<string, unknown>);
const opened = (await get({days: 7})).data.v;
serverVersion = 1;
const refreshed = (await get({days: 7, clearCacheEntry: true})).data.v;
const reopened = (await get({days: 7})).data.v;
check("open / Refresh / reopen", [opened, refreshed, reopened], [0, 1, 1]);
serverVersion = 2;
check("an uncleared reopen still uses the cache", (await get({days: 7})).data.v, 1);
const poll = () => ax.get("jobs/run-status?run_id=r1", {cache: false} as Record<string, unknown>);
serverVersion = 10;
const p1 = (await poll()).data.v;
serverVersion = 11;
check("cache:false poll sees each server change", [p1, (await poll()).data.v], [10, 11]);

if (failures > 0) {
    console.log(`\n${failures} check(s) failed`);
    process.exit(1);
}
console.log("\nall serviceCacheIds checks passed");
