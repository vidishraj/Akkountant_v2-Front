// ak-alg5 W2/W3/W4 checks (synthetic). Run with esbuild + node like the other checks.
import {readFileSync} from "node:fs";
import {allocationNote, digestAfterLoadError, digestIsRead, digestKey, digestUnread} from "./digestRead.ts";

let failures = 0;
const check = (label: string, actual: unknown, expected: unknown): void => {
    const ok = JSON.stringify(actual) === JSON.stringify(expected);
    console.log(`${ok ? "ok  " : "FAIL"} ${label}${ok ? "" : `: got ${JSON.stringify(actual)}, want ${JSON.stringify(expected)}`}`);
    if (!ok) failures += 1;
};

const d = (generated_at: string, read_at: string | null) => ({date: generated_at.slice(0, 10), generated_at, read_at});
// W2
check("never read", digestIsRead(d("2026-12-25T02:00:00Z", null)), false);
check("read after it was generated", digestIsRead(d("2026-12-25T02:00:00Z", "2026-12-25T03:00:00Z")), true);
check("W2 regression: read yesterday, new digest today = unread", digestIsRead(d("2026-12-25T02:00:00Z", "2026-12-24T09:00:00Z")), false);
check("read at the same instant", digestIsRead(d("2026-12-25T02:00:00Z", "2026-12-25T02:00:00Z")), true);
check("no generated_at: any read_at counts", digestIsRead({read_at: "2026-12-24T09:00:00Z", generated_at: ""}), true);
const today = d("2026-12-25T02:00:00Z", "2026-12-24T09:00:00Z");
check("dot on for a new digest", digestUnread(today, null), true);
check("dot off once this digest is marked read locally", digestUnread(today, digestKey(today)), false);
check("W2: a local mark on yesterday's digest doesn't hide today's", digestUnread(today, "2026-12-24T02:00:00Z"), true);
check("no digest, no dot", digestUnread(null, null), false);
// W4
check("allocation loading", allocationNote("loading", false, ""), "Loading allocation…");
check("allocation error", allocationNote("error", false, ""), "Couldn't load every holding, so allocation is unknown.");
check("allocation partial", allocationNote("ready", true, "price unavailable for 2 holdings"), "Allocation unknown: price unavailable for 2 holdings.");
check("allocation ready", allocationNote("ready", false, ""), undefined);

// Wiring (source).
const ctx = readFileSync("src/contexts/WealthDigestContext.tsx", "utf8");
check("context dot uses digestUnread", /const hasUnread = digestUnread\(digest, locallyReadKey\);/.test(ctx), true);
const wd = readFileSync("src/pages/WealthDigest/WealthDigest.tsx", "utf8");
check("page never tests read_at directly", /latestDigest\.read_at|displayed\.read_at|latestDigest\?\.read_at/.test(wd), false);
check("allocation note from readiness", /allocationNote\(\s*portfolioReadiness,/.test(wd), true);
// W3
const hook = readFileSync("src/hooks/useAllAssetTrend.ts", "utf8");
check("trend catch marks failed", /rows: \[\], windowStart: "", failed: true/.test(hook), true);
check("trend refetches on retry", /\}, \[days, attempt\]\);/.test(hook), true);
const chart = readFileSync("src/components/WealthDigest/PortfolioTrendChart.tsx", "utf8");
check("digest chart: failed before 'Building your history'",
    chart.indexOf("Couldn't load your portfolio history") > 0 && chart.indexOf("Couldn't load your portfolio history") < chart.lastIndexOf("Building your history"), true);
const landing = readFileSync("src/pages/Investments/InvestmentsLanding.tsx", "utf8");
check("landing: failed before 'Building your history'",
    landing.indexOf("Couldn't load your portfolio history") > 0 && landing.indexOf("Couldn't load your portfolio history") < landing.lastIndexOf("Building your history"), true);

// W7: a failed explicit refresh (e.g. after mark-read) keeps the shown digest.
const shown = d("2026-12-25T02:00:00Z", "2026-12-25T03:00:00Z");
check("W7: transient failure keeps the last good digest", digestAfterLoadError(shown, "transient"), shown);
check("W7: transient failure with nothing shown stays empty", digestAfterLoadError(null, "transient"), null);
check("W7: definitive answers clear it", ["not_configured", "not_generated", "not_found"].map((c) => digestAfterLoadError(shown, c)), [null, null, null]);
check("W7: the context's failed load goes through digestAfterLoadError (no bare setDigest(null) in the catch)",
    /setDigest\(\(prev\) => digestAfterLoadError\(prev, e\.code\)\);/.test(ctx) && !/catch \(err\) \{[^}]*setDigest\(null\)/.test(ctx), true);
check("W7: the page keeps rendering the digest under the transient banner",
    /\{error && !pastDigest && \(\s*<DigestTransientErrorBanner/.test(readFileSync("src/pages/WealthDigest/WealthDigest.tsx", "utf8")), true);

// ak-alg5 W5: the banners quote the BE run time (wealth_digest_constants.py
// WEALTH_DIGEST_RUN_AT_IST = (11, 0)), not the old 8 a.m. / 6 a.m. guesses.
const banners = readFileSync("src/components/WealthDigest/DigestStateBanners.tsx", "utf8");
check("W5: banners say 11 a.m. IST", (banners.match(/11&nbsp;a\.m\. IST/g) ?? []).length, 3);
check("W5: no stale 8 a.m. / 6 a.m. / early-morning copy", /[68]&nbsp;a\.m\.|early morning|tomorrow morning|runs each\s+morning/.test(banners), false);

if (failures > 0) {
    console.log(`\n${failures} digestRead check(s) FAILED`);
    process.exit(1);
}
console.log("\nAll digestRead checks passed");
