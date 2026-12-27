// Money-math + load-gate checks for `utils/portfolioTotals.ts` (ak-s74k).
//
// The repo has no test runner, so this is a self-contained assertion script:
//     npm run check:portfolio
// Bundled with esbuild and executed by node; a non-zero exit means a broken
// invariant. Fixture values are synthetic.
import {
    computePortfolioTotals,
    readEpgSummary,
    readMsnSummary,
    staleNote,
    rowStaleNote,
    unpricedNote,
    initialSummaryStatus,
    portfolioTotalsIfReady,
    statusOnFetchError,
    statusOnFetchStart,
    statusOnInvalidate,
    summariesReadiness,
    summariesStale,
    SummaryStatusMap,
    assetHeroGate,
} from "./portfolioTotals.ts";
import {deriveHero} from "./epgHero.ts";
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

const round2 = (n: number): number => Math.round(n * 100) / 100;

// MSNContext's initial (unfetched) summaries — the shape that produced ₹0.
const zeroMsn = {totalValue: 0, currentValue: 0, changePercent: 0, changeAmount: 0, count: 0, marketStatus: false};
const zeroEpg = {deposits: [], net: 0, netProfit: 0, transactions: [], unAccountedProfit: undefined};
const coldSummaries = {mf: zeroMsn, stocks: zeroMsn, nps: zeroMsn, epf: zeroEpg, gold: zeroEpg, ppf: zeroEpg};

// Loaded summaries. MSN fields arrive as decimal strings on the wire; Gold has
// no unAccountedProfit; PF.net arrives as an int.
const loadedSummaries = {
    stocks: {totalValue: "1000.00", currentValue: "1200.50", changeAmount: "200.50"},
    mf: {totalValue: "500.00", currentValue: "450.00", changeAmount: "-50.00"},
    nps: {totalValue: "100.00", currentValue: "110.00", changeAmount: "10.00"},
    epf: {net: "300.00", netProfit: "30.00", unAccountedProfit: "5.00"},
    gold: {net: "200.00", netProfit: "20.00"},
    ppf: {net: 400, netProfit: "40.00", unAccountedProfit: "4.00"},
};

const allLoaded: SummaryStatusMap = {mf: "loaded", stocks: "loaded", nps: "loaded", epf: "loaded", ppf: "loaded", gold: "loaded"};

// ── readiness ────────────────────────────────────────────────────────────
check("cold load: initial status is loading, not ready", summariesReadiness(initialSummaryStatus), "loading");
check("all six loaded → ready", summariesReadiness(allLoaded), "ready");
check("five loaded + one loading → loading", summariesReadiness({...allLoaded, gold: "loading"}), "loading");
check("five loaded + one idle → loading", summariesReadiness({...allLoaded, ppf: "idle"}), "loading");
check("any error → error", summariesReadiness({...allLoaded, nps: "error"}), "error");
check("error beats loading", summariesReadiness({...allLoaded, nps: "error", mf: "loading"}), "error");

// ── status transitions ───────────────────────────────────────────────────
check("start from idle → loading", statusOnFetchStart("idle"), "loading");
check("start from error → loading", statusOnFetchStart("error"), "loading");
check("refresh of loaded data stays loaded", statusOnFetchStart("loaded"), "loaded");
check("refresh of stale data stays stale until it succeeds", statusOnFetchStart("stale"), "stale");
check("first-load failure → error", statusOnFetchError("loading"), "error");
check("refresh failure keeps data but marks it stale", statusOnFetchError("loaded"), "stale");
check("repeat refresh failure stays stale", statusOnFetchError("stale"), "stale");
// ak-93a3 (4wg4 m1): after delete-all the on-screen totals are known wrong.
{
    const afterDelete = () => statusOnFetchStart(statusOnInvalidate());
    check("delete-all: refetch shows loading, not the deleted totals", assetHeroGate(afterDelete()), "loading");
    check("delete-all: a failed refetch is the hero error, not stale", assetHeroGate(statusOnFetchError(afterDelete())), "error");
    check("delete-all: a good refetch is ready", assetHeroGate("loaded"), "ready");
    check("without invalidate the same failure would stay stale (ready)", assetHeroGate(statusOnFetchError(statusOnFetchStart("loaded"))), "ready");
}
check("stale counts as ready (complete, possibly old)", summariesReadiness({...allLoaded, epf: "stale"}), "ready");
check("stale is flagged", summariesStale({...allLoaded, epf: "stale"}), true);
check("all fresh is not stale", summariesStale(allLoaded), false);

