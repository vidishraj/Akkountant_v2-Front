// Checks for the Assistant drawer in short landscape (ak-dxx5 TS-3). At 844x390
// the header, history row, chips and composer left ~110px for messages. Static
// checks on the shipped SCSS; no test runner:
//   npx esbuild src/components/AgentChat/drawerShortLandscape.check.ts --bundle --platform=node --format=esm \
//     --outfile=node_modules/.cache/drawerShortLandscape.check.mjs && node node_modules/.cache/drawerShortLandscape.check.mjs
import {readFileSync} from "node:fs";

let failures = 0;
const check = (label: string, ok: boolean): void => {
    if (ok) {
        console.log(`ok   ${label}`);
        return;
    }
    failures += 1;
    console.log(`FAIL ${label}`);
};
// Body of the first `@media <query> {` block (brace-matched), or "".
const media = (css: string, query: string): string => {
    const at = css.indexOf(`@media ${query} {`);
    if (at < 0) return "";
    let depth = 0;
    for (let i = css.indexOf("{", at); i < css.length; i += 1) {
        if (css[i] === "{") depth += 1;
        if (css[i] === "}" && --depth === 0) return css.slice(at, i + 1);
    }
    return "";
};
// A selector body (no nested braces) inside a block, or "".
const sel = (body: string, selector: string): string => {
    const at = body.indexOf(`${selector} {`);
    return at < 0 ? "" : body.slice(at, body.indexOf("}", at) + 1);
};

const scss = readFileSync("src/components/AgentChat/AgentChat.module.scss", "utf8");
const short = media(scss, "(max-height: 500px)");
check("drawer has a short-landscape (max-height: 500px) block", short.length > 0);
check("subtitle hidden in short landscape", /display:\s*none/.test(sel(short, ".headerSub")));
check("header padding tightened", /padding:\s*4px/.test(sel(short, ".header")));
check("prompt chips stay on one scrolling row", /flex-wrap:\s*nowrap/.test(sel(short, ".promptChips")) && /overflow-x:\s*auto/.test(sel(short, ".promptChips")));
const composer = sel(short, ".inputArea .textInput");
check("composer beats nocturne textarea.input min-height (two-class selector)", /min-height:\s*44px/.test(composer));
check("composer capped at 72px", /max-height:\s*72px/.test(composer));
check("composer keeps the home-indicator inset", /padding-bottom:\s*calc\(6px \+ env\(safe-area-inset-bottom\)\)/.test(sel(short, ".inputArea")));
// The title (the drawer's name) is never hidden.
check("title not hidden", !/\.headerTitle\s*\{[^}]*display:\s*none/.test(short));

if (failures > 0) {
    console.log(`\n${failures} drawerShortLandscape check(s) FAILED`);
    process.exit(1);
}
console.log("\nAll drawerShortLandscape checks passed");
