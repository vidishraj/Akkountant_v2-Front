// Money-math + load-gate checks for `utils/portfolioTotals.ts` (ak-s74k).
//
// The repo has no test runner, so this is a self-contained assertion script:
//     npm run check:portfolio
// Bundled with esbuild and executed by node; a non-zero exit means a broken
// invariant. Fixture values are synthetic.
import {
    computePortfolioTotals,
    readMsnSummary,
    staleNote,
    unpricedNote,
    initialSummaryStatus,
    portfolioTotalsIfReady,
    statusOnFetchError,
    statusOnFetchStart,
    summariesReadiness,
    summariesStale,
    SummaryStatusMap,
    assetHeroGate,
} from "./portfolioTotals.ts";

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

// ak-4wg4: an asset page shows its numbers only once its summary has data.
check("hero gate: idle → loading (seeded zeros hidden)", assetHeroGate("idle"), "loading");
check("hero gate: loading → loading", assetHeroGate("loading"), "loading");
check("hero gate: loaded → ready", assetHeroGate("loaded"), "ready");
check("hero gate: stale → ready (keeps last numbers)", assetHeroGate("stale"), "ready");
check("hero gate: error (nothing loaded) → error", assetHeroGate("error"), "error");
check("hero gate: undefined → loading", assetHeroGate(undefined), "loading");

if (failures > 0) {
    console.log(`\n${failures} check(s) failed`);
    process.exit(1);
}
console.log("\nall portfolio-total checks passed");
