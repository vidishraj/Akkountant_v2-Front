// Checks for services/currencyService.ts (ak-8nkw). No test runner; run:
//   npx esbuild src/services/currencyService.check.ts --bundle --platform=node --format=esm \
//     --alias:axios=./src/services/checkStubs/axiosStub.ts \
//     --outfile=node_modules/.cache/currencyService.check.mjs \
//     && node node_modules/.cache/currencyService.check.mjs
import {calls, fail, pendingCount, release} from "./checkStubs/axiosStub.ts";
import {currencyService} from "./currencyService.ts";

let failures = 0;
const check = (label: string, actual: unknown, expected: unknown): void => {
    if (JSON.stringify(actual) === JSON.stringify(expected)) {
        console.log(`ok   ${label}`);
        return;
    }
    failures += 1;
    console.log(`FAIL ${label}: got ${JSON.stringify(actual)}, want ${JSON.stringify(expected)}`);
};
const tick = () => new Promise((r) => setTimeout(r, 0));
const silence = console.warn;

(async () => {
    // The singleton started its startup fetch on import.
    check("startup fetch in flight", pendingCount(), 1);
    check("before live rates: USD is the labelled static approx", currencyService.getRateToINR("USD"), {rate: 88, approx: true});
    check("INR is exact", currencyService.getRateToINR("inr"), {rate: 1, approx: false});
    check("unknown currency → null (no 1:1)", currencyService.getRateToINR("XYZ"), null);

    // ak-8nkw: a caller during the startup fetch must wait for IT (not no-op).
    let resolved = false;
    const p = currencyService.updateExchangeRates().then(() => { resolved = true; });
    await tick();
    check("concurrent caller shares the in-flight request", calls.length, 1);
    check("…and has not resolved before rates land", resolved, false);
    release({inr: {usd: 0.0125, eur: 0.01}});
    await p;
    check("caller resolves once live rates land", resolved, true);
    check("after: USD live and exact (≈ clears)", currencyService.getRateToINR("USD"), {rate: 80, approx: false});
    check("after: any API currency is live", currencyService.getRateToINR("EUR"), {rate: 100, approx: false});
    check("after: GBP absent from API → static approx", currencyService.getRateToINR("GBP"), {rate: 120, approx: true});

    // Fresh rates: no refetch.
    await currencyService.updateExchangeRates();
    check("fresh rates resolve without a new request", calls.length, 1);

    // Failure path (force staleness): both URLs fail → no live rates, approx again.
    (currencyService as unknown as {lastUpdated: Date | null}).lastUpdated = new Date(0);
    console.warn = () => undefined;
    const q = currencyService.updateExchangeRates();
    await tick();
    fail();          // primary URL
    await tick();
    fail();          // fallback URL
    await q;
    console.warn = silence;
    check("refetch tried primary + fallback", calls.length, 3);
    check("failed fetch → USD back to labelled approx", currencyService.getRateToINR("USD"), {rate: 88, approx: true});
    check("removed legacy 1:1 paths", ["convertToINR", "convertToINRSync", "convertFromINR", "getExchangeRate"]
        .filter((m) => m in currencyService), []);

    if (failures > 0) {
        console.log(`\n${failures} currencyService check(s) FAILED`);
        process.exit(1);
    }
    console.log("\nAll currencyService checks passed");
})();
