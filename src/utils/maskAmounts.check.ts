// Checks for utils/maskAmounts.ts (ak-3qom + review M1). No test runner:
//   npx esbuild src/utils/maskAmounts.check.ts --bundle --platform=node --format=esm \
//     --outfile=node_modules/.cache/maskAmounts.check.mjs && node node_modules/.cache/maskAmounts.check.mjs
import {maskAmountsInText, MONEY_MASK as M} from "./maskAmounts.ts";

let failures = 0;
const check = (label: string, actual: unknown, expected: unknown): void => {
    if (JSON.stringify(actual) === JSON.stringify(expected)) {
        console.log(`ok   ${label}`);
        return;
    }
    failures += 1;
    console.log(`FAIL ${label}: got ${JSON.stringify(actual)}, want ${JSON.stringify(expected)}`);
};

// Every one of these must come out fully masked (reviewer probe set + more).
const FULL: [string, string][] = [
    ["₹1.2L", M], ["Rs. 1,00,000.50", M], ["Rs.1,00,000.50", M],
    ["-₹450", M], ["−₹450", M], ["₹-450", M], ["1,00,000.50", M], ["₹  1,200", M],
    ["Rs 45000", M], ["spent 45000 on food", `spent ${M} on food`], ["1.2 lakh saved", `${M} saved`],
    ["1.2L", M], ["₹1.2 Cr", M], ["INR1200", M], ["€1,200", M], ["£500", M], ["¥1000", M],
    ["C$12.50", M], ["A$ 99", M], ["US$ 40", M], ["USD 5,000", M], ["5,000 USD", M], ["1200 rupees", M],
    ["Rs. 500/-", M], ["(₹450)", `(${M})`], ["₹4,500.00 vs ₹3,000", `${M} vs ${M}`],
    ["up 4.1% to ₹12", `up 4.1% to ${M}`], ["₹ 1 200", M], ["₹1,23,456.78.", `${M}.`],
    ["net -1,23,456.00", `net ${M}`], ["₹.50", M], ["5 crore exposure", `${M} exposure`],
    ["gain of 12.5K", `gain of ${M}`], ["spent 18K on gold", `spent ${M} on gold`], ["18K", M],
    ["₹18K gold coin", `${M} gold coin`], ["Rs 22K gold", `${M} gold`], ["gold up 18K today", `gold up ${M} today`],
    // ak-beju review M1: K amounts before "gold" that are not a real purity stay masked.
    ["bought 50K gold", `bought ${M} gold`], ["120K gold", `${M} gold`], ["-75K gold", `${M} gold`],
    ["1.5K gold coins", `${M} gold coins`], ["999K gold", `${M} gold`],
    ["−18K gold", `${M} gold`], ["18.5K gold", `${M} gold`], ["180K gold", `${M} gold`], ["1,018K gold", `${M} gold`], ["Portfolio at ₹29,72,531.65, up 1.4% today.", `Portfolio at ${M}, up 1.4% today.`],
];
for (const [input, want] of FULL) check(`masks ${JSON.stringify(input)}`, maskAmountsInText(input), want);

// Nothing numeric that's money may survive in the masked output of a money string.
check("no digits survive in any fully-masked probe",
    FULL.filter(([, want]) => want === M).map(([i]) => maskAmountsInText(i)).filter((o) => /\d/.test(o)), []);
check("the sign is inside the mask (no stray minus)", ["-₹450", "−₹450", "net -1,23,456.00"].map((x) => maskAmountsInText(x).includes("-") || maskAmountsInText(x).includes("−")), [false, false, false]);
check("no '€₹ ••••'-style artefacts", ["€1,200", "£500", "¥1000", "C$12.50"].map((x) => maskAmountsInText(x)), [M, M, M, M]);

// Must stay readable / untouched.
const KEEP = ["Up 4.1% and +3.2 % this week", "1,200% rally", "2026", "Oct 31", "Since Oct 31 2026, 12 holdings, 3x leverage",
    "INV-00123 paid", "HDFC0001234", "Rebalance stocks 2026", "Review your NPS allocation",
    // ak-beju: gold purities are not money.
    "Add the missing 18K gold rate", "22K Gold rate unavailable", "24 k gold", "18k carat", "22K karat jewellery", "14kt"];
for (const k of KEEP) check(`keeps ${JSON.stringify(k)}`, maskAmountsInText(k), k);

check("empty / null", [maskAmountsInText(""), maskAmountsInText(null), maskAmountsInText(undefined)], ["", "", ""]);
check("long input bounded", maskAmountsInText("₹1 ".repeat(1500)).length <= 2001 + 1500 * 6, true);

if (failures > 0) {
    console.log(`\n${failures} maskAmounts check(s) FAILED`);
    process.exit(1);
}
console.log("\nAll maskAmounts checks passed");
