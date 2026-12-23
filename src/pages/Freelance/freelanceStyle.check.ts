// Checks for ak-71dv freelance-legacy-style-sweep.
// No test runner:
//   npx esbuild src/pages/Freelance/freelanceStyle.check.ts --bundle --platform=node --format=esm \
//     --outfile=node_modules/.cache/freelanceStyle.check.mjs && node node_modules/.cache/freelanceStyle.check.mjs
import {readFileSync} from "node:fs";

let failures = 0;
const check = (label: string, ok: boolean): void => {
    if (ok) { console.log(`ok   ${label}`); return; }
    failures += 1;
    console.log(`FAIL ${label}`);
};
const read = (p: string): string => readFileSync(p, "utf8");
const raw = /#[0-9a-fA-F]{3,8}\b|rgba?\(/;

const shell = read("src/pages/Freelance/Freelance.module.scss");
check("Freelance.module.scss has no hard-coded colours", !raw.test(shell));
for (const c of ["fullPageCard", "tabContainer", "dataTable", "filterBar", "pdfPreview", "freelanceContainer"]) {
    check(`dead legacy class .${c} is gone`, !new RegExp(`\\.${c}\\b`).test(shell));
}
for (const c of ["emptyState", "loadingSpinner", "secondaryBtn", "segTabLabel", "subTabActive"]) {
    check(`class still in use is kept: .${c}`, new RegExp(`\\.${c}\\b`).test(shell));
}
check("CustomerManager.module.scss has no rgba()",
    !/rgba\(/.test(read("src/components/CustomerManager/CustomerManager.module.scss")));
const dd = read("src/components/InvoiceCreator/CustomerDropdown.tsx");
check("default-template marker is the design's bookmark icon, not an emoji", dd.includes("ph-bookmark-simple") && !dd.includes("📋"));
check("customer picker placeholder matches the design", dd.includes("Choose a customer…") && !dd.includes("-- Select a customer"));

if (failures > 0) {
    console.log(`\n${failures} freelanceStyle check(s) FAILED`);
    process.exit(1);
}
console.log("\nAll freelanceStyle checks passed");