// ── the gate (ak-s74k core) ──────────────────────────────────────────────
check("cold /home: zero initial summaries + initial status → null ('—'), not ₹0",
    portfolioTotalsIfReady(initialSummaryStatus, coldSummaries), null);
check("partial load (3 of 6) → null, never a partial sum",
    portfolioTotalsIfReady({...initialSummaryStatus, stocks: "loaded", mf: "loaded", nps: "loaded"}, loadedSummaries), null);
check("one asset errored → null",
    portfolioTotalsIfReady({...allLoaded, epf: "error"}, loadedSummaries), null);

// ── the sum (formula preserved from Home / WealthDigest) ─────────────────
// invested: 1000 + 500 + 100 (MSN totalValue)
//         + (300 − 30) EPF + (200 − 20) Gold + (400 − (40 − 4)) PPF
//         = 1600 + 270 + 180 + 364 = 2414
// current:  1200.5 + 450 + 110 + 300 + 200 + (400 + 4) = 2664.5
// profit:   200.5 − 50 + 10 + 30 + 20 + 40 = 250.5
const t = portfolioTotalsIfReady(allLoaded, loadedSummaries);
check("ready → totals present", t !== null, true);
check("invested", round2(t!.invested), 2414);
check("currentValue", round2(t!.currentValue), 2664.5);
check("profit (lifetime P&L)", round2(t!.profit ?? NaN), 250.5);
check("profitPct", round2(t!.profitPct ?? NaN), round2((250.5 / 2414) * 100));
check("fully priced → not partial", [t!.partial, t!.unpricedHoldings], [false, 0]);

// An asset that genuinely has nothing (loaded, zero) contributes nothing.
const withEmptyNps = {...loadedSummaries, nps: {totalValue: "0.00", currentValue: "0.00", changeAmount: "0.00"}};
const t2 = computePortfolioTotals(withEmptyNps);
check("loaded-but-empty MSN asset is skipped (invested)", round2(t2.invested), 2314);
check("loaded-but-empty MSN asset is skipped (current)", round2(t2.currentValue), 2554.5);

const t3 = computePortfolioTotals({...loadedSummaries, gold: {net: 0, netProfit: 0}});
check("loaded-but-empty EPG asset is skipped", round2(t3.currentValue), 2464.5);

check("zero invested → 0% (no divide-by-zero)", computePortfolioTotals(coldSummaries).profitPct, 0);

// ── ak-rrrr: unpriced holdings are UNKNOWN, never ₹0 (BE ak-0qi7) ──────────
const unpricedStocks = {totalValue: "1000", currentValue: null, changeAmount: null, changePercent: null, unpricedCount: 2, staleCount: 1, priceAsOf: "2026-12-03T10:00:00Z"};
const v = readMsnSummary(unpricedStocks);
check("null currentValue stays null (not 0)", v.currentValue, null);
check("null change / changePct stay null", [v.change, v.changePct], [null, null]);
check("invested is still the full amount", v.invested, 1000);
check("counts + asOf read", [v.unpricedCount, v.staleCount, v.priceAsOf], [2, 1, "2026-12-03T10:00:00Z"]);
check("empty type (invested 0) is 0, not unknown", readMsnSummary({totalValue: 0, currentValue: null}).currentValue, 0);
check("string numbers parse", readMsnSummary({totalValue: "100", currentValue: "120.5", changeAmount: "20.5", changePercent: "20.5"}).currentValue, 120.5);
const tp = computePortfolioTotals({...loadedSummaries, stocks: unpricedStocks});
check("partial: flagged", tp.partial, true);
check("partial: profit + % are unknown (never computed over a 0)", [tp.profit, tp.profitPct], [null, null]);
check("partial: currentValue is the priced lower bound (stocks excluded, not added as 0)", round2(tp.currentValue), round2(2664.5 - 1200.5));
check("partial: invested still counts the unpriced type", round2(tp.invested), 2414);
check("partial: unpriced + stale holdings counted", [tp.unpricedHoldings, tp.staleHoldings], [2, 1]);
const staleOnly = computePortfolioTotals({...loadedSummaries, mf: {totalValue: 500, currentValue: 450, changeAmount: -50, changePercent: -10, unpricedCount: 0, staleCount: 3, priceAsOf: "2026-12-02T09:00:00Z"}});
check("stale-only type: priced, not partial, stale counted", [staleOnly.partial, staleOnly.staleHoldings, staleOnly.priceAsOf], [false, 3, "2026-12-02T09:00:00Z"]);
check("oldest asOf wins", computePortfolioTotals({...loadedSummaries,
    mf: {totalValue: 500, currentValue: 450, staleCount: 1, priceAsOf: "2026-12-02T09:00:00Z"},
    nps: {totalValue: 100, currentValue: 110, staleCount: 1, priceAsOf: "2026-11-30T09:00:00Z"}}).priceAsOf, "2026-11-30T09:00:00Z");
