// Checks for utils/invoiceSigned.ts (ak-8bt3). No test runner:
//   npx esbuild src/utils/invoiceSigned.check.ts --bundle --platform=node --format=esm \
//     --outfile=/tmp/invoiceSigned.check.mjs && node /tmp/invoiceSigned.check.mjs
import {sameInvoice, signedMarkErrorCopy, signedMarkPath, signedSeal} from "./invoiceSigned.ts";

let failures = 0;
const check = (label: string, actual: unknown, expected: unknown): void => {
    if (JSON.stringify(actual) === JSON.stringify(expected)) {
        console.log(`ok   ${label}`);
        return;
    }
    failures += 1;
    console.log(`FAIL ${label}: got ${JSON.stringify(actual)}, want ${JSON.stringify(expected)}`);
};
const ID = "3f1c2b9e-0000-4000-8000-000000000001";

check("prefers the id", signedMarkPath({id: ID, invoiceNumber: "INV-T-001"}), `freelance/invoices/${ID}/signed`);
check("falls back to the number when id is absent", signedMarkPath({invoiceNumber: "INV-T-001"}), "freelance/invoices/INV-T-001/signed");
check("blank id falls back to the number", signedMarkPath({id: "  ", invoiceNumber: "INV-T-001"}), "freelance/invoices/INV-T-001/signed");
check("number with a slash is encoded (no path injection)", signedMarkPath({invoiceNumber: "INV/2026/7"}), "freelance/invoices/INV%2F2026%2F7/signed");
check("dot-segments are encoded", signedMarkPath({invoiceNumber: "../customers"}), "freelance/invoices/..%2Fcustomers/signed");
check("no id and no number: no call", signedMarkPath({invoiceNumber: ""}), null);

check("not found copy", signedMarkErrorCopy("INVOICE_NOT_FOUND").includes("wasn't found"), true);
check("ambiguous copy", signedMarkErrorCopy("AMBIGUOUS_INVOICE").includes("more than one invoice"), true);
check("other errors: generic copy", signedMarkErrorCopy(undefined).startsWith("PDF signed, but it couldn't"), true);

check("seal only when signed === true", [signedSeal({signed: true, signedAt: null})?.label, signedSeal({signed: false, signedAt: "2026-12-23T10:00:00Z"}), signedSeal({})], ["Signed", null, null]);
check("seal title carries the date", signedSeal({signed: true, signedAt: "2026-12-23T10:00:00Z"})?.title, "Signed PDF made on 23 Dec 2026");
check("bad date: no date in the title", signedSeal({signed: true, signedAt: "nope"})?.title, "Signed PDF made");

check("sameInvoice: ids decide when both present (duplicate numbers stay apart)", [sameInvoice({id: "a", invoiceNumber: "N1"}, {id: "b", invoiceNumber: "N1"}), sameInvoice({id: "a", invoiceNumber: "N1"}, {id: "a", invoiceNumber: "N2"})], [false, true]);
check("sameInvoice: number fallback when an id is missing", [sameInvoice({invoiceNumber: "N1"}, {id: "a", invoiceNumber: "N1"}), sameInvoice({invoiceNumber: "N1"}, {invoiceNumber: "N2"})], [true, false]);

if (failures) {
    console.log(`\n${failures} invoiceSigned check(s) FAILED`);
    process.exit(1);
}
console.log("\nAll invoiceSigned checks passed");
