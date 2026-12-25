// Checks for the ak-0m23 FE companion (BE contract: EPF employerMissing,
// interestRow, invested). No test runner; run with:
//   npx esbuild src/utils/epfEmployerMissing.check.ts --bundle --platform=node \
//     --format=esm --outfile=node_modules/.cache/epfEmployerMissing.check.mjs \
//     && node node_modules/.cache/epfEmployerMissing.check.mjs
// All values are synthetic.
import {readFileSync} from "node:fs";
import {computePortfolioTotals, EMPLOYER_SHARE_NOTE, partialNote, readEpgSummary, unpricedNote} from "./portfolioTotals.ts";
import {countContributions, deriveHero, epgRowUnknownTitle, epgUnknownNote, epgUnknownShort, epgUnknownTitle} from "./epgHero.ts";
import type {EPGResponse} from "./interfaces.ts";

let failures = 0;
const check = (label: string, actual: unknown, expected: unknown): void => {
    if (JSON.stringify(actual) === JSON.stringify(expected)) {
        console.log(`ok   ${label}`);
        return;
    }
    failures += 1;
    console.log(`FAIL ${label}: got ${JSON.stringify(actual)}, want ${JSON.stringify(expected)}`);
};

// BE ak-0m23 (Overseer D3), exact contract shape: employer share unrecorded →
// net / netProfit / unAccountedProfit / invested all null + employerMissing: true;
// the deposit row has employerAmount null and amount null.
const employerMissing = {
    net: null, netProfit: null, unAccountedProfit: null, invested: null, employerMissing: true,
    deposits: [
        {date: "2024-04-01", amount: null, employeeAmount: 1800, employerAmount: null, description: "Apr", buyId: "a"},
        {date: "2024-05-01", amount: 3600, employeeAmount: 1800, employerAmount: 1800, description: "May", buyId: "b"},
    ],
    transactions: [{date: "2024-04", description: "Apr", amount: null, interest: null}],
};
const v = readEpgSummary(employerMissing, "epf");
check("employerMissing → value unknown", v.currentValue, null);
check("employerMissing → change unknown", v.change, null);
check("employerMissing → flag carried", v.employerMissing, true);
check("employerMissing alone is not an unpriced holding", v.unpricedCount, 0);
check("employerMissing → not 'empty'", v.empty, false);
check("null invested stays null (review M1), never 0", v.invested, null);
check("flag even without net keys is unknown, not empty", readEpgSummary({employerMissing: true}, "epf").currentValue, null);
check("flag without invested key → cost unknown", readEpgSummary({employerMissing: true}, "epf").invested, null);
check("legacy unpriced payload without invested key → 0 (unchanged)", readEpgSummary({net: null, netProfit: null}, "epf").invested, 0);
check("explicit invested: null → unknown", readEpgSummary({net: null, netProfit: null, invested: null}, "ppf").invested, null);

// Both a missing rate and a missing employer share: still counts the rate.
const both = readEpgSummary({...employerMissing, rateMissing: true}, "epf");
check("rate + employer → unpricedCount 1", both.unpricedCount, 1);
check("rate + employer → flag kept", both.employerMissing, true);

// Unchanged paths.
check("EPF {} still empty", readEpgSummary({}, "epf").empty, true);
check("EPF {} flag false", readEpgSummary({}, "epf").employerMissing, false);
const priced = readEpgSummary({net: 500000, netProfit: 50000, invested: 450000}, "epf");
check("priced EPF value", priced.currentValue, 500000);
check("priced EPF flag false", priced.employerMissing, false);
check("rate-missing EPF keeps old count 1", readEpgSummary({net: null, netProfit: null}, "epf").unpricedCount, 1);

// Totals: partial, and the note says why.
const mf = {totalValue: 100000, currentValue: 120000, changeAmount: 20000, changePercent: 20};
const totals = computePortfolioTotals({mf, epf: employerMissing});
check("totals partial with employerMissing EPF", totals.partial, true);
check("totals carry employerShareMissing", totals.employerShareMissing, true);
check("totals: no unpriced holdings from EPF", totals.unpricedHoldings, 0);
check("totals lower bound = MF only", totals.currentValue, 120000);
check("totals profit unknown", totals.profit, null);
check("totals invested = MF cost only (EPF unknown, not 0)", totals.invested, 100000);
check("totals investedPartial when an EPG cost is null", totals.investedPartial, true);
check("partial note: employer only", partialNote(totals), EMPLOYER_SHARE_NOTE);
check("partial note: both", partialNote({unpricedHoldings: 2, employerShareMissing: true}), `${unpricedNote(2)}; ${EMPLOYER_SHARE_NOTE}`);
check("partial note: unpriced only (unchanged)", partialNote({unpricedHoldings: 1, employerShareMissing: false}), unpricedNote(1));
check("partial note: neither (old fallback)", partialNote({unpricedHoldings: 0, employerShareMissing: false}), unpricedNote(0));
const clean = computePortfolioTotals({mf, epf: {net: 1000, netProfit: 100}});
check("clean totals: flag false", clean.employerShareMissing, false);
check("clean totals: not partial", clean.partial, false);
check("clean totals: invested not partial", clean.investedPartial, false);
// Gold unpriced keeps its known BE cost (unchanged): invested known, value unknown.
const goldUnpriced = computePortfolioTotals({gold: {net: null, netProfit: null, unpricedCount: 2, rateMissing: true, invested: 5000}});
check("unpriced gold cost still counted", goldUnpriced.invested, 5000);
check("unpriced gold: invested not partial", goldUnpriced.investedPartial, false);

