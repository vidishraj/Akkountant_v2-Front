// ak-texp (audit ak-38wg): Freelance correctness fixes. SYNTHETIC data only.
//   npx esbuild src/utils/freelanceCorrectness.check.ts --bundle --platform=node --format=esm \
//     --outfile=node_modules/.cache/freelanceCorrectness.check.mjs && node node_modules/.cache/freelanceCorrectness.check.mjs
import {readFileSync} from "node:fs";
import type {InvoiceData} from "./interfaces";
import {draftFromTemplate, templateBody, TEMPLATE_INSTANCE_KEYS} from "./invoiceTemplate";
import {istDayKey} from "./istDate";
import {paymentRows, receiptColumns} from "./invoiceExport";
import {visibleSelection} from "./invoiceSelection";
import {signatureDataUrl, signatureImageFormat} from "./signatureUrl";

let failures = 0;
const check = (label: string, ok: boolean): void => {
    console.log(`${ok ? "ok  " : "FAIL"} ${label}`);
    if (!ok) failures += 1;
};
const read = (p: string): string => readFileSync(p, "utf8");

const invoice = (over: Partial<InvoiceData> = {}): InvoiceData => ({
    invoiceNumber: "INV-TEST-1",
    projectName: "Sample project",
    issueDate: "2026-01-15",
    dueDate: "2026-02-15",
    customerId: "c1",
    currency: "USD",
    from: {name: "Seller Example", email: "seller@example.invalid", address: "1 Example Rd"},
    to: {name: "Test Client", email: "client@example.invalid", address: "2 Sample St"},
    items: [{description: "Work", quantity: 1, rate: 1000, amount: 1000}],
    subtotal: 1000,
    total: 1000,
    status: "paid",
    payment: {paymentMethod: "bank", amountReceived: 5000, breakdown: {}, paymentDate: "2026-01-20", notes: "n"},
    totalPaidINR: 5000,
    balanceDueINR: 0,
    id: "42",
    signed: true,
    signedAt: "2026-01-21T00:00:00.000Z",
    ...over,
});

// ── 1. P0: a template never carries payment / status / instance fields ──
const body = templateBody(invoice()) as unknown as Record<string, unknown>;
check("template body: no payment", !("payment" in body));
check("template body: no status, settlement, identity or seal", ["status", "totalPaidINR", "balanceDueINR", "id", "signed", "signedAt"].every((k) => !(k in body)));
check("template body: dueDate blank, items kept", body.dueDate === "" && Array.isArray(body.items) && (body.items as unknown[]).length === 1);
const blankBase = invoice({invoiceNumber: "INV-NEW", issueDate: "2026-03-01", dueDate: "", status: "draft",
    payment: {paymentMethod: "", amountReceived: 0, breakdown: {}, paymentDate: "", notes: ""}, totalPaidINR: undefined, balanceDueINR: undefined, id: undefined, signed: undefined, signedAt: undefined});
