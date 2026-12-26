// Checks for utils/invoiceFill.ts (ak-0und F21). No test runner; run:
//   npx esbuild src/utils/invoiceFill.check.ts --bundle --platform=node --format=esm \
//     --outfile=node_modules/.cache/invoiceFill.check.mjs && node node_modules/.cache/invoiceFill.check.mjs
// All data synthetic.
import type {InvoiceData} from "./interfaces";
import {dueGapDays, fillFromLastInvoice, latestInvoice, recalcInvoice} from "./invoiceFill.ts";

let failures = 0;
const check = (label: string, actual: unknown, expected: unknown): void => {
    if (JSON.stringify(actual) === JSON.stringify(expected)) {
        console.log(`ok   ${label}`);
        return;
    }
    failures += 1;
    console.log(`FAIL ${label}: got ${JSON.stringify(actual)}, want ${JSON.stringify(expected)}`);
};
const r2 = (v: number) => Math.round(v * 100) / 100;

const base = (): InvoiceData => ({
    invoiceNumber: "INV-NEW", projectName: "Proj", issueDate: "2026-11-24", dueDate: "", customerId: "c1", currency: "USD",
    from: {name: "Me", email: "", address: "", phone: ""}, to: {name: "Client", email: "", address: "", company: ""},
    customFields: [], hiddenCoreFields: {}, items: [{description: "", quantity: 1, rate: 0, amount: 0}],
    subtotal: 0, tax: {rate: 0, amount: 0}, total: 0, notes: "", terms: "", status: "draft",
    payment: {paymentMethod: "", amountReceived: 0, breakdown: {}, paymentDate: "", notes: ""},
});

// ── recalc (unchanged math) ──
const rc = recalcInvoice({...base(), items: [
    {description: "a", quantity: 3, rate: 10.1, amount: 999},
    {description: "b", quantity: 2.5, rate: 40, amount: 0},
], tax: {rate: 18, amount: 0}});
check("line amounts = qty × rate (stale amount ignored)", rc.items.map((i) => r2(i.amount)), [30.3, 100]);
check("subtotal = Σ line amounts", r2(rc.subtotal), r2(rc.items.reduce((s, i) => s + i.amount, 0)));
check("tax = subtotal × rate", r2(rc.tax!.amount), r2(130.3 * 0.18));
check("total = subtotal + tax", r2(rc.total), r2(rc.subtotal + rc.tax!.amount));
check("no tax rate → 0 tax", recalcInvoice({...base(), items: [{description: "x", quantity: 2, rate: 5, amount: 0}]}).total, 10);

// ── ak-38wg #9: the backend's 2dp rule (money_utils.recompute_invoice_totals) ──
const line = (quantity: number, rate: number) => ({description: "l", quantity, rate, amount: 0});
const feet = recalcInvoice({...base(), items: [line(1.5, 333.33), line(1.5, 333.33), line(1.5, 333.33)], tax: {rate: 18, amount: 0}});
check("each line q2(qty × rate): 1.5 × 333.33 = 499.995 → 500", feet.items.map((i) => i.amount), [500, 500, 500]);
check("subtotal = Σ rounded lines (1500, not 1499.985)", feet.subtotal, 1500);
check("tax on the rounded subtotal", feet.tax, {rate: 18, amount: 270});
check("total = subtotal + tax", feet.total, 1770);
check("half-up tie exact (1 × 1.005 → 1.01; float rounding gives 1.00)", recalcInvoice({...base(), items: [line(1, 1.005)]}).items[0].amount, 1.01);
check("float product drift absent (3 × 10.1 → 30.3 exactly)", recalcInvoice({...base(), items: [line(3, 10.1)]}).items[0].amount, 30.3);
check("tax tie half-up (0.10 × 5% = 0.005 → 0.01)", recalcInvoice({...base(), items: [line(1, 0.1)], tax: {rate: 5, amount: 0}}).tax!.amount, 0.01);
check("tax rate q2'd first (18.005% → 18.01%)", recalcInvoice({...base(), items: [line(1, 10000)], tax: {rate: 18.005, amount: 0}}).tax!.amount, 1801);
check("negative line ties away from zero (-1 × 0.125 → -0.13)", recalcInvoice({...base(), items: [line(-1, 0.125)]}).items[0].amount, -0.13);
check("exponent repr (rate 1e-7 → 0)", recalcInvoice({...base(), items: [line(1, 1e-7)]}).items[0].amount, 0);
check("large exponent repr (1e21 × 1)", recalcInvoice({...base(), items: [line(1, 1e21)]}).items[0].amount, 1e21);
check("NaN / missing qty → 0 line", recalcInvoice({...base(), items: [line(NaN, 5), {description: "m", rate: 5, amount: 0} as never]}).subtotal, 0);
check("crore-scale stays exact", recalcInvoice({...base(), items: [line(7, 1428571.43)], tax: {rate: 18, amount: 0}}).total, 11800000.01);

