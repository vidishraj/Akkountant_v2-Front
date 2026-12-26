// Checks for ak-38wg #10 (keyboard reach): the customer email viewer gets the
// shared modal hook, and Sign doc text boxes can be placed by typed X/Y.
// No test runner; run from the repo root:
//   npx esbuild src/utils/freelanceA11y.check.ts --bundle --platform=node --format=esm \
//     --outfile=/home/opc/data/tmp/freelanceA11y.check.mjs && node /home/opc/data/tmp/freelanceA11y.check.mjs
import {readFileSync} from "node:fs";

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
check("typed X/Y update the same box state the drag uses", /setTextPos\(box\.id, 'x'[\s\S]*setTextPos\(box\.id, 'y'/.test(ds) && /updateTextBox\(id, \{\[k\]: n\}\)/.test(ds), true);
check("non-numeric typing is ignored (no NaN position)", /const setTextPos[\s\S]{0,120}Number\.isFinite\(n\)/.test(ds), true);
check("text inputs are told apart for screen readers", /aria-label=\{`Text \$\{i \+ 1\} on page`\}/.test(ds), true);

if (failures > 0) {
    console.log(`\n${failures} freelanceA11y check(s) FAILED`);
    process.exit(1);
}
console.log("\nAll freelanceA11y checks passed");
