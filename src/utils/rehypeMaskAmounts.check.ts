// Checks for utils/rehypeMaskAmounts.ts + maskAmounts maskAmountRegions (ak-2n75).
// Renders REAL markdown through react-markdown + remark-gfm, as the assistant
// chat does. SYNTHETIC values only. No test runner:
//   npx esbuild src/utils/rehypeMaskAmounts.check.ts --bundle --platform=node --format=esm \
//     --packages=external --outfile=node_modules/.cache/rehypeMaskAmounts.check.mjs \
//     && node node_modules/.cache/rehypeMaskAmounts.check.mjs
import {readFileSync} from "node:fs";
import {createElement} from "react";
import {renderToStaticMarkup} from "react-dom/server";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import {SAFE_MARKDOWN_COMPONENTS} from "../components/SafeMarkdown/safeMarkdown.tsx";
import {maskAmountsInText, maskByRegions, MONEY_MASK as M} from "./maskAmounts.ts";
import rehypeMaskAmounts from "./rehypeMaskAmounts.ts";

let failures = 0;
const check = (label: string, actual: unknown, expected: unknown): void => {
    if (JSON.stringify(actual) === JSON.stringify(expected)) {
        console.log(`ok   ${label}`);
        return;
    }
    failures += 1;
    console.log(`FAIL ${label}: got ${JSON.stringify(actual)}, want ${JSON.stringify(expected)}`);
};

// 1. The region form is the same masking as maskAmountsInText (its corpus + more).
const CORPUS = [
    "₹1.2L", "Rs. 1,00,000.50", "Rs.1,00,000.50", "-₹450", "−₹450", "₹-450", "1,00,000.50", "₹  1,200", "Rs 45000",
    "spent 45000 on food", "1.2 lakh saved", "1.2L", "₹1.2 Cr", "INR1200", "€1,200", "£500", "¥1000", "C$12.50", "A$ 99",
    "US$ 40", "USD 5,000", "5,000 USD", "1200 rupees", "Rs. 500/-", "(₹450)", "₹4,500.00 vs ₹3,000", "up 4.1% to ₹12",
    "₹ 1 200", "₹1,23,456.78.", "net -1,23,456.00", "₹.50", "5 crore exposure", "gain of 12.5K", "spent 18K on gold", "18K",
    "₹18K gold coin", "Rs 22K gold", "gold up 18K today", "bought 50K gold", "120K gold", "-75K gold", "1.5K gold coins",
    "999K gold", "−18K gold", "18.5K gold", "180K gold", "1,018K gold", "Portfolio at ₹29,72,531.65, up 1.4% today.",
    "Up 4.1% and +3.2 % this week", "1,200% rally", "2026", "Oct 31", "Since Oct 31 2026, 12 holdings, 3x leverage",
    "INV-00123 paid", "HDFC0001234", "Add the missing 18K gold rate", "22K Gold rate unavailable", "24 k gold", "18k carat",
    "14kt", "Total: 9999.50", "| 3200.00 |", "pi is 3.14", "₹1,200 ₹3,400 and ₹5", "€ ₹1,200", "Rs 1,200 / Rs 300",
    "₹1,200\n₹300", "A 1,200 B 45000 C 3.50", "",
];
const diff = CORPUS.filter((t) => maskByRegions(t) !== maskAmountsInText(t, 100_000));
check("regions mask exactly like maskAmountsInText on the whole corpus", diff, []);

// 2. Rendered markdown.
const render = (md: string, hidden = true): string =>
    renderToStaticMarkup(createElement(ReactMarkdown, {
        remarkPlugins: [remarkGfm],
        rehypePlugins: hidden ? [rehypeMaskAmounts] : [],
        components: SAFE_MARKDOWN_COMPONENTS,
        children: md,
    }));
