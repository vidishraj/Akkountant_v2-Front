// Checks for ak-owvz (FE pair for BE ak-9jnr): Stocks rows whose share count
// is unknown after a split/bonus, or whose quantity is null, read "—" and
// never throw or count as 0; the Kite sync dialog shows the BE's lotNote.
// SYNTHETIC rows only. No test runner:
//   npx esbuild src/utils/holdingsUnknown.check.ts --bundle --platform=node --format=esm \
//     --outfile=node_modules/.cache/holdingsUnknown.check.mjs && node node_modules/.cache/holdingsUnknown.check.mjs
import {readFileSync} from "node:fs";
import {
    formatCurrency, formatQuantity, formatUnits, getRowInvestedOrNull, isRowUnpriced, isUnitsUnknown,
    unpricedReason, UNITS_UNKNOWN_LABEL, PRICE_UNAVAILABLE_LABEL,
} from "./holdings.ts";
import {readKitePlan} from "./serverInvestments.ts";
import {computePortfolioTotals} from "./portfolioTotals.ts";
import type {MSNListResponse} from "./interfaces.ts";

let failures = 0;
const check = (label: string, ok: boolean): void => {
    console.log(`${ok ? "ok  " : "FAIL"} ${label}`);
    if (!ok) failures += 1;
};
const noThrow = (f: () => unknown): boolean => {
    try {
        f();
        return true;
    } catch {
        return false;
    }
};
const row = (o: Record<string, unknown>): MSNListResponse =>
    ({buyCode: "FAKE", buyQuant: 10, buyPrice: 100, info: {lastPrice: 120}, ...o}) as unknown as MSNListResponse;

// ---- formatters never throw on null and never print 0 for unknown
check("formatQuantity(null) does not throw", noThrow(() => formatQuantity(null)));
check("formatQuantity(null/undefined/NaN) → '—'",
    formatQuantity(null) === "—" && formatQuantity(undefined) === "—" && formatQuantity(Number.NaN) === "—");
check("formatQuantity keeps real numbers", formatQuantity(10) === "10" && formatQuantity(0) === "0" && formatQuantity(2.5) === "2.50");
check("formatUnits(null) → '—'", formatUnits(null) === "—");
check("formatCurrency(null) does not throw and reads '—'",
    noThrow(() => formatCurrency(null as unknown as number)) && formatCurrency(null as unknown as number) === "—");
check("formatCurrency keeps 0 as 0.00", formatCurrency(0) === "0.00");

// ---- which rows are unknown, and why
const normal = row({});
const unitsFlag = row({unitsUnknown: true, info: {lastPrice: null, error: "UNITS_UNKNOWN", unpriced: true}});
const nullQty = row({buyQuant: null});
const priceGone = row({info: {lastPrice: null, unpriced: true}});
check("a normal row is priced", !isRowUnpriced(normal, 120) && !isUnitsUnknown(normal));
check("unitsUnknown: true → unknown + unpriced", isUnitsUnknown(unitsFlag) && isRowUnpriced(unitsFlag, null));
check("error UNITS_UNKNOWN alone → unknown", isUnitsUnknown(row({info: {lastPrice: 120, error: "UNITS_UNKNOWN"}})));
check("buyQuant null → unknown + unpriced even with a live price", isUnitsUnknown(nullQty) && isRowUnpriced(nullQty, 120));
check("reason: share count unknown vs price unavailable",
    unpricedReason(unitsFlag).label === UNITS_UNKNOWN_LABEL && unpricedReason(priceGone).label === PRICE_UNAVAILABLE_LABEL);
check("units note points at Kite sync and mentions the split/bonus",
    /split\/bonus/.test(unpricedReason(unitsFlag).note) && /Kite sync/.test(unpricedReason(unitsFlag).note));

// ---- invested: null when it would rest on a missing quantity, never ₹0
check("invested null for buyQuant null (no BE invested)", getRowInvestedOrNull(nullQty) === null);
check("invested uses BE invested when present", getRowInvestedOrNull(row({buyQuant: null, invested: 5000})) === 5000);
check("invested = qty × price for a normal row", getRowInvestedOrNull(normal) === 1000);

// ---- totals: an unknown type is partial, never summed as 0
const t = computePortfolioTotals({
    stocks: {totalValue: 2000, currentValue: null, changeAmount: null, changePercent: null, unpricedCount: 1},
    mf: {totalValue: 1000, currentValue: 1100, changeAmount: 100, changePercent: 10},
});
check("portfolio total is partial with an unknown Stocks value", t.partial && t.unpricedHoldings === 1);
check("...P&L unknown (null), not computed over a 0", t.profit === null && t.profitPct === null);
check("...value is the known lower bound (MF only), invested is full", t.currentValue === 1100 && t.invested === 3000);

// ---- Kite sync plan: null local qty + lotNote
const plan = readKitePlan({
    changes: [
        {symbol: "FAKEA", action: "review", before: {qty: null, avg: null}, after: {qty: 20, avg: null},
            lotNote: "Your lot share count is unknown after a split/bonus; review it."},
        {symbol: "FAKEB", action: "review", before: {qty: null}, after: {qty: 0}, lotNote: null},
    ],
    discrepancies: [{symbol: "FAKEA", local_quantity: null, kite_quantity: 20, unitsUnknown: true}],
    missingInKite: [{symbol: "FAKEB", local_quantity: null}],
    token: "t",
});
const a = plan.changes.find((c) => c.symbol === "FAKEA");
const b = plan.changes.find((c) => c.symbol === "FAKEB");
check("null local qty → before null (no NaN), grouped 'differs'", !!a && a.before === null && a.kind === "differs");
check("lotNote kept", a?.lotNote === "Your lot share count is unknown after a split/bonus; review it.");
check("missingInKite with null local qty → 'missing'", !!b && b.before === null && b.kind === "missing");
check("never offered as add", plan.addCount === 0 && plan.reviewCount === 2);

// ---- wiring (static)
const dlg = readFileSync("src/components/KiteSync/KiteSyncDialog.tsx", "utf8");
check("dialog renders lotNote", /\{c\.lotNote && <span className=\{style\.lotNote\}>\{c\.lotNote\}<\/span>\}/.test(dlg));
check("dialog shows 'Your lots —' for an unknown local count", dlg.includes("`Your lots — · Kite ${fmtQty(c.after.qty)}`"));
const list = readFileSync("src/components/MSNHome/MSNList.tsx", "utf8");
check("MSNList: unknown share count text, no raw qtyNumber.toLocaleString", /"Share count unknown"/.test(list)
    && !/: `\$\{qtyNumber\.toLocaleString/.test(list));
check("MSNList: no raw 'avg ₹{formatCurrency(buyPrice)}'", !list.includes("avg ₹{formatCurrency(buyPrice)}"));
check("MSNList: unpriced label from unpricedReason", /\{unknownReason\.label\}/.test(list) && !/>\s*Price unavailable\s*</.test(list));
const det = readFileSync("src/components/MSNHome/MSNDetails.tsx", "utf8");
check("MSNDetails: invested null-aware", /getRowInvestedOrNull\(details\)/.test(det) && /invested === null \?/.test(det));
check("MSNDetails: hero label from unpricedReason", /<span>\{unknownReason\.label\}<\/span>/.test(det));

if (failures > 0) {
    console.log(`\n${failures} holdingsUnknown check(s) FAILED`);
    process.exit(1);
}
console.log("\nAll holdingsUnknown checks passed");
