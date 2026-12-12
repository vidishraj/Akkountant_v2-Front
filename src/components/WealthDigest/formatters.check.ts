// Checks for the ak-glom money mask in formatters.ts. No test runner:
//   npx esbuild src/components/WealthDigest/formatters.check.ts --bundle --platform=node --format=esm \
//     --outfile=node_modules/.cache/formatters.check.mjs && node node_modules/.cache/formatters.check.mjs
import {formatCompact, formatCompactRaw, formatCurrency, formatCurrencyRaw, isMoneyMasked, MONEY_DIGITS_MASK, moneyColor, moneyTone, setMoneyMasked, signedMoney} from "./formatters.ts";

let failures = 0;
const check = (label: string, actual: unknown, expected: unknown): void => {
    if (JSON.stringify(actual) === JSON.stringify(expected)) {
        console.log(`ok   ${label}`);
        return;
    }
    failures += 1;
    console.log(`FAIL ${label}: got ${JSON.stringify(actual)}, want ${JSON.stringify(expected)}`);
};

check("default: not masked", isMoneyMasked(), false);
check("formatCurrency unmasked", formatCurrency(1234567.5), "12,34,567.50");
check("formatCompact unmasked", formatCompact(1234567), "12.35L");
setMoneyMasked(true);
check("masked: formatCurrency → mask", formatCurrency(1234567.5), MONEY_DIGITS_MASK);
check("masked: formatCompact → mask", formatCompact(-4500), MONEY_DIGITS_MASK);
check("masked: no digit survives either formatter", /\d/.test(formatCurrency(9.99) + formatCompact(1e9)), false);
check("Raw variants ignore the mask", [formatCurrencyRaw(1200), formatCompactRaw(1200)], ["1,200.00", "1.2K"]);
check("masked signedMoney: no sign", [signedMoney(500), signedMoney(-500), signedMoney(-1e6, {compact: true})], ["₹••••", "₹••••", "₹••••"]);
check("masked colour/tone: none", [moneyColor(-5, "g", "l"), moneyTone(5)], [undefined, null]);
setMoneyMasked(false);
check("unmasking restores the figure", formatCurrency(1200), "1,200.00");
check("signedMoney", [signedMoney(1200.5), signedMoney(-450), signedMoney(0), signedMoney(-123456, {compact: true})], ["+₹1,200.50", "−₹450.00", "+₹0.00", "−₹1.23L"]);
check("moneyColor / moneyTone", [moneyColor(-1, "g", "l"), moneyColor(2, "g", "l"), moneyTone(-1)], ["l", "g", "loss"]);

if (failures > 0) {
    console.log(`\n${failures} formatters check(s) FAILED`);
    process.exit(1);
}
console.log("\nAll formatters checks passed");