check("unpriced note singular/plural", [unpricedNote(1), unpricedNote(3)], ["price unavailable for 1 holding", "price unavailable for 3 holdings"]);
check("unpriced note without a count", unpricedNote(0), "price unavailable for some holdings");
check("stale note (IST time)", staleNote("2026-12-03T10:00:00Z"), "prices as of 3 Dec, 15:30");
check("stale note (date only)", staleNote("2026-12-03"), "prices as of 3 Dec");
check("stale note without a time", staleNote(null), "prices may be stale");
// ak-j4wt: an old stored NAV says so after the as-of date (null-safe).
check("row note, not old = the stale note", rowStaleNote({priceAsOf: "2026-12-03", priceOld: false}), "prices as of 3 Dec");
check("row note, old price", rowStaleNote({priceAsOf: "2026-10-01", priceOld: true}), "prices as of 1 Oct · old price (over 30 days)");
check("row note, old price with no date", rowStaleNote({priceAsOf: null, priceOld: true}), "prices may be stale · old price (over 30 days)");

// ak-4wg4: an asset page shows its numbers only once its summary has data.
check("hero gate: idle → loading (seeded zeros hidden)", assetHeroGate("idle"), "loading");
check("hero gate: loading → loading", assetHeroGate("loading"), "loading");
check("hero gate: loaded → ready", assetHeroGate("loaded"), "ready");
check("hero gate: stale → ready (keeps last numbers)", assetHeroGate("stale"), "ready");
check("hero gate: error (nothing loaded) → error", assetHeroGate("error"), "error");
check("hero gate: undefined → loading", assetHeroGate(undefined), "loading");

// ── ak-rtwd (BE ak-z5md): gold with a missing rate ──────────────────────────
// Shape as GoldService.fetchComplete sends it: net/netProfit null together,
// unpricedCount > 0, rateMissing true, `invested` (cost) never null.
const unpricedGold = {net: null, netProfit: null, invested: "150.00", unpricedCount: 2, rateMissing: true, deposits: [{}, {}, {}]};
const g = readEpgSummary(unpricedGold, "gold");
check("unpriced gold: value / change unknown, never 0", [g.currentValue, g.change, g.changePct], [null, null, null]);
check("unpriced gold: cost from BE invested", g.invested, 150);
check("unpriced gold: holdings count", g.unpricedCount, 2);
const tG = computePortfolioTotals({...loadedSummaries, gold: unpricedGold});
const tBase = computePortfolioTotals(loadedSummaries);
check("unpriced gold → totals partial", tG.partial, true);
check("unpriced gold → its value is EXCLUDED (lower bound)", round2(tG.currentValue), round2(tBase.currentValue - 200));
check("unpriced gold → its COST is kept in invested", round2(tG.invested), round2(tBase.invested - (200 - 20) + 150));
check("unpriced gold → P&L unknown", [tG.profit, tG.profitPct], [null, null]);
check("unpriced gold → holdings counted for the note", tG.unpricedHoldings, 2);
check("old behaviour gone: gold did NOT drop out of invested", tG.invested > tBase.invested - 180, true);

