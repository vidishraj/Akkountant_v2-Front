// Checks for ak-71dv copy-pass: user-visible strings follow the 11-24 design.
// No test runner:
//   npx esbuild src/utils/designCopy.check.ts --bundle --platform=node --format=esm \
//     --outfile=node_modules/.cache/designCopy.check.mjs && node node_modules/.cache/designCopy.check.mjs
import {readFileSync} from "node:fs";
import {TREND_EMPTY_HINT, TREND_EMPTY_HINT_DIGEST, TREND_GAP_NOTE} from "./snapshotTrend.ts";

let failures = 0;
const check = (label: string, ok: boolean): void => {
    if (ok) { console.log(`ok   ${label}`); return; }
    failures += 1;
    console.log(`FAIL ${label}`);
};
const has = (p: string, ...xs: string[]): boolean => {
    const s = readFileSync(p, "utf8");
    return xs.every((x) => s.includes(x));
};
const lacks = (p: string, ...xs: string[]): boolean => {
    const s = readFileSync(p, "utf8");
    return xs.every((x) => !s.includes(x));
};

const IM = "src/components/InvoiceManager/InvoiceManager.tsx";
check("delete-invoice: 'Delete {no}?' + Keep it", has(IM, "`Delete ${deleteConfirm.invoice.invoiceNumber}?`", "Keep it"));
check("invoices empty state", has(IM, "No invoices found. Create your first invoice!"));
const CM = "src/components/CustomerManager/CustomerManager.tsx";
check("delete-customer: 'Delete {name}?' + Keep", has(CM, "Delete {deleteConfirmCustomer.name}?") && lacks(CM, 'Delete customer "'));
const FT = "src/components/InvoiceCreator/InvoiceFormTab.tsx";
check("invoice form validation + rail copy", has(FT, "'Select a customer'", "'Add at least one line item with a description'", "'No customer yet'"));
for (const f of ["src/components/InvoiceSigner/InvoiceSigner.tsx", "src/components/DocumentSigner/DocumentSigner.tsx"]) {
    check(`${f.split("/").pop()}: signer copy`, has(f, '"Signature uploaded"', "'Pick or add a signature from the library first.'"));
}
check("invoice signer card title", has("src/components/InvoiceSigner/InvoiceSigner.tsx", ">Signature placement<"));
check("document signer PDF prompt", has("src/components/DocumentSigner/DocumentSigner.tsx", "'Upload a PDF to place your signature.'"));
const TX = "src/pages/Transactions/Transactions.tsx";
check("transactions toast + KPI labels + scope note",
    has(TX, '"Download started"', "Credit · in ·", "Debit · out ·", "Totals follow the filters above")
    && lacks(TX, "Download started successfully"));
check("ledger pager says 'Rows per page', Statements keeps 'Rows'",
    has(TX, 'rowsLabel="Rows per page"', "rowsLabel = 'Rows'"));
const WD = "src/pages/WealthDigest/WealthDigest.tsx";
check("digest toast + market-context copy", has(WD, '"Notifications snoozed for 24h"', "No market context in today's digest."));
check("trend gap note", TREND_GAP_NOTE === "Dashed breaks = omitted days (incomplete prices), never filled in");
check("investments trend empty hint", TREND_EMPTY_HINT.startsWith("One snapshot is taken each day."));
check("digest trend empty hint is its own string", TREND_EMPTY_HINT_DIGEST.startsWith("The trend appears once two complete days")
    && has("src/components/WealthDigest/PortfolioTrendChart.tsx", "{TREND_EMPTY_HINT_DIGEST}"));
// Deliberate wordings that must NOT drift (lead, ak-71dv).
check("KEEP: 'Review before you sign'", has("src/components/SignatureLibrary/SignatureLibrary.tsx", "Review before you sign"));

if (failures > 0) {
    console.log(`\n${failures} designCopy check(s) FAILED`);
    process.exit(1);
}
console.log("\nAll designCopy checks passed");
