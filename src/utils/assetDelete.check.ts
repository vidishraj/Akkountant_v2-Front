// Checks for utils/assetDelete.ts (ak-k9d8). No test runner in the repo; run:
//   npx esbuild src/utils/assetDelete.check.ts --bundle --platform=node \
//     --format=esm --outfile=node_modules/.cache/assetDelete.check.mjs \
//     && node node_modules/.cache/assetDelete.check.mjs
import {
    ASSET_DISPLAY_NAME,
    ASSET_SERVICE_TYPE,
    deleteAllSpecFor,
    deleteAllSucceeded,
    deleteAllSuccessText,
    deletedHoldingsCount,
    InvestmentAssetKey,
    isMarketListKey,
} from "./assetDelete.ts";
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

const KEYS: InvestmentAssetKey[] = ["stocks", "mf", "nps", "epf", "ppf", "gold"];

// Exact request each confirmed asset produces.
check("stocks", deleteAllSpecFor("stocks"), {assetKey: "stocks", displayName: "Stocks", serviceType: "Stocks", confirm: "Stocks"});
check("mf", deleteAllSpecFor("mf"), {assetKey: "mf", displayName: "Mutual Funds", serviceType: "Mutual_Funds", confirm: "Mutual_Funds"});
check("nps", deleteAllSpecFor("nps"), {assetKey: "nps", displayName: "NPS", serviceType: "NPS", confirm: "NPS"});
check("epf", deleteAllSpecFor("epf"), {assetKey: "epf", displayName: "EPF", serviceType: "EPF", confirm: "EPF"});
check("ppf", deleteAllSpecFor("ppf"), {assetKey: "ppf", displayName: "PPF", serviceType: "PF", confirm: "PF"});
check("gold", deleteAllSpecFor("gold"), {assetKey: "gold", displayName: "Gold", serviceType: "Gold", confirm: "Gold"});

// The bug class: the word the user types and the asset that gets deleted must
// come from the same key, for every key.
KEYS.forEach((k) => {
    const spec = deleteAllSpecFor(k);
    check(`${k}: typed word ↔ deleted serviceType share one key`,
        [spec.displayName, spec.serviceType],
        [ASSET_DISPLAY_NAME[k], ASSET_SERVICE_TYPE[k]]);
    check(`${k}: confirm body == serviceType param`, spec.confirm, spec.serviceType);
});

// Injective: no two assets share a serviceType or a confirm word, so a
// confirmation for one asset can never satisfy another.
check("serviceTypes are distinct", new Set(KEYS.map((k) => ASSET_SERVICE_TYPE[k])).size, KEYS.length);
check("display names are distinct", new Set(KEYS.map((k) => ASSET_DISPLAY_NAME[k])).size, KEYS.length);
check("typing 'Stocks' targets Stocks, not Mutual_Funds",
    KEYS.filter((k) => deleteAllSpecFor(k).displayName === "Stocks").map((k) => deleteAllSpecFor(k).serviceType),
    ["Stocks"]);

// ak-4wg4: the ak-53hk body {asset_type, deleted} has no `message`.
const beBody = {asset_type: "Stocks", deleted: {holdings: 3, SecurityTransactions: 7}};
check("ak-53hk body + 200 → success", deleteAllSucceeded(200, beBody), true);
check("legacy {message} + 200 → success", deleteAllSucceeded(200, {message: "Successfully deleted all"}), true);
check("empty 204 → success", deleteAllSucceeded(204, undefined), true);
check("200 with {error} → failure", deleteAllSucceeded(200, {error: "nope"}), false);
check("200 with {Error} → failure", deleteAllSucceeded(200, {Error: "Something went wrong"}), false);
check("200 with error: null → success", deleteAllSucceeded(200, {error: null, deleted: {holdings: 1}}), true);
check("422 → failure", deleteAllSucceeded(422, {error_code: "type_not_supported"}), false);
check("holdings count read", deletedHoldingsCount(beBody), 3);
check("holdings count missing → null", [deletedHoldingsCount({}), deletedHoldingsCount(null), deletedHoldingsCount({deleted: {holdings: "3"}})], [null, null, null]);
check("success text, n holdings", deleteAllSuccessText("Stocks", beBody), "Deleted 3 Stocks holdings.");
check("success text, 1 holding", deleteAllSuccessText("NPS", {deleted: {holdings: 1}}), "Deleted 1 NPS holding.");
check("success text, nothing there", deleteAllSuccessText("Gold", {deleted: {holdings: 0}}), "There were no Gold holdings to delete.");
check("success text, legacy body", deleteAllSuccessText("EPF", {message: "x"}), "Deleted all EPF.");

// ak-93a3 (4wg4 m1 + m2).
check("market list keys", (["stocks", "mf", "nps", "epf", "ppf", "gold"] as InvestmentAssetKey[]).filter(isMarketListKey), ["stocks", "mf", "nps"]);
{
    const ctx = readFileSync("src/contexts/MSNContext.tsx", "utf8");
    const del = ctx.slice(ctx.indexOf("const deleteComplete"), ctx.indexOf("const AllInfoForEpf"));
    const inv = del.indexOf('dispatch({type: "SummaryInvalidate", key: spec.assetKey})');
    check("delete-all invalidates the summary after success, before the refetch",
        inv > del.indexOf("deleteAllSuccessText") && inv < del.indexOf("fetchAndSetSummary(spec.serviceType, true)") && inv > 0, true);
    check("delete-all refetches the deleted asset's list", del.includes("fetchAndSetUserSecurities(true, spec.assetKey)"), true);
    check("list fetch honours an explicit asset", /const key = asset \?\? contextKey;\s*const svc = asset \? ASSET_SERVICE_TYPE\[asset\] : serviceType;/.test(ctx), true);
    const up = readFileSync("src/components/FileUploadComponent/FileUpload.tsx", "utf8");
    check("upload refetches the uploaded asset's list", up.includes("fetchAndSetUserSecurities(true, asset)") && !up.includes("fetchAndSetUserSecurities(true);"), true);
}

if (failures > 0) {
    console.log(`\n${failures} assetDelete check(s) FAILED`);
    process.exit(1);
}
console.log("\nAll assetDelete checks passed");
