// Checks for ak-0299 (ak-cgxj Freelance phone audit P1s). Static: the layout
// rules that keep money and controls readable at 360 px. No test runner:
//   npx esbuild src/utils/freelancePhone.check.ts --bundle --platform=node --format=esm --packages=external \
//     --outfile=node_modules/.cache/freelancePhone.check.mjs && node node_modules/.cache/freelancePhone.check.mjs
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
const src = (p: string): string => readFileSync(p, "utf8");
/** The body of the first `@media (max-width: 600px)` block that contains `needle`. */
const phoneBlock = (css: string, needle: string): string => {
    let i = css.indexOf("@media (max-width: 600px)");
    while (i !== -1) {
        let depth = 0;
        let j = css.indexOf("{", i);
        const start = j;
        for (; j < css.length; j++) {
            if (css[j] === "{") depth++;
            else if (css[j] === "}" && --depth === 0) break;
        }
        const body = css.slice(start, j);
        if (body.includes(needle)) return body;
        i = css.indexOf("@media (max-width: 600px)", j);
    }
    return "";
};

// ── F3: dashboard Range presets at 360 ──
const dashCss = src("src/components/FreelanceDashboard/FreelanceDashboard.module.scss");
const dashTsx = src("src/components/FreelanceDashboard/FreelanceDashboard.tsx");
const f3 = phoneBlock(dashCss, ".rangeSegment");
check("F3: Range group carries rangeSegment (chart-type toggle untouched)",
    dashTsx.includes('className={`${ownStyles.segment} ${ownStyles.rangeSegment}`} role="group" aria-label="Date range"')
    && /className=\{ownStyles\.segment\} role="group" aria-label="Chart type"/.test(dashTsx));
check("F3: phone Range presets are a full-width 3-column grid", /\.rangeSegment \{[^}]*flex-basis: 100%;[^}]*display: grid;[^}]*grid-template-columns: repeat\(3, minmax\(0, 1fr\)\)/.test(f3));
check("F3: phone Range labels centred in their cells", /\.rangeSegment \.segBtn \{[^}]*justify-content: center/.test(f3));

// ── F1: the editor's sticky total is never cut ──
const formCss = src("src/components/InvoiceCreator/InvoiceForm.module.scss");
const formTsx = src("src/components/InvoiceCreator/InvoiceFormTab.tsx");
const totalRule = (formCss.match(/\.stickyTotal \{[^}]*\}/) || [""])[0];
const valueRule = (formCss.match(/\.stickyTotalValue \{[^}]*\}/) || [""])[0];
check("F1: no ellipsis / overflow clip on the sticky total", !/text-overflow: ellipsis|overflow: hidden/.test(totalRule + valueRule));
check("F1: amount stays on one line", /white-space: nowrap/.test(valueRule));
const f1 = phoneBlock(formCss, ".stickySave {");
check("F1: phone sticky bar = total row, then Preview | Save", /grid-template-areas: "total total" "preview save"/.test(f1));
check("F1: Save spans the row when there's no Preview", /\.stickySave:not\(:has\(\.stickyPreview\)\) \.stickySaveBtn \{\s*grid-column: 1 \/ -1/.test(f1));
check("F1: markup labels the total and wires the grid areas",
    formTsx.includes("<span className={formStyles.stickyTotalLabel}>Total</span>")
    && formTsx.includes("<span className={formStyles.stickyTotalValue}>{money(formData.total)}</span>")
    && formTsx.includes("formStyles.stickyPreview") && formTsx.includes("formStyles.stickySaveBtn"));

// ── F2: the sticky bar never covers the field being typed in ──
const f2 = (() => {
    const i = formCss.indexOf("@media (max-width: 600px) and (pointer: coarse)");
    return i === -1 ? "" : formCss.slice(i, formCss.indexOf("\n}\n", i));
})();
check("F2: on touch phones the bar hides while a keyboard field is focused",
    /\.create:has\(:is\(input:not\([^)]*\[type="checkbox"\][^)]*\), textarea, \[contenteditable="true"\]\):focus\) \.stickySave \{\s*display: none;/.test(f2));
check("F2: checkbox / radio / buttons don't hide it (no keyboard)", /\[type="radio"\], \[type="button"\], \[type="submit"\]/.test(f2));
check("F2: the bar lives inside .create (so :has can see the focus)",
    /<div className=\{formStyles\.create\}>[\s\S]*<div className=\{formStyles\.stickySave\}>/.test(formTsx));

if (failures > 0) {
    console.log(`\n${failures} freelancePhone check(s) FAILED`);
    process.exit(1);
}
console.log("\nAll freelancePhone checks passed");
