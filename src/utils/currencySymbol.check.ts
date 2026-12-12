// Checks for utils/currencySymbol.ts (ak-ds0q). No test runner:
//   npx esbuild src/utils/currencySymbol.check.ts --bundle --platform=node --format=esm \
//     --outfile=node_modules/.cache/currencySymbol.check.mjs && node node_modules/.cache/currencySymbol.check.mjs
import {INVOICE_CURRENCIES, currencyDecimals, currencyOptionLabel, currencySymbol, formatMoney, formatPdfMoney, pdfCurrencySymbol} from "./currencySymbol.ts";
import {displayMoney} from "./currencySymbol.ts";
import {setMoneyMasked} from "../components/WealthDigest/formatters.ts";

let failures = 0;
const check = (label: string, actual: unknown, expected: unknown): void => {
    if (JSON.stringify(actual) === JSON.stringify(expected)) {
        console.log(`ok   ${label}`);
        return;
    }
    failures += 1;
    console.log(`FAIL ${label}: got ${JSON.stringify(actual)}, want ${JSON.stringify(expected)}`);
};

// Mirrors BE models/freelance_management.py CurrencyEnum: change both together.
check("currencies = BE CurrencyEnum", [...INVOICE_CURRENCIES].sort(), ["AUD", "CAD", "EUR", "GBP", "INR", "JPY", "USD"]);
check("CAD is not shown as $", currencySymbol("CAD"), "C$");
check("JPY is not shown as $", currencySymbol("JPY"), "¥");
check("existing symbols unchanged", ["USD", "INR", "GBP", "EUR", "AUD"].map(currencySymbol), ["$", "₹", "£", "€", "A$"]);
check("lower-case / padded codes", [currencySymbol("cad"), currencySymbol(" usd ")], ["C$", "$"]);
check("unknown code → the code, never a guessed $", currencySymbol("SGD"), "SGD ");
check("missing currency → '' (no guess)", [currencySymbol(""), currencySymbol(null), currencySymbol(undefined)], ["", "", ""]);
check("prototype keys are not currencies", currencySymbol("constructor"), "CONSTRUCTOR ");

check("PDF symbols are ASCII-safe for Helvetica", INVOICE_CURRENCIES.map(pdfCurrencySymbol).every((s) => /^[\x20-\x7e]+$/.test(s)), true);
check("PDF: INR Rs., CAD C$, JPY code", [pdfCurrencySymbol("INR"), pdfCurrencySymbol("CAD"), pdfCurrencySymbol("JPY")], ["Rs.", "C$", "JPY "]);
check("PDF: unknown code → code", pdfCurrencySymbol("SGD"), "SGD ");

check("select option labels", ["USD", "CAD", "JPY"].map(currencyOptionLabel), ["USD ($)", "CAD (C$)", "JPY (¥)"]);
check("every BE currency has its own non-$ symbol except USD",
    INVOICE_CURRENCIES.filter((c) => c !== "USD" && currencySymbol(c) === "$"), []);

// ak-ds0q review M2 / minor 1: one formatter, grouping per currency.
check("USD 100000 groups in thousands", formatMoney(100000, "USD"), "$100,000.00");
check("INR 100000 keeps lakh grouping", formatMoney(100000, "INR"), "₹1,00,000.00");
check("EUR / GBP / CAD thousands", [formatMoney(1234567.5, "EUR"), formatMoney(1234567.5, "GBP"), formatMoney(1234567.5, "CAD")], ["€1,234,567.50", "£1,234,567.50", "C$1,234,567.50"]);
check("JPY has no decimals", [currencyDecimals("JPY"), formatMoney(1234567, "JPY"), formatMoney(99.6, "jpy")], [0, "¥1,234,567", "¥100"]);
check("negative uses U+2212", formatMoney(-50, "USD"), "−$50.00");
check("unknown code keeps the code and thousands grouping", formatMoney(250000, "SGD"), "SGD 250,000.00");
check("not a number → dash, never 0", [formatMoney(null, "USD"), formatMoney(undefined, "INR"), formatMoney(NaN, "USD")], ["—", "—", "—"]);
check("PDF: ASCII-safe, same grouping", [formatPdfMoney(100000, "INR"), formatPdfMoney(100000, "USD"), formatPdfMoney(5, "EUR"), formatPdfMoney(1500, "JPY")], ["Rs.1,00,000.00", "$100,000.00", "EUR 5.00", "JPY 1,500"]);
check("PDF: negative uses ASCII hyphen", formatPdfMoney(-3, "USD"), "-$3.00");
check("PDF output is ASCII only", [formatPdfMoney(123456.78, "GBP"), formatPdfMoney(-9, "INR")].every((s) => /^[\x20-\x7e]+$/.test(s)), true);

// ak-glom: displayMoney masks while Hide amounts is on; formatMoney never does.
setMoneyMasked(true);
check("displayMoney masked (currency kept, no sign)", [displayMoney(-1200, "USD"), displayMoney(5, "INR")], ["$••••", "₹••••"]);
check("formatMoney stays raw for forms / PDFs / payloads", formatMoney(1200, "USD"), "$1,200.00");
setMoneyMasked(false);
check("displayMoney shown", displayMoney(1200, "USD"), "$1,200.00");

if (failures > 0) {
    console.log(`\n${failures} currencySymbol check(s) FAILED`);
    process.exit(1);
}
console.log("\nAll currencySymbol checks passed");
