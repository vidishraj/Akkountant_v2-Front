// Checks for ak-fbvd: on Transactions the mobile rail overlay and the docked
// transaction detail must never show together. Both switch at ONE breakpoint
// (1000px): at or below it the rail is an overlay and the detail is the
// overlay drawer; above it the rail is a column and the detail may dock.
// Static checks on the shipped source; no test runner:
//   npx esbuild src/pages/Transactions/txBreakpoint.check.ts --bundle --platform=node --format=esm \
//     --outfile=node_modules/.cache/txBreakpoint.check.mjs && node node_modules/.cache/txBreakpoint.check.mjs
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

const tsx = readFileSync("src/pages/Transactions/Transactions.tsx", "utf8");
const scss = readFileSync("src/pages/Transactions/Transaction.module.scss", "utf8");
const drawer = readFileSync("src/components/TransactionDetailDrawer/TransactionDetailDrawer.tsx", "utf8");
const drawerScss = readFileSync("src/components/TransactionDetailDrawer/TransactionDetailDrawer.module.scss", "utf8");

const bp = Number(tsx.match(/const MOBILE_MAX_WIDTH = (\d+);/)?.[1]);
check("Transactions defines one MOBILE_MAX_WIDTH", Number.isFinite(bp) && bp > 0);

// The SCSS that switches the rail/page to the mobile layout uses the same width.
const widths = [...scss.matchAll(/@media[^{]*\((max|min)-width:\s*(\d+)px\)/g)].map((m) => ({kind: m[1], px: Number(m[2])}));
const maxes = widths.filter((w) => w.kind === "max").map((w) => w.px);
check(`page SCSS mobile switch is ${bp}px (max-width)`, maxes.includes(bp));
check("no other page SCSS breakpoint between 900 and 1100px", widths.every((w) => w.px === bp || w.px < 900 || w.px >= 1100));

// isWide (docking allowed) is the exact complement of isMobile: no second width.
check("isWide is derived only from isMobile", /const isWide = !isMobile;/.test(tsx));
check("isMobile is the only width test on the page (one breakpoint)",
    (tsx.match(/innerWidth\s*[<>]=?\s*\w+|matchMedia\(|useMediaQuery\(/g) ?? []).every((m) => /innerWidth\s*<=\s*MOBILE_MAX_WIDTH/.test(m)));
check("the detail docks only when isWide (and the assistant isn't docked)", /const detailDocks = isWide && !agentDocked;/.test(tsx));
check("the drawer gets docked={detailDocks}", /docked=\{detailDocks\}/.test(tsx));

// The drawer itself has no width-based switch that could dock it on its own.
check("the drawer decides docking only from its prop (no own width query)",
    !/innerWidth|matchMedia|useMediaQuery/.test(drawer) && !/@media[^{]*width/.test(drawerScss));

if (failures > 0) {
    console.log(`\n${failures} txBreakpoint check(s) FAILED`);
    process.exit(1);
}
console.log("\nAll txBreakpoint checks passed");