// Only the flags (or a present-but-null value) mean unknown.
check("rateMissing alone → unknown", readEpgSummary({net: "200.00", netProfit: "20.00", rateMissing: true, invested: 180}, "gold").currentValue, null);
check("null netProfit with a net → unknown", readEpgSummary({net: "200.00", netProfit: null}, "gold").currentValue, null);
check("non-finite net → unknown", readEpgSummary({net: "abc", netProfit: "1"}, "epf").currentValue, null);
check("EPF with no deposits ({}) is empty, not unknown", [readEpgSummary({}, "epf").empty, readEpgSummary({}, "epf").currentValue], [true, 0]);
check("empty EPF does not make totals partial", computePortfolioTotals({...loadedSummaries, epf: {}}).partial, false);
check("priced gold unchanged (net − netProfit)", [readEpgSummary({net: "200.00", netProfit: "20.00", unpricedCount: 0, rateMissing: false, invested: "180.00"}, "gold").invested,
    readEpgSummary({net: "200.00", netProfit: "20.00"}, "gold").currentValue], [180, 200]);
// ak-zzgf: at a loss the BE rounds net and netProfit down separately, so
// net − netProfit is 0.01 off the real cost. Priced gold uses BE invested.
// (synthetic: cost 180.00, profit -10.005; ROUND_DOWN truncates toward zero:
// net 169.995 → 169.99, netProfit → -10.00, so net − netProfit = 179.99)
const lossGold = {net: "169.99", netProfit: "-10.00", unpricedCount: 0, rateMissing: false, invested: "180.00"};
check("zzgf: priced gold cost = BE invested, not net − netProfit", readEpgSummary(lossGold, "gold").invested, 180);
check("zzgf: hero uses the same BE cost", deriveHero("gold", lossGold as unknown as EPGResponse).invested, 180);
check("zzgf: payload without invested falls back to net − netProfit", readEpgSummary({net: "200.00", netProfit: "20.00"}, "gold").invested, 180);
check("zzgf: EPF still net − netProfit (BE invested ignored)", readEpgSummary({net: "200.00", netProfit: "20.00", invested: "999"}, "epf").invested, 180);
check("PPF keeps unaccounted interest", [readEpgSummary(loadedSummaries.ppf, "ppf").currentValue, readEpgSummary(loadedSummaries.ppf, "ppf").invested], [404, 364]);
check("older unpriced payload without invested → cost 0, still partial", [readEpgSummary({net: null, netProfit: null, unpricedCount: 1}, "gold").invested,
    computePortfolioTotals({...loadedSummaries, gold: {net: null, netProfit: null, unpricedCount: 1}}).partial], [0, true]);

// Shared hero (EPGHome + Investments landing card).
const hG = deriveHero("gold", unpricedGold as unknown as EPGResponse);
check("hero: unpriced gold value/profit/return unknown, cost known", [hG.currentValue, hG.profit, hG.changePercent, hG.invested, hG.unpricedCount, hG.hasData], [null, null, null, 150, 2, true]);
const hP = deriveHero("gold", {net: "200.00", netProfit: "20.00"} as unknown as EPGResponse);
check("hero: priced gold unchanged", [hP.currentValue, hP.invested, hP.profit, round2(hP.changePercent ?? 0)], [200, 180, 20, 11.11]);

{
    const fsMod = await import("node:fs");
    const list = fsMod.readFileSync("src/components/MSNHome/MSNList.tsx", "utf8");
    const det = fsMod.readFileSync("src/components/MSNHome/MSNDetails.tsx", "utf8");
    check("ak-j4wt: holdings row chip says 'old price' and its hint uses rowStaleNote",
        /\{staleInfo\.priceOld \? "old price" : "stale"\}/.test(list) && /title=\{rowStaleNote\(staleInfo\)\}/.test(list), true);
    check("ak-j4wt: detail chip text + hint use rowStaleNote", (det.match(/rowStaleNote\(rowStale\)/g) ?? []).length, 2);
}

if (failures > 0) {
    console.log(`\n${failures} check(s) failed`);
    process.exit(1);
}
console.log("\nall portfolio-total checks passed");
