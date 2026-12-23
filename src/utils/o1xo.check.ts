// Checks for ak-o1xo (utils/kiteMargins.ts + utils/holdingTransactions.ts). No test runner:
//   npx esbuild src/utils/o1xo.check.ts --bundle --platform=node --format=esm \
//     --outfile=/tmp/o1xo.check.mjs && node /tmp/o1xo.check.mjs
// Synthetic values only.
import {kiteAvailableFunds, unwrapKiteMargins} from "./kiteMargins.ts";
import {TRANSACTIONS_TEXT, transactionsTabState} from "./holdingTransactions.ts";

let failures = 0;
const check = (label: string, actual: unknown, expected: unknown): void => {
    if (JSON.stringify(actual) === JSON.stringify(expected)) {
        console.log(`ok   ${label}`);
        return;
    }
    failures += 1;
    console.log(`FAIL ${label}: got ${JSON.stringify(actual)}, want ${JSON.stringify(expected)}`);
};

// ── margins: the BE wraps in {margins}; readers use .equity.net ──
const equity = {available: {live_balance: 10}, enabled: true, net: 1234.5, utilised: {debits: 7}};
const wrapped = {margins: {equity, commodity: {net: 0}}};
check("wrapped BE shape → equity.net readable", unwrapKiteMargins(wrapped).equity?.net, 1234.5);
check("wrapped → commodity kept", unwrapKiteMargins(wrapped).commodity?.net, 0);
check("bare shape still works", unwrapKiteMargins({equity}).equity?.net, 1234.5);
check("net still readable after unwrap", unwrapKiteMargins(wrapped).equity?.net ?? null, 1234.5);
check("landing read (equity.available.live_balance)", unwrapKiteMargins(wrapped).equity?.available?.live_balance ?? null, 10);
check("garbage → {} (tiles show —)", [unwrapKiteMargins(null), unwrapKiteMargins("x"), unwrapKiteMargins({margins: []})],
    [{}, {}, {margins: []}]);

// ── Transactions tab ──
const st = (rowCount: number, loading: boolean, error: boolean, buyId: unknown, isStocks = true) =>
    transactionsTabState({rowCount, loading, error, buyId, isStocks});
check("rows win", st(3, true, true, "CUSTOM-ab12"), "rows");
check("failed fetch → error (not an empty table)", st(0, false, true, "B1"), "error");
check("loading", st(0, true, false, "B1"), "loading");
check("Kite-synced lot with no rows → explained", st(0, false, false, "CUSTOM-ab12"), "empty-kite");
check("statement lot with no rows → plain empty", st(0, false, false, "B1"), "empty");
check("numeric buyId → plain empty", st(0, false, false, 42), "empty");
check("review m1: CUSTOM- id outside Stocks → plain empty (no Kite label)", st(0, false, false, "CUSTOM-ab12", false), "empty");
check("kite copy", TRANSACTIONS_TEXT["empty-kite"], "Synced from Kite — no trade history recorded.");

// ── ak-71dv slice 3 (L8): one "Available funds" field everywhere ──
check("available funds = live_balance (not net)", kiteAvailableFunds(equity), 10);
check("falls back to cash", kiteAvailableFunds({available: {cash: 55.5}, net: 999}), 55.5);
check("live_balance 0 is a real 0, not a fallback", kiteAvailableFunds({available: {live_balance: 0, cash: 40}}), 0);
check("net alone is not read", kiteAvailableFunds({net: 999}), null);
check("missing / non-finite -> null", [kiteAvailableFunds(undefined), kiteAvailableFunds({available: {live_balance: NaN}})], [null, null]);

if (failures > 0) {
    console.log(`\n${failures} o1xo check(s) FAILED`);
    process.exit(1);
}
console.log("\nAll o1xo checks passed");
