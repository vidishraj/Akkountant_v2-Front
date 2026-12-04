// Checks for utils/displayFormat.ts (ak-h5jk). No test runner; run:
//   npx esbuild src/utils/displayFormat.check.ts --bundle --platform=node \
//     --format=esm --outfile=node_modules/.cache/displayFormat.check.mjs \
//     && node node_modules/.cache/displayFormat.check.mjs
// Synthetic values only.
import {activityDate, activityMemo, bankDisplayName, invoiceAmount, stripInlineMarkdown} from "./displayFormat.ts";

let failures = 0;
const check = (label: string, actual: unknown, expected: unknown): void => {
    if (JSON.stringify(actual) === JSON.stringify(expected)) {
        console.log(`ok   ${label}`);
        return;
    }
    failures += 1;
    console.log(`FAIL ${label}: got ${JSON.stringify(actual)}, want ${JSON.stringify(expected)}`);
};

// Currency: original currency, locale-formatted, never "USD757.50".
check("USD", invoiceAmount(757.5, "USD"), "$757.50");
check("INR (en-IN grouping)", invoiceAmount(428312.7, "INR"), "₹4,28,312.70");
check("lowercase code", invoiceAmount(10, "usd"), "$10.00");
check("string amount", invoiceAmount("1234.5", "GBP"), "£1,234.50");
check("missing currency → bare number, no asserted ₹ (ak-ojuw#1)", invoiceAmount(100, null), "100.00");
check("genuine zero is shown (ak-ojuw#1)", invoiceAmount(0, "USD"), "$0.00");
check("INR zero", invoiceAmount(0, "INR"), "₹0.00");
check("separators stripped", invoiceAmount("1,234.50", "INR"), "₹1,234.50");
check("empty string → —", invoiceAmount("", "INR"), "—");
check("missing → —", invoiceAmount(null, "USD"), "—");
check("garbage → —", invoiceAmount("abc", "USD"), "—");
check("unknown code → CODE n", invoiceAmount(5, "ZZZZ"), "ZZZZ 5.00");
check("no 'USD' prefix anywhere", /USD\d/.test(invoiceAmount(757.5, "USD")), false);

// Bank labels.
check("HDFC_DEBIT", bankDisplayName("HDFC_DEBIT"), "HDFC");
check("BOI", bankDisplayName("BOI"), "Bank of India");
check("ICICI_AMAZON_PAY", bankDisplayName("ICICI_AMAZON_PAY"), "ICICI Amazon Pay");
check("unknown key de-snaked", bankDisplayName("KOTAK_SAVINGS_ACCOUNT"), "Kotak Savings Account");
check("known acronym kept, word title-cased", bankDisplayName("SBI_CARD"), "SBI Card");
check("HDFC in an unknown key stays HDFC", bankDisplayName("HDFC_NRE_SAVINGS"), "HDFC NRE Savings");
check("empty → —", bankDisplayName(""), "—");

// Dates (IST).
check("design date shape", activityDate("2026-10-01"), "Thu, Oct 1, 2026");
// ak-ojuw#3: explicit parsing, independent of the browser's timezone.
check("naive 23:30 stamp keeps its IST date", activityDate("2026-10-01 23:30:00"), "Thu, Oct 1, 2026");
check("naive ISO-T stamp", activityDate("2026-10-01T00:15"), "Thu, Oct 1, 2026");
check("DD-MM-YYYY is day first", activityDate("01-10-2026"), "Thu, Oct 1, 2026");
check("DD/MM/YYYY", activityDate("1/10/2026"), "Thu, Oct 1, 2026");
check("UTC evening → next IST day", activityDate("2026-09-30T20:00:00Z"), "Thu, Oct 1, 2026");
// ak-4msw: BE HTTP-dates are naive IST mislabelled GMT → read the day as written.
check("BE HTTP-date keeps its day (no IST shift)", activityDate("Wed, 30 Sep 2026 20:00:00 GMT"), "Wed, Sep 30, 2026");
check("BE HTTP-date late evening", activityDate("Thu, 01 Oct 2026 23:30:00 GMT"), "Thu, Oct 1, 2026");
check("impossible date → ''", activityDate("2026-02-30"), "");
check("ambiguous text → ''", activityDate("October 1"), "");
check("UTC late evening → next IST day", activityDate("2026-09-30T20:00:00Z"), "Thu, Oct 1, 2026");
check("bad date → ''", activityDate("nope"), "");

// Memo: verbatim words, collapsed whitespace, IDs masked.
check("memo kept, whitespace collapsed", activityMemo("  ATM Cash   Withdrawal\n7-11 "), "ATM Cash Withdrawal 7-11");
check("memo account masked", activityMemo("Sweep Trf From: 84021234561746"), "Sweep Trf From: ••••1746");
check("memo empty → 'Transaction'", activityMemo(""), "Transaction");
check("memo amount not masked (ak-ojuw#2)", activityMemo("Salary NOV 2026 250000"), "Salary NOV 2026 250000");

// ak-nann: digest lede markdown.
check("lede bold stripped", stripInlineMarkdown("Your portfolio is **up 6.97%** this week."), "Your portfolio is up 6.97% this week.");
check("lede italic + underscore bold", stripInlineMarkdown("*Note:* __watch__ HDFC"), "Note: watch HDFC");
check("lede link → text", stripInlineMarkdown("See [the digest](https://x/y) now"), "See the digest now");
check("lede code + heading", stripInlineMarkdown("## Summary\nUse `INFY`"), "Summary\nUse INFY");
check("lede keeps arithmetic", stripInlineMarkdown("2 * 3 = 6"), "2 * 3 = 6");
check("lede keeps snake_case", stripInlineMarkdown("field net_profit stays"), "field net_profit stays");
check("lede empty", stripInlineMarkdown(undefined), "");

if (failures > 0) {
    console.log(`\n${failures} displayFormat check(s) FAILED`);
    process.exit(1);
}
console.log("\nAll displayFormat checks passed");
