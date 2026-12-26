// Checks for the Freelance Manage table at tablet width (ak-dxx5 TS-4): the
// 900px table scrolls in its wrapper, so Actions stays pinned to the right
// edge. cgxj T9 m2: the pin keys on the wrapper's width (container query), so
// it holds with the assistant docked at 1100-1300px too. Static checks on the shipped SCSS; no test runner:
//   npx esbuild src/components/InvoiceManager/manageTableTablet.check.ts --bundle --platform=node --format=esm \
//     --outfile=node_modules/.cache/manageTableTablet.check.mjs && node node_modules/.cache/manageTableTablet.check.mjs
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

const scss = readFileSync("src/components/InvoiceManager/InvoiceManager.module.scss", "utf8");
const band = media(scss, "(min-width: 721px)");
check("pin block exists above the phone cards (>=721px)", band.length > 0);
check("pin keys on the wrapper narrower than the 900px table, not the viewport",
    band.includes("@container invoiceTable (max-width: 899.98px) {") && /\.table \{\s*min-width: 900px;/.test(scss));
check("the table wrapper is the invoiceTable container",
    /\.tableWrap \{[^}]*container: invoiceTable \/ inline-size;/.test(scss));
// T9 review n2: the old viewport band survives only as the no-container-query fallback.
const fallback = (() => {
    const at = scss.indexOf("@supports not (container-type: inline-size) {");
    if (at < 0) return "";
    let depth = 0;
    for (let i = scss.indexOf("{", at); i < scss.length; i += 1) {
        if (scss[i] === "{") depth += 1;
        if (scss[i] === "}" && --depth === 0) return scss.slice(at, i + 1);
    }
    return "";
})();
check("fallback: viewport 721-1100 pin where container queries are unsupported",
    fallback.includes("@media (min-width: 721px) and (max-width: 1100px) {") && /position:\s*sticky/.test(sel(fallback, ".table td.cActions")));
check("the viewport band appears only inside that fallback",
    scss.split("@media (min-width: 721px) and (max-width: 1100px)").length === 2 && fallback.length > 0);
const pinned = sel(band, ".table td.cActions");
check("Actions cells sticky", /position:\s*sticky/.test(pinned) && /right:\s*0/.test(pinned));
check("Actions header pinned with them", /\.table th:last-child,\s*\.table td\.cActions/.test(band));
check("pinned cells are opaque (rows scroll under)", /background:\s*var\(--color-bg\)/.test(pinned));
check("pinned cells repaint the row rule", /inset 0 -1px 0/.test(pinned));
check("selected rows keep their tint on the pinned cell", /\.rowSelected td\.cActions\s*\{[^}]*color-mix\(in srgb, var\(--color-accent\) 6%/.test(band));
// The band stops where the phone card layout (ak-adlq, <=720px) starts.
check("phone card layout still at max-width: 720px", scss.includes("@media (max-width: 720px) {"));
check("last header column is Actions", /<th className=\{ownStyles\.center\}>Actions<\/th>\s*<\/tr>/.test(readFileSync("src/components/InvoiceManager/InvoiceManager.tsx", "utf8")));

if (failures > 0) {
    console.log(`\n${failures} manageTableTablet check(s) FAILED`);
    process.exit(1);
}
console.log("\nAll manageTableTablet checks passed");