// A template stored BEFORE the fix, still holding a paid invoice's payment.
const legacyTemplate = invoice() as Partial<InvoiceData>;
const draft = draftFromTemplate(blankBase, legacyTemplate);
check("draft from a legacy template: payment is blank (amountReceived 0)", draft.payment?.amountReceived === 0 && draft.payment?.paymentMethod === "");
check("draft from a legacy template: status draft, fresh number and date", draft.status === "draft" && draft.invoiceNumber === "INV-NEW" && draft.issueDate === "2026-03-01");
check("draft from a legacy template: no settlement / identity / seal", draft.totalPaidINR === undefined && draft.id === undefined && draft.signed === undefined);
check("draft keeps the template's body", draft.projectName === "Sample project" && draft.items[0].rate === 1000);
check("draft from no template is the base", draftFromTemplate(blankBase, null).invoiceNumber === "INV-NEW");
check("instance keys include payment and payments", (TEMPLATE_INSTANCE_KEYS as readonly string[]).includes("payment") && (TEMPLATE_INSTANCE_KEYS as readonly string[]).includes("payments"));
const form = read("src/components/InvoiceCreator/InvoiceFormTab.tsx");
check("Update template sends the stripped body", /updateInvoiceTemplate\([\s\S]{0,300}templateData: templateBody\(formData\)/.test(form) && !/templateData: formData\b/.test(form));
check("Save template uses the same strip", /const templateData: InvoiceData = templateBody\(formData\)/.test(form));
check("loadTemplate and the customer default go through draftFromTemplate", (form.match(/draftFromTemplate\(/g) || []).length >= 2 && !/\.\.\.template\.templateData/.test(form) && !/\.\.\.tmpl,/.test(form));

// ── 2. P1: issue date is the IST day ──
check("00:30 IST on 1 Apr is 2026-04-01 (UTC is still 31 Mar)", istDayKey(new Date("2026-03-31T19:00:00Z")) === "2026-04-01");
check("05:29 IST is still the same IST day", istDayKey(new Date("2026-03-31T23:59:00Z")) === "2026-04-01");
check("invoice form never uses the UTC day", !/toISOString\(\)\.split\('T'\)\[0\]/.test(form) && (form.match(/istDayKey\(\)/g) || []).length >= 2);

// ── 3. P1: CA export carries every recorded payment ──
const twoPaid = invoice({
    totalPaidINR: 8000, balanceDueINR: 2000,
    ...({payments: [
        {amount: 50, currency: "USD", inrAmount: 5000, receivedDate: "2026-01-20", method: "bank", bankReference: "REF-1", note: ""},
        {amount: 30, currency: "USD", inrAmount: 3000, receivedDate: "2026-02-10", method: "bank", bankReference: "REF-2", note: ""},
    ]} as Partial<InvoiceData>),
});
const cols = receiptColumns(twoPaid);
check("export: Paid (INR) is the server total, not the first payment", cols["Paid (INR)"] === 8000);
check("export: Balance Due (INR) and payment count", cols["Balance Due (INR)"] === 2000 && cols["Payments Recorded"] === 2);
const rows = paymentRows(twoPaid);
check("export: one Payments row per payment, in order", rows.length === 2 && rows[1]["Payment #"] === 2 && rows[1]["Amount (INR)"] === 3000 && rows[1]["Received Date"] === "2026-02-10");
// TDS split per payment (BE q2f6/6408): flat tdsInr, else tds.amountInr; bank credit as sent.
const tdsInv = invoice({...({payments: [
    {amount: 9000, currency: "INR", inrAmount: 10000, tdsInr: 1000, bankCreditInr: 9000, tds: {rate: 10, amountInr: 1000}, receivedDate: "2026-03-01", method: "bank"},
    {amount: 5000, currency: "INR", inrAmount: 5000, tds: {rate: 2, amountInr: 100}, bankCreditInr: 4900, receivedDate: "2026-03-02", method: "bank"},
    {amount: 3000, currency: "INR", inrAmount: 3000, tdsInr: null, tds: null, bankCreditInr: 3000, receivedDate: "2026-03-03", method: "bank"},
]} as Partial<InvoiceData>)});
const tdsRows = paymentRows(tdsInv);
check("export: TDS and bank credit per payment (gross stays Amount (INR))", tdsRows[0]["TDS (INR)"] === 1000 && tdsRows[0]["Bank Credit (INR)"] === 9000 && tdsRows[0]["Amount (INR)"] === 10000);
check("export: TDS falls back to tds.amountInr", tdsRows[1]["TDS (INR)"] === 100);
check("export: no TDS gives a blank TDS cell and bank credit = gross", tdsRows[2]["TDS (INR)"] === "" && tdsRows[2]["Bank Credit (INR)"] === 3000);
check("export: legacy invoice without totals shows blanks, not 0", receiptColumns(invoice({totalPaidINR: undefined, balanceDueINR: undefined}))["Paid (INR)"] === "");
const exp = read("src/components/InvoiceExporter/InvoiceExporter.tsx");
check("exporter uses the receipt columns and a Payments sheet", exp.includes("...receiptColumns(inv)") && /book_append_sheet\(wb, wsReceipts, "Payments"\)/.test(exp));
check("exporter: legacy column no longer called Amount Received", !exp.includes('"Amount Received"') && exp.includes('"First Payment Amount"'));

// ── 4. P1: bulk actions only touch visible selected invoices ──
const visible = [{invoiceNumber: "A"}, {invoiceNumber: "C"}];
check("visible selection drops hidden rows", JSON.stringify(visibleSelection(new Set(["A", "B", "C"]), visible)) === '["A","C"]');
check("visible selection: none visible gives none", visibleSelection(new Set(["B"]), visible).length === 0);
const mgr = read("src/components/InvoiceManager/InvoiceManager.tsx");
check("bulk loops iterate bulkTargets, never the raw selection", !/of selectedInvoices\)/.test(mgr) && (mgr.match(/of bulkTargets\)/g) || []).length === 3);
check("bulk count and confirm use the visible selection", /count: bulkTargets\.length/.test(mgr) && /\{bulkTargets\.length\} selected/.test(mgr));

// ── 5. P1: a signature that fails to embed fails the signed PDF ──
check("format: PNG", signatureImageFormat("data:image/png;base64,iVBOR") === "PNG");
check("format: JPEG", signatureImageFormat("data:image/jpeg;base64,/9j/") === "JPEG");
check("format: unsupported is null", signatureImageFormat("data:image/gif;base64,R0lG") === null && signatureImageFormat("") === null);
check("raw JPEG base64 gets a jpeg data URL", signatureDataUrl({signature_data: "/9j/abc"}).startsWith("data:image/jpeg;"));
const svc = read("src/services/freelanceService.ts");
const sigBlock = svc.slice(svc.indexOf("if (signatureData?.signatureUrl) {"), svc.indexOf("} else {", svc.indexOf("if (signatureData?.signatureUrl) {")));
check("signed PDF: embed failure throws (no blank line, no warn-and-continue)", /throw new SignatureEmbedError\(error\)/.test(sigBlock) && !/console\.warn/.test(sigBlock) && !/doc\.line\(/.test(sigBlock));
check("signed PDF: format detected, not forced PNG", /signatureImageFormat\(signatureData\.signatureUrl\)/.test(sigBlock) && !/addImage\(signatureData\.signatureUrl, 'PNG'/.test(sigBlock));
check("manager: signature data URL via the shared helper", /getSignatureDataUrl = \(sig: Signature\): string => signatureDataUrl\(sig\)/.test(mgr) && !mgr.includes("data:image/png;base64,${sig.signature_data}"));
// The seal is recorded only after the PDF was built (an exception skips it).
const signer = read("src/components/InvoiceSigner/InvoiceSigner.tsx");
check("signer: markInvoiceSigned runs after signInvoicePDFLocal", signer.indexOf("await signInvoicePDFLocal(invoice, signatureData)") < signer.indexOf("await markInvoiceSigned(invoice)"));

if (failures > 0) {
    console.log(`\n${failures} failure(s)`);
    process.exit(1);
}
console.log("\nall freelanceCorrectness checks passed");
