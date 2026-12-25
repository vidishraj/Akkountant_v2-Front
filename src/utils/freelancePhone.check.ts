// Checks for ak-0299 (ak-cgxj Freelance phone audit P1s). Static: the layout
// rules that keep money and controls readable at 360 px. No test runner:
//   npx esbuild src/utils/freelancePhone.check.ts --bundle --platform=node --format=esm --packages=external \
//     --outfile=node_modules/.cache/freelancePhone.check.mjs && node node_modules/.cache/freelancePhone.check.mjs
import {readFileSync} from "node:fs";
import {customerLabel} from "./customerLabel.ts";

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
/** Value form for the ak-8kb3 checks. */
const eq = (label: string, actual: unknown, expected: unknown): void => {
    const ok = JSON.stringify(actual) === JSON.stringify(expected);
    check(ok ? label : `${label}: got ${JSON.stringify(actual)}, want ${JSON.stringify(expected)}`, ok);
};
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

// ── ak-8kb3 (cgxj freelance phone P2/P3). Synthetic data only. ──
// F6: company only when it adds something.
eq("F6 name repeated as company → no company", customerLabel({name: "Synthetic Widgets GmbH", company: "Synthetic Widgets GmbH"}),
    {name: "Synthetic Widgets GmbH", company: null, full: "Synthetic Widgets GmbH"});
eq("F6 company contained in name → no company", customerLabel({name: "Synthetic Widgets GmbH (Berlin)", company: "synthetic widgets gmbh"}).company, null);
eq("F6 different company kept", customerLabel({name: "Jane Sample", company: "Fictional Fintech Pvt Ltd"}),
    {name: "Jane Sample", company: "Fictional Fintech Pvt Ltd", full: "Jane Sample · Fictional Fintech Pvt Ltd"});
// ak-8kb3 m2: drop only on equality or when the NAME carries the company as whole words.
eq("m2 company that contains the name is kept", customerLabel({name: "Jo", company: "Jo Studios"}).company, "Jo Studios");
eq("m2 company inside a longer word of the name is kept", customerLabel({name: "Acmeco Labs", company: "Acme"}).company, "Acme");
eq("m2 equality ignores case and spacing", customerLabel({name: "Placeholder  Studios", company: "placeholder studios"}).company, null);
eq("m2 whole-word company in the name is dropped", customerLabel({name: "Jane Sample, Fictional Fintech", company: "Fictional Fintech"}).company, null);
eq("m2 regex characters in a company are literal", customerLabel({name: "Example (Pty) Ltd", company: "(Pty)"}).company, null);
// ak-8kb3 review n1: pin hasWholeWords' lookbehind and its escaping.
eq("n1 lookbehind: a company glued to the end of a longer word is kept", customerLabel({name: "XAcme Labs", company: "Acme"}).company, "Acme");
{
    const label = (name: string, company: string): string | null => {
        try {
            return customerLabel({name, company}).company;
        } catch {
            return "threw";
        }
    };
    eq("n1 escape: 'C++' never throws; a whole-word match drops it, otherwise it's kept",
        [label("Studio C++ Labs", "C++"), label("Jane Sample", "C++")], [null, "C++"]);
}
eq("F6 blank name falls back", customerLabel({name: " ", company: null}).name, "Customer");

