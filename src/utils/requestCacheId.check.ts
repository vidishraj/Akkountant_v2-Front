// Checks for utils/requestCacheId.ts (ak-4wg4). No test runner:
//   npx esbuild src/utils/requestCacheId.check.ts --bundle --platform=node --format=esm \
//     --outfile=/tmp/requestCacheId.check.mjs && node /tmp/requestCacheId.check.mjs
import {requestCacheId} from "./requestCacheId.ts";

let failures = 0;
const check = (label: string, actual: unknown, expected: unknown): void => {
    if (JSON.stringify(actual) === JSON.stringify(expected)) {
        console.log(`ok   ${label}`);
        return;
    }
    failures += 1;
    console.log(`FAIL ${label}: got ${JSON.stringify(actual)}, want ${JSON.stringify(expected)}`);
};

// The refresh request must name the SAME entry a normal load caches under,
// or the interceptor removes the wrong key (the F4 bug).
const normal = requestCacheId("fetchSummary", {serviceType: "NPS"});
check("normal id", normal, 'fetchSummary-{"serviceType":"NPS"}');
check("refresh id == normal id", requestCacheId("fetchSummary", {serviceType: "NPS", clearCacheEntry: true}), normal);
check("flag first, same id", requestCacheId("fetchSummary", {clearCacheEntry: true, serviceType: "NPS"}), normal);
check("refresh with no other params == normal with none",
    requestCacheId("fetchFOSummary", {clearCacheEntry: true}), requestCacheId("fetchFOSummary", undefined));
check("other params still distinguish entries",
    requestCacheId("fetchSummary", {serviceType: "Stocks"}) === normal, false);
const p = {serviceType: "EPF", clearCacheEntry: true};
requestCacheId("x", p);
check("caller params not mutated", p, {serviceType: "EPF", clearCacheEntry: true});

if (failures > 0) {
    console.log(`\n${failures} requestCacheId check(s) FAILED`);
    process.exit(1);
}
console.log("\nAll requestCacheId checks passed");