// Hero + copy.
const hero = deriveHero("epf", employerMissing as unknown as EPGResponse);
check("hero value unknown", hero.currentValue, null);
check("hero flag", hero.employerMissing, true);
check("hero invested unknown (null), not ₹0", hero.invested, null);
check("hero priced flag false", deriveHero("epf", {net: 1000, netProfit: 100, deposits: [], transactions: [], unAccountedProfit: 0}).employerMissing, false);
check("hero note says employer share", epgUnknownNote("epf", 0, true), "EPF employer share not recorded for some contributions; balance and interest unknown");
check("hero note rate (unchanged)", epgUnknownNote("epf", 1), "EPF interest rate unavailable for a month; balance and interest unknown");
check("PPF ignores the flag", epgUnknownNote("ppf", 1, true), "PPF interest rate unavailable for a month; balance and interest unknown");
check("card title", epgUnknownTitle("epf", 0, true), "EPF employer share not recorded");
check("card short note", epgUnknownShort("epf", true), "employer share not recorded");
check("card short note rate (unchanged)", epgUnknownShort("gold", false), "rate unavailable");
check("row title", epgRowUnknownTitle("epf", true), "Employer share not recorded; balance and interest unknown");
check("row title rate (unchanged)", epgRowUnknownTitle("epf"), "Interest rate unavailable for this month");

// interestRow credits are not contributions.
const deposits = [
    {date: "2024-04-01", amount: 3600},
    {date: "2025-03-31", amount: 12000, description: "Interest Updated upto 31/03/2025", interestRow: true},
    {date: "2025-04-01", amount: 3600, interestRow: false},
];
check("countContributions skips interestRow", countContributions(deposits), 2);
check("countContributions non-array → 0", countContributions(undefined), 0);
check("countContributions legacy rows (no flag)", countContributions([{date: "x"}, {date: "y"}]), 2);

// Statics: the wiring.
const epgPage = readFileSync("src/components/EPGHomeComponent/EPGHome.tsx", "utf8");
check("EPGHome Invested metric shows — when cost unknown", /hero\.invested === null\s*\?\s*\{label: "Invested", value: "—"/.test(epgPage), true);
const land = readFileSync("src/pages/Investments/InvestmentsLanding.tsx", "utf8");
check("landing: no raw formatCompact(c.invested)", /₹\{formatCompact\(c\.invested\)\}/.test(land), false);
check("landing hero invested marks ≥ when partial", land.includes('portfolioTotals.investedPartial ? "≥ " : ""'), true);
check("home invested marks ≥ when partial", readFileSync("src/pages/Home/Home.tsx", "utf8").includes('Invested {portfolioTotals.investedPartial ? "≥ " : ""}'), true);
const wd = readFileSync("src/pages/WealthDigest/WealthDigest.tsx", "utf8");
check("WD invested marks ≥ when partial", wd.includes('Invested {totals.investedPartial ? "≥ " : ""}'), true);
check("WD title says at least when partial", wd.includes('invested ${totals.investedPartial ? "at least " : ""}'), true);
const page = readFileSync("src/components/EPGHomeComponent/EPGHome.tsx", "utf8");
check("EPGHome depositCount uses countContributions", page.includes("depositCount: countContributions(deposits)"), true);
check("EPGHome hero note passes the flag", page.includes("epgUnknownNote(assetKey, hero.unpricedCount, hero.employerMissing)"), true);
check("EPGHome row titles pass the flag (3×)", page.split("epgRowUnknownTitle(assetKey, hero.employerMissing)").length - 1, 3);
const landing = readFileSync("src/pages/Investments/InvestmentsLanding.tsx", "utf8");
check("landing EPG count uses countContributions", landing.includes("const count = countContributions(s.deposits);"), true);
check("landing card short note", landing.includes("{epgUnknownShort(c.key as EpgAssetKey, hero.employerMissing)} · invested"), true);
for (const f of ["src/pages/Home/Home.tsx", "src/pages/Investments/InvestmentsLanding.tsx", "src/pages/WealthDigest/WealthDigest.tsx"]) {
    const src = readFileSync(f, "utf8");
    check(`${f}: partial notes use partialNote`, src.includes("unpricedNote(portfolioTotals.unpricedHoldings)"), false);
    check(`${f}: partialNote present`, src.includes("partialNote(portfolioTotals)"), true);
}

if (failures) {
    console.log(`\n${failures} FAILED`);
    process.exit(1);
}
console.log("\nall ok");
