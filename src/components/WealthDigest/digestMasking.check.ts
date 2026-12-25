// Checks for ak-beju (ak-alg5 W1): Wealth Digest free text honours Hide amounts.
// No test runner; run with:
//   npx esbuild src/components/WealthDigest/digestMasking.check.ts --bundle --platform=node \
//     --format=esm --outfile=node_modules/.cache/digestMasking.check.mjs \
//     && node node_modules/.cache/digestMasking.check.mjs
// All values are synthetic.
import {readFileSync} from "node:fs";
import {MONEY_MASK, maskAmountsInText} from "../../utils/maskAmounts.ts";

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

if (failures) {
    console.log(`\n${failures} FAILED`);
    process.exit(1);
}
console.log("\nall ok");
