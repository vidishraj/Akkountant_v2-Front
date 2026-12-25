// Checks for ak-beju (ak-alg5 W1): Wealth Digest free text honours Hide amounts.
// No test runner; run with:
//   npx esbuild src/components/WealthDigest/digestMasking.check.ts --bundle --platform=node \
//     --format=esm --outfile=node_modules/.cache/digestMasking.check.mjs \
//     && node node_modules/.cache/digestMasking.check.mjs
// All values are synthetic.
import {readFileSync} from "node:fs";
import {MONEY_MASK, maskAmountsInText} from "../../utils/maskAmounts.ts";
import {formatCompact, formatCurrency, MONEY_DIGITS_MASK, setMoneyMasked, signedMoney} from "./formatters.ts";

let failures = 0;
const check = (label: string, actual: unknown, expected: unknown): void => {
    if (JSON.stringify(actual) === JSON.stringify(expected)) {
        console.log(`ok   ${label}`);
        return;
    }
    failures += 1;
    console.log(`FAIL ${label}: got ${JSON.stringify(actual)}, want ${JSON.stringify(expected)}`);
};

// The masking the cards now apply (synthetic digest copy).
const narrative = "Your portfolio rose **+₹12,345.67** (+1.2%) to ₹9,87,654 since Oct 31.";
const masked = maskAmountsInText(narrative);
check("narrative: no rupee digits left", /₹\s*[\d.,]/.test(masked), false);
check("narrative: mask present", masked.includes(MONEY_MASK), true);
check("narrative: percent kept", masked.includes("+1.2%"), true);
check("narrative: date kept", masked.includes("Oct 31"), true);
check("action: lakh amount masked", maskAmountsInText("Move Rs. 1.5L to liquid fund").includes("1.5"), false);
check("watch: bare 5+ digit masked", maskAmountsInText("Cash idle at 45000").includes("45000"), false);
check("news: no money → unchanged", maskAmountsInText("RBI holds repo at 6.5%"), "RBI holds repo at 6.5%");

// Statics: each card routes its text through the hook.
const read = (f: string) => readFileSync(`src/components/WealthDigest/${f}`, "utf8");
const hook = readFileSync("src/hooks/useMaskedText.ts", "utf8");
check("hook masks only when hidden", hook.includes("amountsHidden ? maskAmountsInText(text) : text"), true);
const narr = read("NarrativeSection.tsx");
check("narrative masked before markdown", narr.includes("const text = mask(stripDisclaimer(rawText));"), true);
const action = read("ActionCard.tsx");
for (const s of ["{mask(action.title)}", "{mask(action.detail)}", 'aria-label={`Mark "${mask(action.title)}" done`}']) check(`ActionCard ${s}`, action.includes(s), true);
const watch = read("WatchItemCard.tsx");
for (const s of ["{mask(item.title)}", "{mask(item.detail)}"]) check(`WatchItemCard ${s}`, watch.includes(s), true);
const news = read("NewsCard.tsx");
for (const s of ["{mask(item.headline)}", "{mask(item.detail)}"]) check(`NewsCard ${s}`, news.includes(s), true);
for (const [name, src] of [["ActionCard", action], ["WatchItemCard", watch], ["NewsCard", news]] as const) {
    check(`${name}: no raw title/detail render`, /\{(action|item)\.(title|detail|headline)\}/.test(src), false);
}

// ak-beju review M1: the page's stat tiles and the allocation donut format
// money through the shared formatters, which return the mask while Hide
// amounts is on. Behaviour first, then the source sites (guards a switch to
// the *Raw variants or a hand-rolled toFixed/toLocaleString).
setMoneyMasked(true);
check("formatCompact masked", formatCompact(1741000), MONEY_DIGITS_MASK);
check("formatCurrency masked", formatCurrency(1740740.37), MONEY_DIGITS_MASK);
check("signedMoney masked, no sign", signedMoney(-12964.5, {compact: true}), `₹${MONEY_DIGITS_MASK}`);
setMoneyMasked(false);
check("formatCompact shown when not hidden", formatCompact(1741000), "17.41L");

const page = readFileSync("src/pages/WealthDigest/WealthDigest.tsx", "utf8");
const donut = read("AllocationDonut.tsx");
check("page: no Raw formatters", /format(Compact|Currency)Raw/.test(page), false);
check("donut: no Raw formatters", /format(Compact|Currency)Raw/.test(donut), false);
check("donut: imports the masking formatCompact", /import \{formatCompact\} from "\.\/formatters"/.test(donut), true);
check("donut: no toLocaleString/toFixed on a rupee value", /₹\$?\{?[^}\n]*\.(value|currentValue)\.(toLocaleString|toFixed)/.test(donut), false);
for (const site of [
    "₹${formatCompact(totals.currentValue)}",
    "At least ₹${formatCurrency(totals.currentValue)}",
    // ak-0m23: an unrecorded EPF cost marks Invested partial ("at least" / "≥").
    'invested ${totals.investedPartial ? "at least " : ""}₹${formatCurrency(totals.totalInvestment)}',
    'Invested {totals.investedPartial ? "≥ " : ""}₹{formatCompact(totals.totalInvestment)}',
    "${formatCurrency(totals.currentValue)} rupees",
]) check(`page tile site masked: ${site}`, page.includes(site), true);
for (const site of ["{slice.label}: ₹{formatCompact(slice.value)}", "₹${formatCompact(s.value)}"]) {
    check(`donut site masked: ${site}`, donut.includes(site), true);
}

if (failures) {
    console.log(`\n${failures} FAILED`);
    process.exit(1);
}
console.log("\nall ok");
