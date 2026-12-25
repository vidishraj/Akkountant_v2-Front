// ak-gatr (BE ak-9g5b): unknown-cost sales are listed, never shown as 0. SYNTHETIC data only.
//   npx esbuild src/utils/unknownCostSells.check.ts --bundle --platform=node --format=esm \
//     --outfile=node_modules/.cache/unknownCostSells.check.mjs && node node_modules/.cache/unknownCostSells.check.mjs
import {readFileSync} from "node:fs";
import type {RealizedPnLResponse} from "./interfaces";
import {costSaveError, noRealizedSales, parseCost, unknownCostCount, unknownCostNote, unknownCostTrades} from "./unknownCostSells";

let failures = 0;
const check = (label: string, ok: boolean): void => {
    console.log(`${ok ? "ok  " : "FAIL"} ${label}`);
    if (!ok) failures += 1;
};
const read = (p: string): string => readFileSync(p, "utf8");
const base: RealizedPnLResponse = {totalRealizedProfit: 0, totalRealizedLoss: 0, netRealizedPnL: 0, tradeCount: 0, trades: []};
const sale = {sellID: 7, symbol: "TESTCO", buyID: null, sellDate: "2026-06-01", quantity: 10, sellPrice: 120.5, buyPrice: null, profit: null};

// Parsing the read
const allUnknown = {...base, unknownCostTrades: [sale], unknownCostCount: 1} as RealizedPnLResponse;
check("unknown sales are read", unknownCostTrades(allUnknown).length === 1 && unknownCostTrades(allUnknown)[0].symbol === "TESTCO");
check("unknown sale keeps cost and P&L null (never 0)", unknownCostTrades(allUnknown)[0].buyPrice === null && unknownCostTrades(allUnknown)[0].profit === null);
check("malformed rows are skipped", unknownCostTrades({...base, unknownCostTrades: [{symbol: "X"}, null, sale]} as unknown as RealizedPnLResponse).length === 1);
check("older server (no keys) means none", unknownCostTrades(base).length === 0 && unknownCostCount(base) === 0);
check("count prefers the server count", unknownCostCount({...base, unknownCostTrades: [sale], unknownCostCount: 5} as RealizedPnLResponse) === 5);
check("count falls back to the list length", unknownCostCount({...base, unknownCostTrades: [sale, {...sale, sellID: 8}]} as RealizedPnLResponse) === 2);

// Empty state: only when there is nothing known AND nothing unknown
check("all-unknown is NOT 'no trades'", noRealizedSales(allUnknown) === false);
check("truly empty is 'no trades'", noRealizedSales(base) === true);

// Cost input
check("cost 152.25 ok", (() => { const r = parseCost(" 152.25 "); return r.ok && r.value === 152.25; })());
check("cost 0 refused", !parseCost("0").ok && !parseCost("0.00").ok);
check("cost with 3 decimals refused", !parseCost("10.123").ok);
check("negative / text / blank refused", !parseCost("-5").ok && !parseCost("abc").ok && !parseCost("").ok);
check("409 message", /already has a cost/.test(costSaveError(409)) && /already has a cost/.test(costSaveError(undefined, "COST_ALREADY_KNOWN")));
check("404 message", /wasn't found/.test(costSaveError(404)));
check("note", unknownCostNote(0) === "" && unknownCostNote(1) === "1 sale with unknown cost not included" && unknownCostNote(3).startsWith("3 sales"));

// Wiring
const panel = read("src/components/MSNHome/RealizedPnL.tsx");
check("panel: empty state uses noRealizedSales, not tradeCount alone", /if \(noRealizedSales\(data\)\)/.test(panel) && !/if \(data\.tradeCount === 0\) \{\s*return \(\s*<div className=\{style\.emptyPanel\}>/.test(panel));
check("panel: unknown section shown with and without known trades", (panel.match(/\{unknownSection\}/g) || []).length === 2);
check("panel: footer notes the excluded sales", /unknownCostNote\(unknownCount\)/.test(panel));
const sec = read("src/components/MSNHome/UnknownCostSells.tsx");
check("section: says 'Cost unknown', never formats a null cost", /Cost unknown · P&amp;L —/.test(sec) && !/formatCurrency\(sale\.buyPrice/.test(sec) && !/sale\.profit/.test(sec));
check("section: saves via setSellCost then reloads", /await setSellCost\(sale\.sellID, parsed\.value\)/.test(sec) && /await onSaved\(\)/.test(sec));
check("section: save disabled while saving (no double submit)", /disabled=\{saving\}/.test(sec) && /if \(saving\) return;/.test(sec));
const svc = read("src/services/investmentService.ts");
check("service: PUT stocks/sells/<id>/cost {buyPrice}", /axios\.put\(`stocks\/sells\/\$\{encodeURIComponent\(String\(sellID\)\)\}\/cost`, \{buyPrice\}\)/.test(svc));
check("hero tile notes excluded sales", /title: unknownCostNote\(unknown\)/.test(read("src/components/MSNHome/MSNHome.tsx")));

if (failures > 0) {
    console.log(`\n${failures} failure(s)`);
    process.exit(1);
}
console.log("\nall unknownCostSells checks passed");
