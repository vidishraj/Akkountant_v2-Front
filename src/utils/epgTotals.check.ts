// Checks for utils/epgTotals.ts (ak-tvmj). No test runner in the repo; run with:
//   npx esbuild src/utils/epgTotals.check.ts --bundle --platform=node \
//     --format=esm --outfile=node_modules/.cache/epgTotals.check.mjs \
//     && node node_modules/.cache/epgTotals.check.mjs
// All values are synthetic.
import {sumRows, toPaise, totalLabel} from "./epgTotals.ts";
import {formatCurrency} from "../components/WealthDigest/formatters.ts";

let failures = 0;
const check = (label: string, actual: unknown, expected: unknown): void => {
    if (JSON.stringify(actual) === JSON.stringify(expected)) {
        console.log(`ok   ${label}`);
        return;
    }
    failures += 1;
    console.log(`FAIL ${label}: got ${JSON.stringify(actual)}, want ${JSON.stringify(expected)}`);
};

const rows = [{amount: 0.1}, {amount: 0.2}, {amount: 0.3}];
check("no float drift (0.1+0.2+0.3)", sumRows(rows, (r) => r.amount), 0.6);
check("string amounts summed", sumRows([{a: "1500.50"}, {a: "2499.50"}], (r) => r.a), 4000);
check("bad values count as 0", sumRows([{a: "x"}, {a: null}, {a: 10}], (r) => r.a), 10);
check("negative interest kept", sumRows([{i: 120.25}, {i: -20.25}], (r) => r.i), 100);
check("empty → 0", sumRows([] as {a: number}[], (r) => r.a), 0);
check("toPaise rounds to nearest paisa", [toPaise(10.006), toPaise(10.004)], [1001, 1000]);
check("label plural", totalLabel(3, "deposit", "deposits"), "Total (3 deposits)");
check("label singular", totalLabel(1, "purchase", "purchases"), "Total (1 purchase)");

// Footer == sum of the displayed (formatted) rows, to the paisa.
const shown = [{amount: 12500}, {amount: 12500.75}, {amount: 3.1}, {amount: 99999.99}];
const footer = formatCurrency(sumRows(shown, (r) => r.amount));
const byHand = formatCurrency(shown.reduce((p, r) => p + Math.round(r.amount * 100), 0) / 100);
check("footer equals sum of displayed rows", footer, byHand);

if (failures > 0) {
    console.log(`\n${failures} epgTotals check(s) FAILED`);
    process.exit(1);
}
console.log("\nAll epgTotals checks passed");
