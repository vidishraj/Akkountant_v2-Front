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

// ak-93a3 (3qom m1): "/-" marks money without a currency marker; the "/-" goes too.
const SLASH_DASH: [string, string][] = [
    ["paid 500/- cash", `paid ${M} cash`], ["paid 1,500/- cash", `paid ${M} cash`], ["45000/-", M],
    ["-750/-", M], ["paid 50/-", `paid ${M}`], ["Rs. 500/-", M],
];
for (const [input, want] of SLASH_DASH) check(`masks /- ${JSON.stringify(input)}`, maskAmountsInText(input), want);
check("no '/-' left behind a mask", SLASH_DASH.map(([i]) => maskAmountsInText(i).includes("/-")), SLASH_DASH.map(() => false));

// ak-93a3 (3qom m2): a labelled whole-number reference or a unit count is not money.
const REFS = ["Folio 12345678 redeemed", "Folio No. 1234567/89", "Ref No 123456", "UTR 412345678901", "RRN: 123456789012",
    "Order ID 98765", "order no. 98765", "Txn ID 1234567", "Transaction number 7654321", "12345 units", "units: 12345"];
for (const k of REFS) check(`keeps reference ${JSON.stringify(k)}`, maskAmountsInText(k), k);
// …but money-shaped numbers near the same words, a bare '#', account numbers,
// and anything with a currency marker / word still mask (review MAJOR 1 + 2).
const STILL: [string, string][] = [
    // MAJOR 1: '#' alone is not a reference label.
    ["A/c #12345678", `A/c #${M}`], ["Acct#12345678", `Acct#${M}`], ["#1,500.00", `#${M}`], ["Order #12345", `Order #${M}`],
    // MAJOR 2: commas / decimals are money even after a label; order/txn need an id word.
    ["UPI txn 2,500.00", `UPI txn ${M}`], ["Transaction 3,200.00", `Transaction ${M}`], ["order 12,500", `order ${M}`],
    ["Txn 45000", `Txn ${M}`], ["Order: 98765", `Order: ${M}`], ["Transaction 3200.00", `Transaction ${M}`],
    ["Ref No 1,500.00", `Ref No ${M}`], ["Folio 12345.50", `Folio ${M}`], ["Txn ID 45,000", `Txn ID ${M}`],
    ["12,500 units of cash", `${M} units of cash`], ["1,234.567 units", `${M} units`], ["units: 12345.678", `units: ${M}`],
    ["Folio 12345678 worth ₹1,23,456", `Folio 12345678 worth ${M}`], ["Rs 1,500 units", `${M} units`],
    ["1,200 rupees units", `${M} units`], ["order value 45000", `order value ${M}`],
    ["spent 45000 on folio fees", `spent ${M} on folio fees`], ["units 12345 worth 45,000.00", `units 12345 worth ${M}`],
    ["a/c no 123456", `a/c no ${M}`], ["balance 45000", `balance ${M}`], ["12345 unitsx", `${M} unitsx`],
];
for (const [input, want] of STILL) check(`still masks ${JSON.stringify(input)}`, maskAmountsInText(input), want);

check("empty / null", [maskAmountsInText(""), maskAmountsInText(null), maskAmountsInText(undefined)], ["", "", ""]);
check("long input bounded", maskAmountsInText("₹1 ".repeat(1500)).length <= 2001 + 1500 * 6, true);

if (failures > 0) {
    console.log(`\n${failures} maskAmounts check(s) FAILED`);
    process.exit(1);
}
console.log("\nAll maskAmounts checks passed");