const text = (html: string): string => html.replace(/<[^>]+>/g, "").replace(/&amp;/g, "&").replace(/&#x27;/g, "'");

// The bug: masking the SOURCE leaves a split value readable once rendered.
check("control: source masking leaks '₹**4500**' (renders bold 4500)", text(render(maskAmountsInText("Paid ₹**4500** today"), false)).includes("4500"), true);
check("split by bold: '₹**4500**' is masked", text(render("Paid ₹**4500** today")), `Paid ${M} today`);
check("bold value", text(render("Total **₹4,500.00** this month")), `Total ${M} this month`);
check("bold marker, plain number", text(render("**₹** 4500 spent")), `${M} spent`);
check("italic split", text(render("Rent *₹* 42,000")), `Rent ${M}`);
check("sign stays inside the mask", text(render("Net **−₹450**")), `Net ${M}`);
check("inline code", text(render("Run `₹ 1,23,456` now")), `Run ${M} now`);
check("code block", text(render("```\nbalance ₹1,200.00\n```")).trim(), `balance ${M}`);
check("list items", text(render("- Rent: ₹42,000\n- Food: 18,412.50\n- Up 4.1%")).split("\n").filter(Boolean), [`Rent: ${M}`, `Food: ${M}`, "Up 4.1%"]);
check("heading", text(render("## Total ₹7,20,000")), `Total ${M}`);

const TABLE = "| Category | Nov 2026 | Share |\n|---|---:|---:|\n| Food | ₹18,412.50 | 11.9% |\n| EMI | 48250.00 | 31.1% |";
const tableHtml = render(TABLE);
check("table: amounts masked, %, years and labels kept",
    [...tableHtml.matchAll(/<td[^>]*>(.*?)<\/td>/g)].map((m) => text(m[1])), ["Food", M, "11.9%", "EMI", M, "31.1%"]);
check("table: header kept (year is not money)", [...tableHtml.matchAll(/<th[^>]*>(.*?)<\/th>/g)].map((m) => text(m[1])), ["Category", "Nov 2026", "Share"]);
check("cells don't join across: '12' + '345' in adjacent cells stay", text(render("| a | b |\n|---|---|\n| 12 | 345 |")).includes("12345"), true);

const linkHtml = render("See [the ₹45,000 statement](https://bank.example/s?amt=45000&id=1)");
check("link: text masked, href untouched (link still works)", [text(linkHtml), linkHtml.includes("amt=45000")], [`See the ${M} statement`, true]);

check("markup survives: strong, code, table, li",
    ["<strong>", "<code>", "<table>", "<li>"].map((t) => render("**a ₹1,200** `₹300`\n\n- ₹5,000\n\n| x |\n|---|\n| ₹9,999 |").includes(t)), [true, true, true, true]);
check("no digits left in the masked money reply", /\d/.test(text(render("**₹4,500** and `₹1,23,456` and *₹*7,000"))), false);
check("plain reading text untouched", text(render("Up 4.1% in 2026 across 12 holdings, 3x leverage.")), "Up 4.1% in 2026 across 12 holdings, 3x leverage.");
check("a line break keeps two amounts apart", text(render("₹1,200  \n₹300")).replace(/\n/g, "|"), `${M}|${M}`);
check("a nested list keeps its own amounts", text(render("- ₹1,200\n  - ₹300")).replace(/\n/g, "|").split("|").filter(Boolean), [M, M]);
// Image alt text renders as an "[Image: <alt>]" label (link for http src, span otherwise).
const imgHttp = render("See ![₹4,500 paid](https://img.example/r.png?amt=4500) here");
check("image alt (http src): label masked, href untouched", [text(imgHttp), imgHttp.includes("amt=4500")], [`See [Image: ${M} paid] here`, true]);
check("image alt (non-URL src): label masked", text(render("![Rent 42,000.00 due](receipt.png)")), `[Image: Rent ${M} due]`);
check("image alt: no digits from the alt reach the page", /\d/.test(text(render("![₹4,500 paid](https://img.example/r.png)"))), false);
check("image alt without money kept", text(render("![Nov 2026 chart](chart.png)")), "[Image: Nov 2026 chart]");
check("image alt, toggle off: full value", text(render("![₹4,500 paid](receipt.png)", false)), "[Image: ₹4,500 paid]");
check("toggle off: full values (the assistant and the user see them)", text(render("Paid ₹**4500** today", false)), "Paid ₹4500 today");

// 3. Wiring: every chat markdown render masks after rendering, not before.
const chat = readFileSync("src/components/AgentChat/AgentChat.tsx", "utf8");
check("AgentChat: the mask plugin follows Hide amounts", chat.includes("const markdownMask = amountsHidden ? [rehypeMaskAmounts] : [];"), true);
check("AgentChat: all 3 ReactMarkdown renders use it",
    (chat.match(/<ReactMarkdown[^>]*rehypePlugins=\{markdownMask\}/g) ?? []).length === 3 && (chat.match(/<ReactMarkdown\b/g) ?? []).length === 3, true);
check("AgentChat: markdown children are no longer source-masked",
    ["{shown(msg.content)}\n", "{shown(block.text)}\n", "{shown(streamedText)}"].some((s) => chat.includes(s)), false);

if (failures > 0) {
    console.log(`\n${failures} rehypeMaskAmounts check(s) FAILED`);
    process.exit(1);
}
console.log("\nAll rehypeMaskAmounts checks passed");
