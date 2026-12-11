// Checks for utils/transferTotals.ts (ak-ops3). No test runner:
//   npx esbuild src/utils/transferTotals.check.ts --bundle --platform=node --format=esm \
//     --outfile=node_modules/.cache/transferTotals.check.mjs && node node_modules/.cache/transferTotals.check.mjs
import {readTransferTotals, transfersExcludedText} from "./transferTotals.ts";

let failures = 0;
const check = (label: string, actual: unknown, expected: unknown): void => {
    if (JSON.stringify(actual) === JSON.stringify(expected)) {
        console.log(`ok   ${label}`);
        return;
    }
    failures += 1;
    console.log(`FAIL ${label}: got ${JSON.stringify(actual)}, want ${JSON.stringify(expected)}`);
};
const fmt = (n: number) => n.toLocaleString("en-IN", {minimumFractionDigits: 2, maximumFractionDigits: 2});

check("BE without ak-qzro → null (nothing excluded)", readTransferTotals({}), null);
check("null response → null", readTransferTotals(null), null);
check("numbers read verbatim", readTransferTotals({transfer_in_sum: 31000, transfer_out_sum: 125000.5}), {in: 31000, out: 125000.5});
check("wire strings parsed", readTransferTotals({transfer_in_sum: "10.25", transfer_out_sum: "0"}), {in: 10.25, out: 0});
check("one side missing → 0 on that side", readTransferTotals({transfer_out_sum: 500}), {in: 0, out: 500});
check("garbage on both sides → null", readTransferTotals({transfer_in_sum: "abc", transfer_out_sum: null}), null);
check("a signed value is shown as a magnitude", readTransferTotals({transfer_in_sum: -40, transfer_out_sum: 40}), {in: 40, out: 40});

check("label", transfersExcludedText({in: 31000, out: 125000.5}, fmt), "Own transfers excluded · ₹31,000.00 in / ₹1,25,000.50 out");
check("both zero → no label", transfersExcludedText({in: 0, out: 0}, fmt), null);
check("null → no label", transfersExcludedText(null, fmt), null);
check("one side only still labelled", transfersExcludedText({in: 0, out: 500}, fmt), "Own transfers excluded · ₹0.00 in / ₹500.00 out");

// Identity the BE guarantees for any filter: in + transfer_in = all money in.
const allIn = 260000, inSum = 229000;
const t = readTransferTotals({transfer_in_sum: allIn - inSum, transfer_out_sum: 0})!;
check("in_sum + transfer_in_sum reproduces all money in", inSum + t.in, allIn);

if (failures > 0) {
    console.log(`\n${failures} transferTotals check(s) FAILED`);
    process.exit(1);
}
console.log("\nAll transferTotals checks passed");
