// Checks for utils/currencySymbol.ts (ak-ds0q). No test runner:
//   npx esbuild src/utils/currencySymbol.check.ts --bundle --platform=node --format=esm \
//     --outfile=node_modules/.cache/currencySymbol.check.mjs && node node_modules/.cache/currencySymbol.check.mjs
import {INVOICE_CURRENCIES, currencyOptionLabel, currencySymbol, pdfCurrencySymbol} from "./currencySymbol.ts";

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

if (failures > 0) {
    console.log(`\n${failures} currencySymbol check(s) FAILED`);
    process.exit(1);
}
console.log("\nAll currencySymbol checks passed");
