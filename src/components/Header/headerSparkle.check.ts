// ak-wxzw (F11): the icon-only header must not show two identical sparkles. Run:
//   npx esbuild src/components/Header/headerSparkle.check.ts --bundle --platform=node \
//     --format=esm --outfile=node_modules/.cache/headerSparkle.check.mjs \
//     && node node_modules/.cache/headerSparkle.check.mjs
import {readFileSync} from "node:fs";

let failures = 0;
const check = (label: string, actual: unknown, expected: unknown): void => {
    if (JSON.stringify(actual) === JSON.stringify(expected)) {
        console.log(`ok   ${label}`);
        return;
    }
    failures++;
    console.log(`FAIL ${label}\n     expected ${JSON.stringify(expected)}\n     actual   ${JSON.stringify(actual)}`);
};

const tsx = readFileSync("src/components/Header/Header.tsx", "utf8");
const scss = readFileSync("src/components/Header/Header.module.scss", "utf8");

const icons = /const PAGE_ASSISTANT_ICON[^=]*=\s*\{([^}]*)\}/.exec(tsx)?.[1] ?? "";
const iconOf = (k: string) => new RegExp(`${k}:\\s*"(ph-[a-z-]+)"`).exec(icons)?.[1] ?? null;
for (const k of ["transaction", "investment", "freelance"]) {
    const icon = iconOf(k);
    check(`${k} page pill has an area icon`, typeof icon === "string", true);
    check(`${k} area icon is not the sparkle`, icon !== "ph-sparkle", true);
}
check("page pill renders the wide sparkle and the narrow area icon",
    tsx.includes("ph ph-sparkle ${styles.pillIconWide}") && tsx.includes("${PAGE_ASSISTANT_ICON[activeAgentType]} ${styles.pillIconNarrow}"), true);
check("n1 phone Menu page-assistant entry uses the area icon, not a sparkle",
    /compact && activeAgentType && \([\s\S]{0,1200}<i className=\{`ph \$\{PAGE_ASSISTANT_ICON\[activeAgentType\]\}`\} aria-hidden="true"\/>\s*\{ASSISTANT_LABEL\[activeAgentType\]\}/.test(tsx), true);
check("n1 only the main Assistant renders a sparkle", (tsx.match(/ph ph-sparkle/g) || []).length, 2);
// Set 3 (5b9961da) short name: kept next to the area icon, but only from 681px.
check("short name sits beside the area icon on the page pill",
    /\$\{styles\.pillIconNarrow\}`\} aria-hidden\/>\s*<span>\{ASSISTANT_LABEL\[activeAgentType\]\}<\/span>[\s\S]{0,120}className=\{styles\.pillShort\}/.test(tsx), true);
check("short name shows only at 681-1240px (overflowed at 601-655)",
    /\.pillShort \{\s*display: none;[\s\S]{0,80}@media \(min-width: 681px\) and \(max-width: 1240px\) \{\s*display: inline;/.test(scss), true);
check("main Assistant keeps a plain sparkle",
    /target: "main"\}\)\}[\s\S]{0,200}<i className="ph ph-sparkle" aria-hidden\/>/.test(tsx), true);

const pill = scss.slice(scss.indexOf(".assistantPill {"));
const at = (q: string) => pill.slice(pill.indexOf(q), pill.indexOf(q) + 400);
check("narrow icon hidden by default", /\.pillIconNarrow\s*\{\s*display:\s*none/.test(pill), true);
check("≤1240px hides label + sparkle, shows area icon",
    /\.pillIconWide\s*\{\s*display:\s*none/.test(at("max-width: 1240px")) && /\.pillIconNarrow\s*\{\s*display:\s*inline/.test(at("max-width: 1240px")), true);
check("≤1400px beside the Ask input does the same",
    /& \.pillIconWide\s*\{\s*display:\s*none/.test(at("max-width: 1400px")) && /& \.pillIconNarrow\s*\{\s*display:\s*inline/.test(at("max-width: 1400px")), true);

if (failures) {
    console.log(`\n${failures} headerSparkle check(s) failed`);
    process.exit(1);
}
console.log("\nAll headerSparkle checks passed");
