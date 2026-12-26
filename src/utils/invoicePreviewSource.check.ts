// Checks for ak-38wg (P1): the PDF preview shows the form's unsaved edits and
// never swaps in a refetched saved copy. Static wiring checks; run from the repo root:
//   npx esbuild src/utils/invoicePreviewSource.check.ts --bundle --platform=node --format=esm \
//     --outfile=/home/opc/data/tmp/invoicePreviewSource.check.mjs && node /home/opc/data/tmp/invoicePreviewSource.check.mjs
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

const creator = readFileSync("src/components/InvoiceCreator/InvoiceCreator.tsx", "utf8");
const form = readFileSync("src/components/InvoiceCreator/InvoiceFormTab.tsx", "utf8");
check("InvoiceCreator no longer refetches the saved invoice", /fetchInvoiceById/.test(creator), false);
check("preview data is set only from the form's hand-up", (creator.match(/setInvoiceData\(/g) || []).length, 1);
check("that one setter is the form callback", /const handleInvoiceDataChange = \(data: InvoiceData \| null\) => \{\s*setInvoiceData\(data\);/.test(creator), true);
check("the form stays mounted (hidden) on the preview tab", /<div hidden=\{activeSubTab !== 'creation'\}>\s*<InvoiceFormTab/.test(creator), true);
check("the form loads an edited invoice itself and hands it up", /loadInvoiceForEdit\(editingInvoiceId\)/.test(form) && /const invoice = await fetchInvoiceById\(invoiceId\);[\s\S]{0,120}updateFormData\(invoice\)/.test(form), true);
check("a failed edit load is shown, not console-only", /catch \{\s*setPayload\(\{type: 'error', message: 'Failed to load invoice for editing'\}\)/.test(form), true);

if (failures > 0) {
    console.log(`\n${failures} invoicePreviewSource check(s) FAILED`);
    process.exit(1);
}
console.log("\nAll invoicePreviewSource checks passed");