const dd = src("src/components/InvoiceCreator/CustomerDropdown.tsx");
eq("F6 trigger has no literal '(company)'", /\(\{selectedCustomer\.company\}\)/.test(dd), false);
eq("F6/F10 trigger title + aria-label use the full label", /title=\{selectedCustomer \? customerLabel\(selectedCustomer\)\.full : undefined\}/.test(dd), true);
eq("F10 option title", /title=\{customerLabel\(customer\)\.full\}/.test(dd), true);
const ddCss = src("src/components/InvoiceCreator/CustomerDropdown.module.scss");
eq("F7 option lines capped at the row", /\.customerName,\n\s+\.customerCompany,\n\s+\.customerEmail \{\n\s+max-width: 100%;/.test(ddCss), true);
eq("F6 phone stacks the company", /@media \(max-width: 600px\) \{\n\s+\.triggerInfo \{\n\s+flex-direction: column;/.test(ddCss), true);

// F5
const mCss = src("src/components/InvoiceManager/InvoiceManager.module.scss");
eq("F5 client spans the row", /"\. client client"/.test(mCss) && !/"\. client status"/.test(mCss), true);
// F5 actions: ak-t2ps's flex row (2px gap, 8px touch padding) keeps the four on one row; no grid here.
eq("F5 actions stay one flex row (ak-t2ps)", /\.table td\.cActions \{\s*grid-area: actions;\s*display: flex;\s*flex-wrap: wrap;\s*gap: 2px;/.test(mCss) && /\.rowBtn \{\s*min-height: 44px;[\s\S]{0,200}padding: 0 8px;/.test(mCss), true);
eq("F5 Sort/Currency fold on phones", /\.filters:not\(\.filtersOpen\) \.fSort,/.test(mCss), true);
eq("F5 themed checkbox", /accent-color: var\(--color-accent\);/.test(mCss), true);
const m = src("src/components/InvoiceManager/InvoiceManager.tsx");
eq("F5 folded filters flagged when non-default", /phoneFoldedActive = currencyFilter !== "all" \|\| `\$\{sortBy\}-\$\{sortOrder\}` !== "created_at-desc"/.test(m), true);

// F4
const form = src("src/components/InvoiceCreator/InvoiceFormTab.tsx");
eq("F4 top Save hidden on phones (sticky saves)", /formStyles\.topSave/.test(form) && /\.topSave \{\n\s+display: none;|\.editingLabelPlain,\n\s+\.topSave \{\n\s+display: none;/.test(src("src/components/InvoiceCreator/InvoiceForm.module.scss")), true);
eq("F4 sticky Save block untouched", /<div className=\{formStyles\.stickySave\}>/.test(form), true);
const fl = src("src/pages/Freelance/Freelance.tsx");
eq("F4 header CTA flagged on Create", /invoiceSub === "create" \? styles\.onCreate : ""/.test(fl), true);
const flCss = src("src/pages/Freelance/Freelance.module.scss");
// ak-8kb3 n1: the flag hides the header "New invoice" CTA, on phones only.
eq("n1 phone CSS hides the header CTA on Create", /\.onCreate \.newInvoiceBtn \{\s*display: none;/.test(phoneBlock(flCss, ".onCreate .newInvoiceBtn")), true);
eq("n1 no hide rule outside the phone block", (flCss.match(/\.onCreate \.newInvoiceBtn/g) || []).length, 1);
eq("n1 the CTA carries newInvoiceBtn inside the flagged head", /styles\.onCreate[\s\S]*className=\{[^}]*styles\.newInvoiceBtn/.test(fl), true);
// ak-8kb3 m1: while F2 hides the sticky bar, the top Save shows (same selector).
{
    const formScss = src("src/components/InvoiceCreator/InvoiceForm.module.scss");
    const sel = (target: string) => {
        const m = new RegExp(`(\\.create:has\\([^\\n]*\\):focus\\)) \\.${target} \\{\\s*display: ([a-z-]+);`).exec(formScss);
        return m ? {sel: m[1], display: m[2]} : null;
    };
    const bar = sel("stickySave");
    const top = sel("topSave");
    eq("m1 top Save rule exists and shows the button", top?.display, "inline-flex");
    eq("m1 same focus selector as the F2 bar hide", top?.sel === bar?.sel && !!bar, true);
    eq("m1 top Save rule comes after the phone hide (wins the cascade)", formScss.lastIndexOf(".topSave {") > formScss.indexOf(".editingLabelPlain,"), true);
}
eq("F4 sub-tabs one row on phones", /@media \(max-width: 600px\) \{\n\s+\.subTabBar \{\n\s+flex-wrap: nowrap;/.test(flCss), true);
// F8 / F9
eq("F8 touch text inputs 44px", /\.page input:not\(\[type="checkbox"\]\)[^{]*\{\n\s+min-height: 44px;/.test(flCss), true);
eq("F9 main landmark", /<main className=\{styles\.shellContent\}>/.test(fl) && /<\/main>/.test(fl), true);

if (failures > 0) {
    console.log(`\n${failures} freelancePhone check(s) FAILED`);
    process.exit(1);
}
console.log("\nAll freelancePhone checks passed");
