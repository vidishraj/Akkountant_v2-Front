// Checks for the header collapse band (ak-dxx5 TS-1). At 1001-1199px (iPad
// landscape) the full header row overflowed and coarse-pointer overflow-x:hidden
// clipped the eye, bell and avatar. Every collapse rule must share one point,
// raised to 1240px. Static checks on the shipped SCSS; no test runner:
//   npx esbuild src/components/Header/headerCollapse.check.ts --bundle --platform=node --format=esm \
//     --outfile=node_modules/.cache/headerCollapse.check.mjs && node node_modules/.cache/headerCollapse.check.mjs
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

const COLLAPSE = 1240;
const scss = readFileSync("src/components/Header/Header.module.scss", "utf8");

// Body of a top-level rule, by brace matching from its selector.
const block = (selector: string): string => {
    const at = scss.search(new RegExp(`^${selector.replace(".", "\\.")}\\s*\\{`, "m"));
    if (at < 0) return "";
    let depth = 0;
    for (let i = scss.indexOf("{", at); i < scss.length; i += 1) {
        if (scss[i] === "{") depth += 1;
        if (scss[i] === "}" && --depth === 0) return scss.slice(at, i + 1);
    }
    return "";
};
// The body of `@media ... (max-width: Npx)` inside a block, or "".
const mq = (body: string, px: number): string => {
    const m = new RegExp(`@media[^{]*\\(max-width:\\s*${px}px\\)\\s*\\{([^{}]*(?:\\{[^{}]*\\}[^{}]*)*)\\}`).exec(body);
    return m?.[1] ?? "";
};

check("no 1000px collapse rule left in the header", !/max-width:\s*1000px/.test(scss));
check(`full nav hides at ≤${COLLAPSE}px`, /display:\s*none/.test(mq(block(".navFull"), COLLAPSE)));
check(`Menu button shows at ≤${COLLAPSE}px`, /display:\s*inline-flex/.test(mq(block(".menuBtn"), COLLAPSE)));
check(`assistant pills go icon-only at ≤${COLLAPSE}px`, /span\s*\{\s*display:\s*none/.test(mq(block(".assistantPill"), COLLAPSE)));
check(`Ask input hides at ≤${COLLAPSE}px`, /display:\s*none/.test(mq(block(".agentInputHost"), COLLAPSE)));
check(`Kite chip drops its label at ≤${COLLAPSE}px`, /span\s*\{\s*display:\s*none/.test(mq(block(".kiteReconnectPill"), COLLAPSE)));
check("Ask input has no shrink rule inside the collapsed band", !/max-width:\s*1200px/.test(block(".agentInputHost")));
// Just above the collapse the Ask input was squeezed to 15-75px; with it on
// the row, the pills go icon-only up to 1400px (other pages keep labels).
check("pills icon-only next to the Ask input up to 1400px", /\.header:has\(\.agentInputHost\) & span\s*\{\s*display:\s*none/.test(mq(block(".assistantPill"), 1400)));

// Out of scope: Transactions' own isMobile split (ak-fbvd) stays at 1000.
const tx = readFileSync("src/pages/Transactions/Transactions.tsx", "utf8");
// Either the literal form, or ak-fbvd's named constant that isMobile reads.
const literal = /innerWidth <= 1000\b/.test(tx);
const named = /const MOBILE_MAX_WIDTH = 1000;/.test(tx) && /innerWidth <= MOBILE_MAX_WIDTH\b/.test(tx);
check("Transactions isMobile breakpoint untouched (1000)", literal || named);

if (failures > 0) {
    console.log(`\n${failures} headerCollapse check(s) FAILED`);
    process.exit(1);
}
console.log("\nAll headerCollapse checks passed");
