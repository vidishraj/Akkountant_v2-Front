// Checks for ak-cgxj P3-A (phone polish, CSS/markup). No test runner:
//   npx esbuild src/styles/cgxjP3a.check.ts --bundle --platform=node --format=esm \
//     --outfile=/tmp/cgxjP3a.check.mjs && node /tmp/cgxjP3a.check.mjs
// Run from the repo root.
import {readFileSync} from "node:fs";

let failures = 0;
const check = (label: string, ok: boolean): void => {
    if (ok) { console.log(`ok   ${label}`); return; }
    failures += 1;
    console.log(`FAIL ${label}`);
};
const read = (p: string): string => readFileSync(p, "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
/** Declarations of the first top-level `selector {…}` block (one nesting level allowed). */
const block = (css: string, selector: string): string => {
    const at = css.search(new RegExp(`(^|\\n)${selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*\\{`));
    if (at < 0) return "";
    let i = css.indexOf("{", at) + 1;
    let depth = 1;
    const start = i;
    for (; i < css.length && depth > 0; i++) {
        if (css[i] === "{") depth++;
        else if (css[i] === "}") depth--;
    }
    return css.slice(start, i - 1);
};

// A1: edge-to-edge overlays clear the notch / home bar in the installed app.
const drawer = read("src/components/TransactionDetailDrawer/TransactionDetailDrawer.module.scss");
const drawerBlock = block(drawer, ".drawer");
for (const side of ["top", "right", "bottom"]) {
    check(`txn drawer pads safe-area-inset-${side}`, new RegExp(`padding-${side}:\\s*env\\(safe-area-inset-${side}`).test(drawerBlock));
}
check("docked txn drawer drops the top inset (sits under the header)", /padding-top:\s*0\b/.test(block(drawer, ".drawerDocked")));
const txn = read("src/pages/Transactions/Transaction.module.scss");
const sidebarMobile = block(txn, ".sidebarMobile");
for (const side of ["top", "right", "bottom"]) {
    check(`mobile filter sidebar pads safe-area-inset-${side}`, new RegExp(`padding-${side}:\\s*calc\\(16px \\+ env\\(safe-area-inset-${side}`).test(sidebarMobile));
}

// A2: dialog heights in dvh (vh kept first as the fallback).
const odd = block(read("src/components/MSNHome/ObjectDetailsDialog.module.scss"), ".panel");
check("ObjectDetailsDialog panel max-height in dvh", /max-height:\s*calc\(100dvh - 40px\)/.test(odd));
check("ObjectDetailsDialog dvh comes after the vh fallback", odd.indexOf("100vh") < odd.indexOf("100dvh"));
const wd = read("src/components/WealthDigest/WealthDigest.module.scss");
const archive = block(wd, ".archivePanel");
check("Digest archive panel max-height in dvh", /max-height:\s*80dvh/.test(archive) && archive.indexOf("80vh") < archive.indexOf("80dvh"));

// A3: card grids never force a 260px column into a narrower box.
check("Watchlist grid uses minmax(min(100%, 260px), 1fr)",
    /minmax\(min\(100%,\s*260px\),\s*1fr\)/.test(block(read("src/components/Watchlist/Watchlist.module.scss"), ".grid")));
check("MF SIP grid uses minmax(min(100%, 260px), 1fr)",
    /minmax\(min\(100%,\s*260px\),\s*1fr\)/.test(block(read("src/components/MSNHome/MSNHome.module.scss"), ".mfSipGrid")));

// A4: a money tile value is never "…" and never split mid-number (one line,
// a long figure shrinks to the tile); the digest title steps down on phones.
const fitsTile = /font-size:\s*min\([^;]*calc\(100cqi \/ \(var\(--tile-chars, 1\) \* 0\.6\)\)/;
const supports = block(wd, "@supports (font-size: 1cqi)");
check("fit-to-tile sizes live only inside @supports (font-size: 1cqi)",
    supports.length > 0 && (wd.match(/100cqi/g) ?? []).length === (supports.match(/100cqi/g) ?? []).length);
for (const [sel, plain] of [[".tileValue", "22px"], [".tileValueHero", "var(--hero-size)"]] as const) {
    const b = block(wd, sel);
    check(`${sel}: not truncated with an ellipsis or clipped`, !/text-overflow:\s*ellipsis/.test(b) && !/overflow:\s*hidden/.test(b));
    check(`${sel}: never breaks mid-number`, /white-space:\s*nowrap/.test(b) && !/overflow-wrap|word-break/.test(b));
    check(`${sel}: plain design size outside @supports`, b.includes(`font-size: ${plain};`) && !b.includes("cqi"));
    check(`${sel}: a long figure shrinks to the tile width (in @supports)`, fitsTile.test(block(supports, `  ${sel}`) || block(supports.replace(/\n\s+/g, "\n"), sel)));
}
check("Digest tile is the size container", /container-type:\s*inline-size/.test(block(wd, ".tile")));
check("StatTile passes the figure length", /"--tile-chars": value\.length/.test(readFileSync("src/components/WealthDigest/StatTile.tsx", "utf8")));
check("Digest title is smaller under 480px", /@media \(max-width: 480px\)\s*\{\s*font-size:\s*24px/.test(block(wd, ".headerTitle")));

// A5: the crash screen's message wraps.
const eb = readFileSync("src/components/ErrorBoundary.tsx", "utf8");
// fkqi F48: the line is generic copy now (never the raw message); it still wraps.
check("ErrorBoundary message wraps long strings", /overflowWrap: 'anywhere'\}\}>\{errorBoundaryDetail\(this\.state\.error\)\}/.test(eb));

if (failures) {
    console.log(`\n${failures} check(s) failed`);
    process.exit(1);
}
console.log("\nall cgxj P3-A checks passed");
