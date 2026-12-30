// Checks for utils/txnInsights.ts (ak-xf9o, FE pair of ak-2jsl). Synthetic data only.
//   npx esbuild src/utils/txnInsights.check.ts --bundle --platform=node --format=esm \
//     --outfile=node_modules/.cache/txnInsights.check.mjs && node node_modules/.cache/txnInsights.check.mjs
import {readFileSync} from "node:fs";
import {
    categoryAmountText,
    categoryBars,
    groupLabel,
    insightsFailurePhase,
    readInsights,
    recurringAmountText,
    recurringMeta,
    rowRecurringTitle,
    rowSeriesId,
} from "./txnInsights.ts";
import {formatCurrency, setMoneyMasked} from "../components/WealthDigest/formatters.ts";

let failures = 0;
const check = (label: string, actual: unknown, expected: unknown): void => {
    if (JSON.stringify(actual) === JSON.stringify(expected)) {
        console.log(`ok   ${label}`);
        return;
    }
    failures += 1;
    console.log(`FAIL ${label}: got ${JSON.stringify(actual)}, want ${JSON.stringify(expected)}`);
};

const MASK = "₹ ••••";
const fmt = (v: number): string => v.toFixed(2);

const series = (o: Record<string, unknown> = {}) => ({
    id: "a1b2c3d4e5f6", label: "Streamco", cadence: "monthly", typicalAmount: 499, lastAmount: 499,
    lastDate: "2026-12-05", nextExpected: "2027-01-05", occurrences: 6, amountVaries: false, category: "Subscriptions", ...o,
});
const body = (o: {groups?: unknown; series?: unknown} = {}) => ({
    spendByCategory: {
        dateFrom: "2026-12-01", dateTo: "2026-12-30", total: 1000, count: 7,
        groups: o.groups ?? [
            {key: "Food", label: "Food", amount: 600, count: 4, sharePct: 60},
            {key: "__none__", label: "Uncategorised", amount: 300, count: 2, sharePct: 30},
            {key: "__other__", label: "Other", amount: 100, count: 1, sharePct: 10},
        ],
        basis: "debits, own-account transfers and deleted rows excluded (same rows as Out)",
    },
    recurring: {asOf: "2026-12-30", series: o.series ?? [series()]},
});

// --- readInsights: strict, no partial figures ---
const ok = readInsights(body());
check("reads a well-formed body", ok?.spend.groups.length, 3);
check("keeps BE amounts as-is (no re-add)", ok?.spend.groups.map((g) => g.amount), [600, 300, 100]);
check("keeps BE total", ok?.spend.total, 1000);
check("reads series", ok?.recurring[0].id, "a1b2c3d4e5f6");
check("null body", readInsights(null), null);
check("array body", readInsights([]), null);
check("missing spendByCategory", readInsights({recurring: {series: []}}), null);
check("missing recurring", readInsights({spendByCategory: body().spendByCategory}), null);
check("string amount rejects whole body", readInsights(body({groups: [{key: "x", label: "x", amount: "600", count: 1, sharePct: 100}]})), null);
check("NaN amount rejects", readInsights(body({groups: [{key: "x", label: "x", amount: NaN, count: 1, sharePct: 100}]})), null);
check("negative amount rejects", readInsights(body({groups: [{key: "x", label: "x", amount: -5, count: 1, sharePct: 100}]})), null);
check("unknown cadence rejects", readInsights(body({series: [series({cadence: "daily"})]})), null);
check("empty series id rejects", readInsights(body({series: [series({id: ""})]})), null);
check("series not an array rejects", readInsights({...body(), recurring: {asOf: "2026-12-30"}}), null);
check("non-number total rejects", readInsights({...body(), spendByCategory: {...body().spendByCategory, total: null}}), null);
check("blank category → null", readInsights(body({series: [series({category: "  "})]}))?.recurring[0].category, null);
check("amountVaries only when true", readInsights(body({series: [series({amountVaries: "yes"})]}))?.recurring[0].amountVaries, false);

// Empty window (backend3 assumption on ak-2jsl): total 0, groups [].
const empty = readInsights({...body({groups: [], series: []}), spendByCategory: {...body().spendByCategory, total: 0, count: 0, groups: []}});
check("empty window reads", empty?.spend.total, 0);
check("empty window → no bars", empty ? categoryBars(empty.spend) : "x", []);

// --- 404 = older BE (Sample cards); everything else = error ---
check("404 → unsupported", insightsFailurePhase({response: {status: 404}}), "unsupported");
check("500 → error", insightsFailurePhase({response: {status: 500}}), "error");
check("network → error", insightsFailurePhase(new Error("net")), "error");

