// Checks for ak-38wg #10 (keyboard reach): the customer email viewer gets the
// shared modal hook, and Sign doc text boxes can be placed by typed X/Y.
// No test runner; run from the repo root:
//   npx esbuild src/utils/freelanceA11y.check.ts --bundle --platform=node --format=esm \
//     --outfile=/home/opc/data/tmp/freelanceA11y.check.mjs && node /home/opc/data/tmp/freelanceA11y.check.mjs
import {readFileSync} from "node:fs";
import {A4_MM, clampSignaturePos, clampTextPos, round1} from "./signPlacement.ts";

let failures = 0;
const check = (label: string, actual: unknown, expected: unknown): void => {
    if (JSON.stringify(actual) === JSON.stringify(expected)) {
        console.log(`ok   ${label}`);
        return;
    }
    failures += 1;
    console.log(`FAIL ${label}: got ${JSON.stringify(actual)}, want ${JSON.stringify(expected)}`);
};

const cdm = readFileSync("src/components/CustomerManager/CustomerDetailModal.tsx", "utf8");
check("email viewer uses useModalA11y on its own panel",
    /useModalA11y\(\{\s*open: viewingEmail !== null,\s*panelRef: emailViewerRef/.test(cdm), true);
check("email viewer: phone Back closes just the viewer",
    /panelRef: emailViewerRef[\s\S]{0,80}onBack: \(\) => \{\s*setViewingEmail\(null\)/.test(cdm), true);
check("viewer panel still carries the ref + dialog role",
    /ref=\{emailViewerRef\}[\s\S]{0,120}role="dialog"/.test(cdm), true);

const ds = readFileSync("src/components/DocumentSigner/DocumentSigner.tsx", "utf8");
check("each text box has a labelled X input", /<label htmlFor=\{`dtext-\$\{box\.id\}-x`\}>Text \{i \+ 1\} X \(mm\)<\/label><input id=\{`dtext-\$\{box\.id\}-x`\}/.test(ds), true);
check("each text box has a labelled Y input", /<label htmlFor=\{`dtext-\$\{box\.id\}-y`\}>Text \{i \+ 1\} Y \(mm\)<\/label><input id=\{`dtext-\$\{box\.id\}-y`\}/.test(ds), true);
check("typed X/Y update the same box state the drag uses", /setTextPos\(box\.id, 'x'[\s\S]*setTextPos\(box\.id, 'y'/.test(ds) && /updateTextBox\(id, \{\[k\]: round1\(n\)\}\)/.test(ds), true);
check("non-numeric typing is ignored (no NaN position)", /const setTextPos[\s\S]{0,120}Number\.isFinite\(n\)/.test(ds), true);
check("text inputs are told apart for screen readers", /aria-label=\{`Text \$\{i \+ 1\} on page`\}/.test(ds), true);

// ── review m1: Tab out of the email-body iframe comes back into the viewer ──
check("m1: a focus sentinel after the body sends focus back to the first control",
    /className=\{styles\.focusSentinel\}\s*onFocus=\{\(\) => emailViewerRef\.current\?\.querySelector<HTMLElement>\('button'\)\?\.focus\(\)\}/.test(cdm), true);
check("m1: sentinel is tab-focusable and comes after the iframe", (() => {
    const i = cdm.indexOf('title="Email content"'), j = cdm.indexOf("styles.focusSentinel");
    return i > 0 && j > i && /tabIndex=\{0\}\s*className=\{styles\.focusSentinel\}/.test(cdm);
})(), true);

// ── review m2: typed X/Y obey the drag bounds ──
check("m2: text x clamps to 2..W-10, y to 2..H-5 (A4)", [clampTextPos(-5, -5, A4_MM), clampTextPos(500, 500, A4_MM), clampTextPos(50, 60, A4_MM)], [{x: 2, y: 2}, {x: 200, y: 292}, {x: 50, y: 60}]);
check("m2: text bounds follow the real page (Letter-ish 215.9 x 279.4)", clampTextPos(999, 999, {width: 215.9, height: 279.4}), {x: 205.9, y: 274.4});
check("m2: signature clamps like SignaturePlacer.clampPosition", clampSignaturePos({x: 200, y: 290, width: 50, height: 20}, A4_MM), {x: 158, y: 275, width: 50, height: 20});
check("m2: signature size floor/ceiling", clampSignaturePos({x: 20, y: 20, width: 5, height: 1}, A4_MM), {x: 20, y: 20, width: 15, height: 5});
const placer = readFileSync("src/components/InvoiceSigner/SignaturePlacer.tsx", "utf8");
check("m2: helper formula is the placer's formula", /x: Math\.max\(2, Math\.min\(x, pageDims\.width - w - 2\)\)/.test(placer) && /Math\.max\(2, Math\.min\(textDragRef\.current\.startX \+ dx, pageDims\.width - 10\)\)/.test(placer), true);
check("m2: placer reports the page size up", /onPageDimsRef\.current\?\.\(dimsMm\)/.test(placer) && /onPageDims=\{setPageMm\}/.test(ds), true);
check("m2: signature inputs clamp on blur", (ds.match(/onBlur=\{clampPos\}/g) || []).length, 4);
check("m2: text inputs clamp on blur", (ds.match(/onBlur=\{\(\) => clampTextBox\(box\.id\)\}/g) || []).length, 2);
check("m2: signing clamps again against the real page", /const sig = clampSignaturePos\(signaturePosition, signPage\)/.test(ds) && /const at = clampTextPos\(box\.x, box\.y, signPage\)/.test(ds), true);

// ── review m3: one decimal, step 0.1 ──
check("m3: round1", [round1(12.345), round1(12.35), round1(7), round1(-0.04)], [12.3, 12.4, 7, -0]);
check("m3: all six mm inputs show one decimal with step 0.1", (ds.match(/step=\{0\.1\} value=\{round1\(/g) || []).length, 6);

if (failures > 0) {
    console.log(`\n${failures} freelanceA11y check(s) FAILED`);
    process.exit(1);
}
console.log("\nAll freelanceA11y checks passed");