// ── due gap ──
check("gap 30 days", dueGapDays("2026-09-01", "2026-10-01"), 30);
check("gap across DST-free UTC math", dueGapDays("2026-03-01", "2026-03-31"), 30);
check("missing due → null", dueGapDays("2026-09-01", ""), null);
check("due before issue → null", dueGapDays("2026-09-10", "2026-09-01"), null);

// ── fill from last month ──
const last: InvoiceData = {
    ...base(), invoiceNumber: "RDE-2026-10", issueDate: "2026-10-01", dueDate: "2026-10-16", currency: "INR",
    items: [{description: "Consulting Oct", quantity: 40, rate: 2500, amount: 100000}, {description: "Support", quantity: 1, rate: 15000.5, amount: 15000.5}],
    tax: {rate: 18, amount: 20700.09}, subtotal: 115000.5, total: 135700.59, notes: "Thanks", terms: "Net 15", status: "paid",
    payment: {paymentMethod: "bank_transfer", amountReceived: 135700.59, breakdown: {fee: 10}, paymentDate: "2026-10-10", notes: "paid"},
    projectName: "Old project",
};
const cur = {...base(), projectName: "Keep me", customFields: [{key: "PO", value: "77", hidden: false}]};
const f = fillFromLastInvoice(cur, last, {today: "2026-11-24", newNumber: "INV-202611-001"});
check("new number", f.invoiceNumber, "INV-202611-001");
check("issue = today", f.issueDate, "2026-11-24");
check("due = today + previous 15-day gap", f.dueDate, "2026-12-09");
check("currency copied", f.currency, "INR");
check("items copied (desc/qty/rate)", f.items.map((i) => [i.description, i.quantity, i.rate]), [["Consulting Oct", 40, 2500], ["Support", 1, 15000.5]]);
check("tax rate copied", f.tax!.rate, 18);
check("notes/terms copied", [f.notes, f.terms], ["Thanks", "Net 15"]);
check("status reset to draft (never copied)", f.status, "draft");
check("payment never copied", f.payment, {paymentMethod: "", amountReceived: 0, breakdown: {}, paymentDate: "", notes: ""});
check("project / customer / custom fields kept from the current form", [f.projectName, f.customerId, f.customFields?.length], ["Keep me", "c1", 1]);
check("line amounts recomputed", f.items.map((i) => r2(i.amount)), [100000, 15000.5]);
check("TOTALS = recomputed line-item sums (subtotal)", r2(f.subtotal), r2(f.items.reduce((s, i) => s + i.quantity * i.rate, 0)));
check("TOTALS = recomputed (tax)", r2(f.tax!.amount), r2(f.subtotal * 0.18));
check("TOTALS = recomputed (total), not the old stored total", r2(f.total), r2(115000.5 * 1.18));
check("no due on source → empty due", fillFromLastInvoice(cur, {...last, dueDate: ""}, {today: "2026-11-24", newNumber: "N"}).dueDate, "");
check("source with no items keeps current items", fillFromLastInvoice(cur, {...last, items: []}, {today: "2026-11-24", newNumber: "N"}).items.length, 1);

// ── latest by issue date ──
const list = [{invoiceNumber: "A", issueDate: "2026-09-01"}, {invoiceNumber: "B", issueDate: "2026-10-01"}, {invoiceNumber: "C", issueDate: ""}];
check("latest by issue date", latestInvoice(list)?.invoiceNumber, "B");
check("skips the invoice being edited", latestInvoice(list, "B")?.invoiceNumber, "A");
check("none → null", latestInvoice([]), null);

if (failures > 0) {
    console.log(`\n${failures} invoiceFill check(s) FAILED`);
    process.exit(1);
}
console.log("\nAll invoiceFill checks passed");
