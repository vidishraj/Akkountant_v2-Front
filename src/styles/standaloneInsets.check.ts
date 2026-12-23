// Checks for the standalone safe-area maths (ak-dxx5 TS-2). In an installed
// app on a notched phone, page content, the account popover and dialogs must
// leave room for the insets they are offset or padded by. Static checks on
// the shipped CSS; no test runner:
//   npx esbuild src/styles/standaloneInsets.check.ts --bundle --platform=node --format=esm \
//     --outfile=node_modules/.cache/standaloneInsets.check.mjs && node node_modules/.cache/standaloneInsets.check.mjs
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
const read = (p: string): string => readFileSync(p, "utf8");
// First `selector { ... }` body (no nested braces), comments stripped.
const rule = (css: string, selector: string): string => {
    const clean = css.replace(/\/\*[\s\S]*?\*\//g, "");
    const at = clean.indexOf(`${selector} {`);
    return at < 0 ? "" : clean.slice(at, clean.indexOf("}", at) + 1);
};
const maxHeight = (body: string): string => /max-height:\s*([^;]+);/.exec(body)?.[1] ?? "";

// T2: page content clears the notch in landscape.
const base = read("src/styles/mobile-baseline.css");
const content = rule(base, ".layout > .content");
check("content pads the left inset", /padding-left:\s*env\(safe-area-inset-left\)/.test(content));
check("content pads the right inset", /padding-right:\s*env\(safe-area-inset-right\)/.test(content));
check("content inset uses longhands (docked padding-right still wins)", !/padding:\s/.test(content));
const indexCss = read("src/index.css");
check("docked assistant lane rule outranks it", /body\.agent-docked \.layout > \.content\s*{[^}]*padding-right:\s*384px/.test(indexCss));

// T4: .dialog max-height subtracts what the backdrop pads.
const dlg = maxHeight(rule(base, ".dialog"));
check(".dialog max-height subtracts the top inset", /100dvh[^;]*-\s*max\(var\(--space-4\),\s*env\(safe-area-inset-top\)\)/.test(dlg));
check(".dialog max-height subtracts the bottom inset", /-\s*max\(var\(--space-4\),\s*env\(safe-area-inset-bottom\)\)/.test(dlg));
const backdrop = rule(base, ".dialog-backdrop");
check(".dialog-backdrop still pads the same insets", /max\(var\(--space-4\),\s*env\(safe-area-inset-top\)\)[\s\S]*max\(var\(--space-4\),\s*env\(safe-area-inset-bottom\)\)/.test(backdrop));

// T4: Kite connect dialog — same maths on its own backdrop/panel.
const kite = read("src/components/Header/KiteConnectDialog.module.scss");
const kBack = rule(kite, ".backdrop");
for (const side of ["top", "right", "bottom", "left"]) {
    check(`Kite backdrop pads the ${side} inset`, new RegExp(`max\\(20px,\\s*env\\(safe-area-inset-${side}\\)\\)`).test(kBack));
}
const kMax = maxHeight(rule(kite, ".panel"));
check("Kite panel max-height subtracts top + bottom insets", /100dvh\s*-\s*max\(20px,\s*env\(safe-area-inset-top\)\)\s*-\s*max\(20px,\s*env\(safe-area-inset-bottom\)\)/.test(kMax));

// T3: header popover starts below the top inset; its height must allow for it.
const header = read("src/components/Header/Header.module.scss");
const pop = rule(header, "%popover");
check("popover is offset by the top inset", /top:\s*calc\(52px \+ env\(safe-area-inset-top\)\)/.test(pop));
const pMax = maxHeight(pop);
check("popover max-height subtracts the top inset", /100dvh[^;]*-\s*env\(safe-area-inset-top\)/.test(pMax));
check("popover max-height subtracts the bottom inset", /-\s*env\(safe-area-inset-bottom\)/.test(pMax));

if (failures > 0) {
    console.log(`\n${failures} standaloneInsets check(s) FAILED`);
    process.exit(1);
}
console.log("\nAll standaloneInsets checks passed");
