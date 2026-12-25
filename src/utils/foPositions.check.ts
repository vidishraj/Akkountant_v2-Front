// Checks for utils/foPositions.ts (ak-mawy, FE pair for BE ak-qo35). Synthetic data only.
//   npx esbuild src/utils/foPositions.check.ts --bundle --platform=node --format=esm \
//     --outfile=node_modules/.cache/foPositions.check.mjs && node node_modules/.cache/foPositions.check.mjs
import {readFileSync} from "node:fs";
import {FO_EXPIRED_NOTE, FO_PNL_LABEL, hasExpired, hasRealisedSplit, showTotal, openContracts, openTotals, realisedContracts, realisedQty} from "./foPositions.ts";
import type {FOContract, FOSummaryResponse} from "./interfaces.ts";

let failures = 0;
const check = (label: string, actual: unknown, expected: unknown): void => {
    if (JSON.stringify(actual) === JSON.stringify(expected)) {
        console.log(`ok   ${label}`);
        return;
    }
    failures += 1;
    console.log(`FAIL ${label}: got ${JSON.stringify(actual)}, want ${JSON.stringify(expected)}`);
};

const base = (sym: string, extra: Partial<FOContract>): FOContract => ({
    symbol: sym, underlying: "SAMPLEIDX", expiry_date: "2026-12-31", strike_price: 100, option_type: "CE",
    buy_qty: 50, sell_qty: 0, buy_value: 1000, sell_value: 0, pnl: 0, ...extra,
});

// ak-qo35 shapes (BE contract, 4e8cfd9).
const untouchedOpen = base("OPEN1", {closed_qty: 0, expired_qty: 0, open_qty: 50, position: "long", open_cost: 1000, status: "open", mtm: null, pnl: 0});
const partlyClosed = base("PART1", {closed_qty: 25, expired_qty: 0, open_qty: 25, position: "long", open_cost: 500, status: "open", mtm: null, pnl: 120});
const closed = base("CLOSED1", {closed_qty: 50, expired_qty: 0, open_qty: 0, position: "flat", open_cost: 0, status: "closed", mtm: null, pnl: -300});
const expired = base("EXP1", {closed_qty: 0, expired_qty: 50, open_qty: 0, position: "flat", open_cost: 0, status: "expired", mtm: null, pnl: -1000});
const shortOpen = base("SHORT1", {option_type: "PE", buy_qty: 0, sell_qty: 75, closed_qty: 0, expired_qty: 0, open_qty: 75, position: "short", open_cost: 900, status: "open", mtm: null, pnl: 0});
const legacy = base("OLD1", {pnl: 450});

check("split detected on new BE", hasRealisedSplit(untouchedOpen), true);
check("no split on older BE", hasRealisedSplit(legacy), false);
check("realised qty partly closed", realisedQty(partlyClosed), 25);
check("realised qty expired", realisedQty(expired), 50);
check("realised qty untouched open", realisedQty(untouchedOpen), 0);
check("realised qty older BE", realisedQty(legacy), null);
check("string quantities coerced", realisedQty(base("S", {closed_qty: "10" as unknown as number, expired_qty: "5" as unknown as number})), 15);

const all = [untouchedOpen, partlyClosed, closed, expired, shortOpen];
check("P&L list drops untouched open legs (no ₹0 rows)",
    realisedContracts(all).map((c) => c.symbol), ["PART1", "CLOSED1", "EXP1"]);
check("P&L list keeps a partly closed lot", realisedContracts([partlyClosed]).length, 1);
check("P&L list keeps every contract on an older BE", realisedContracts([legacy]).map((c) => c.symbol), ["OLD1"]);
check("P&L list null-safe", realisedContracts(null), []);

const summary = (extra: Partial<FOSummaryResponse>): FOSummaryResponse => ({
    totalContracts: 5, netPnL: -1180, totalPremiumPaid: 5000, totalPremiumReceived: 3000,
    profitableContracts: 1, losingContracts: 2, tradeCount: 9, contracts: all, ...extra,
});
const withOpen = summary({openContracts: [untouchedOpen, partlyClosed, shortOpen], openContractCount: 3, openLongCost: 1500, openShortPremium: 900, expirySettlement: "zero"});
check("open list from openContracts[]", openContracts(withOpen).map((c) => c.symbol), ["OPEN1", "PART1", "SHORT1"]);
check("partly closed lot in both lists",
    realisedContracts(withOpen.contracts).some((c) => c.symbol === "PART1") && openContracts(withOpen).some((c) => c.symbol === "PART1"), true);
check("open list falls back to status=open rows", openContracts(summary({})).map((c) => c.symbol), ["OPEN1", "PART1", "SHORT1"]);
check("open list skips open_qty 0", openContracts(summary({openContracts: [base("Z", {status: "open", open_qty: 0})]})), []);
check("open list empty on older BE", openContracts(summary({contracts: [legacy]})), []);
check("open list null summary", openContracts(null), []);
check("open totals are the BE's", openTotals(withOpen, openContracts(withOpen)), {count: 3, longCost: 1500, shortPremium: 900});
check("open totals null when BE omits them", openTotals(summary({}), openContracts(summary({}))), {count: 3, longCost: null, shortPremium: null});

// Statics: the realised label on all three surfaces, and the list uses the filter.
const fo = readFileSync("src/components/MSNHome/FOSection.tsx", "utf8");
check("label text", FO_PNL_LABEL, "F&O realized P&L");
check("FOSection groups realised contracts only", /realisedContracts\(data\.contracts\)\.forEach/.test(fo), true);
check("FOSection footer realised label", /\{FO_PNL_LABEL\}\{" "\}/.test(fo), true);
check("FOSection open positions list", /openContracts\(data\)/.test(fo) && /at cost · not in realized P&amp;L/.test(fo), true);
check("FOSection open totals from BE", /openTotals\(data, open\)/.test(fo), true);
check("MSNHome tile realised label", /label: FO_PNL_LABEL/.test(readFileSync("src/components/MSNHome/MSNHome.tsx", "utf8")), true);
check("Landing card realised label", /\{FO_PNL_LABEL\}\{" "\}/.test(readFileSync("src/pages/Investments/InvestmentsLanding.tsx", "utf8")), true);

// Review m1/n1: expired note and zero-side hiding.
check("hasExpired: expired qty", hasExpired([base("EXP1", {closed_qty: 0, expired_qty: 50, open_qty: 0, status: "expired"})]), true);
check("hasExpired: closed only", hasExpired([base("CLS1", {closed_qty: 50, expired_qty: 0, open_qty: 0, status: "closed"})]), false);
check("hasExpired: older BE", hasExpired([base("OLD1", {})]), false);
check("expired note text", FO_EXPIRED_NOTE, "Expired positions are settled at ₹0.");
check("showTotal 0 hidden", showTotal(0), false);
check("showTotal null hidden", showTotal(null), false);
check("showTotal negative shown", showTotal(-1), true);
check("showTotal value shown", showTotal(1250), true);
check("FOSection expired note wired", /anyExpired && <span[^>]*>\{FO_EXPIRED_NOTE\}/.test(fo), true);
check("FOSection footer hides zero sides", (fo.match(/showTotal\(totals\./g) || []).length >= 4, true);

if (failures > 0) {
    console.log(`\n${failures} foPositions check(s) FAILED`);
    process.exit(1);
}
console.log("\nAll foPositions checks passed");
