// Checks for ak-beju (ak-alg5 I1/I2/I3/I5). No test runner; run with:
//   npx esbuild src/utils/investmentsLoad.check.ts --bundle --platform=node \
//     --format=esm --outfile=node_modules/.cache/investmentsLoad.check.mjs \
//     && node node_modules/.cache/investmentsLoad.check.mjs
// All values are synthetic.
import {readFileSync} from "node:fs";
import {isSummaryPayload} from "./portfolioTotals.ts";
import {formatCurrency, formatQuantity, toUnits} from "./holdings.ts";

let failures = 0;
const check = (label: string, actual: unknown, expected: unknown): void => {
    if (JSON.stringify(actual) === JSON.stringify(expected)) {
        console.log(`ok   ${label}`);
        return;
    }
    failures += 1;
    console.log(`FAIL ${label}: got ${JSON.stringify(actual)}, want ${JSON.stringify(expected)}`);
};

// I1: a 200 body is a summary only with the field the BE always sends.
check("mf {} → not a summary", isSummaryPayload("mf", {}), false);
check("stocks {} → not a summary", isSummaryPayload("stocks", {}), false);
check("nps {} → not a summary", isSummaryPayload("nps", {}), false);
check("ppf {} → not a summary", isSummaryPayload("ppf", {}), false);
check("gold {} → not a summary", isSummaryPayload("gold", {}), false);
check("epf {} → legit (no deposits)", isSummaryPayload("epf", {}), true);
check("BE 200 validation error → not a summary", isSummaryPayload("mf", {error: "Validation Error"}), false);
check("epf error body → not a summary", isSummaryPayload("epf", {error: "x"}), false);
check("null → not a summary", isSummaryPayload("stocks", null), false);
check("string → not a summary", isSummaryPayload("stocks", "<html>"), false);
check("array → not a summary", isSummaryPayload("ppf", []), false);
check("real empty mf (explicit 0)", isSummaryPayload("mf", {totalValue: 0, currentValue: 0, changeAmount: 0}), true);
check("priced stocks", isSummaryPayload("stocks", {totalValue: 1000, currentValue: 1100}), true);
check("unpriced gold (net null) is a summary", isSummaryPayload("gold", {net: null, netProfit: null, unpricedCount: 1, invested: 500}), true);
check("ppf with net", isSummaryPayload("ppf", {net: 1500, netProfit: 100}), true);

// I2/I3: DECIMAL fields arrive as strings; coerced they render.
check("NAV string → number", toUnits("123.45000"), 123.45);
check("NAV string renders", formatCurrency(toUnits("123.45000")), (123.45).toLocaleString("en-IN", {minimumFractionDigits: 2, maximumFractionDigits: 2}));
check("raw string NAV was '—' (the bug)", formatCurrency("123.45000" as unknown as number), "—");
check("units string → number", formatQuantity(toUnits("10.50000")), formatQuantity(10.5));
check("null stays unknown", Number.isNaN(toUnits(null)), true);
check("empty stays unknown", Number.isNaN(toUnits("")), true);
check("number passes through", toUnits(7), 7);

// Statics: the wiring.
const ctx = readFileSync("src/contexts/MSNContext.tsx", "utf8");
check("MSN summary path checks the shape", /if \(!isSummaryPayload\(context as SummaryKey, response\.data\)\)/.test(ctx), true);
check("EPG summary path checks the shape", /response\.status === 200 && isSummaryPayload\(serviceType as SummaryKey, response\.data\)/.test(ctx), true);
const list = readFileSync("src/components/MSNHome/MSNList.tsx", "utf8");
for (const f of ["lastPrice = toUnits(info.lastPrice)", "pChange = toUnits(info.pChange)", "buyPrice = toUnits(stock.buyPrice)", "buyQuant = toUnits(stock.buyQuant)"]) {
    check(`MSNList: ${f}`, list.includes(f), true);
}
const details = readFileSync("src/components/MSNHome/MSNDetails.tsx", "utf8");
check("MSNDetails units coerced (3×)", details.split("formatQuantity(toUnits(details.buyQuant))").length - 1, 3);
check("MSNDetails no raw units", details.includes("formatQuantity(details.buyQuant)"), false);
const landing = readFileSync("src/pages/Investments/InvestmentsLanding.tsx", "utf8");
check("trades failure copy", landing.includes("Trades unavailable."), true);
check("trades failure has a Retry button", /Trades unavailable\.[\s\S]{0,500}onClick=\{\(\) => void refreshTrades\(false\)\}[\s\S]{0,200}Retry/.test(landing), true);
check("trades retry after failure", /!kiteState\.trades\.checked \|\| kiteState\.trades\.data === null/.test(landing), true);
check("trades count unknown on failure", landing.includes('tradesState.checked && tradesState.data !== null ? String(trades.length) : "—"'), true);
// ak-ervu: a 200 without the array is a failed load, never an empty day.
const kite = readFileSync("src/contexts/KiteContext.tsx", "utf8");
const body = (name: string) => kite.slice(kite.indexOf(`const ${name} = useCallback`), kite.indexOf("}, []);", kite.indexOf(`const ${name} = useCallback`)));
check("trades: missing array -> SET_TRADES_FAILED",
    /if \(!Array\.isArray\(res\?\.trades\)\) \{\s*dispatch\(\{type: 'SET_TRADES_FAILED'\}\);\s*return;\s*\}\s*dispatch\(\{type: 'SET_TRADES', payload: res\.trades\}\);/.test(body("refreshTrades")), true);
check("orders: missing array -> SET_ORDERS_FAILED",
    /if \(!Array\.isArray\(res\?\.orders\)\) \{\s*dispatch\(\{type: 'SET_ORDERS_FAILED'\}\);\s*return;\s*\}\s*dispatch\(\{type: 'SET_ORDERS', payload: res\.orders\}\);/.test(body("refreshOrders")), true);
check("no '?? []' / ': []' fallback left for trades or orders", /Array\.isArray\(res\?\.(trades|orders)\) \? res\.\1 : \[\]/.test(kite), false);
check("orders count unknown on failure", landing.includes('ordersState.checked && ordersState.data !== null ? String(orders.length) : "—"'), true);

if (failures) {
    console.log(`\n${failures} FAILED`);
    process.exit(1);
}
console.log("\nall ok");