// --- bars: design scale = relative to the largest, min 3% ---
const bars = categoryBars(ok!.spend);
check("bar widths relative to max", bars.map((b) => b.width), ["100.0%", "50.0%", "16.7%"]);
check("bar keeps BE sharePct", bars.map((b) => b.sharePct), [60, 30, 10]);
const tiny = categoryBars({...ok!.spend, groups: [{key: "a", label: "A", amount: 10000, count: 1, sharePct: 100}, {key: "b", label: "B", amount: 1, count: 1, sharePct: 0}]});
check("tiny group floored at 3%", tiny[1].width, "3.0%");
check("zero-amount groups dropped", categoryBars({...ok!.spend, groups: [{key: "a", label: "A", amount: 5, count: 1, sharePct: 100}, {key: "z", label: "Z", amount: 0, count: 0, sharePct: 0}]}).length, 1);

// --- labels ---
check("label wins", groupLabel({key: "k", label: "Food", amount: 1, count: 1, sharePct: 1}), "Food");
check("__none__ fallback", groupLabel({key: "__none__", label: "", amount: 1, count: 1, sharePct: 1}), "Uncategorised");
check("__other__ fallback", groupLabel({key: "__other__", label: " ", amount: 1, count: 1, sharePct: 1}), "Other");

// --- recurring text ---
const s = ok!.recurring[0];
check("meta same year", recurringMeta({...s, nextExpected: "2026-12-31"}, 2026), "Monthly · next 31 Dec");
check("meta next year", recurringMeta(s, 2026), "Monthly · next 5 Jan 2027");
check("meta bad date → cadence only", recurringMeta({...s, nextExpected: "soon"}, 2026), "Monthly");
check("amount shown", recurringAmountText(s, false, MASK, fmt), "₹499.00");
check("varying amount marked ≈", recurringAmountText({...s, amountVaries: true}, false, MASK, fmt), "≈ ₹499.00");
check("hidden → mask", recurringAmountText(s, true, MASK, fmt), MASK);
check("hidden + varies → mask only (no ≈)", recurringAmountText({...s, amountVaries: true}, true, MASK, fmt), MASK);
check("category amount", categoryAmountText(600, false, MASK, fmt), "₹600.00");
check("category amount hidden", categoryAmountText(600, true, MASK, fmt), MASK);
setMoneyMasked(true);
check("app-wide mask still masks digits", categoryAmountText(600, false, MASK, formatCurrency).includes("600"), false);
setMoneyMasked(false);

// --- per-row icon ---
check("row id read", rowSeriesId({recurring_series_id: "a1b2c3d4e5f6"}), "a1b2c3d4e5f6");
check("row null", rowSeriesId({recurring_series_id: null}), null);
check("row absent (older BE)", rowSeriesId({}), null);
check("row empty string", rowSeriesId({recurring_series_id: ""}), null);
check("row non-string", rowSeriesId({recurring_series_id: 12}), null);
check("title with known series", rowRecurringTitle("a1b2c3d4e5f6", ok!.recurring), "Recurring · Monthly");
check("title unknown series", rowRecurringTitle("zzz", ok!.recurring), "Recurring");

// --- source wiring pins ---
const page = readFileSync("src/pages/Transactions/Transactions.tsx", "utf8");
const svc = readFileSync("src/services/transactionService.ts", "utf8");
check("service hits /transactions/insights", /axios\.get\('\/transactions\/insights', \{params: \{days\}, cache: false\}\)/.test(svc), true);
check("page reads insights through readInsights", page.includes("readInsights(raw)"), true);
check("cards get the hidden flag", (page.match(/hidden=\{amountsHidden\} onRetry=\{retryInsights\}/g) ?? []).length, 2);
check("category save / transfer change reloads insights", /refreshPendingTransfers\(\);\s*reloadInsights\(\);/.test(page), true);
check("assistant mutation reloads insights", /refreshFileDetails\(\);\s*reloadInsights\(\);/.test(page), true);
check("row icon uses the design repeat glyph", page.includes("ph ph-repeat ${style.txnRecurIcon}"), true);
check("'estimates' copy only in the Sample fallback", (page.match(/categories are estimates/g) ?? []).length, 1);
check("Sample chips only in the 404 fallback", (page.match(/sampleChip\}>Sample/g) ?? []).length, 2);

if (failures > 0) {
    console.log(`\n${failures} check(s) FAILED`);
    process.exit(1);
}
console.log("\nall txnInsights checks passed");
