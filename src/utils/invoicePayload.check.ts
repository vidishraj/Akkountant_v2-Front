// Checks for utils/invoicePayload.ts (ak-ds0q). No test runner:
//   npx esbuild src/utils/invoicePayload.check.ts --bundle --platform=node --format=esm \
//     --outfile=node_modules/.cache/invoicePayload.check.mjs && node node_modules/.cache/invoicePayload.check.mjs
import {invoiceWirePayload, isEmptyPayment} from "./invoicePayload.ts";
import type {InvoiceData} from "./interfaces.ts";

let failures = 0;
const check = (label: string, actual: unknown, expected: unknown): void => {
    if (JSON.stringify(actual) === JSON.stringify(expected)) {
        console.log(`ok   ${label}`);
        return;
    }
    failures += 1;
    console.log(`FAIL ${label}: got ${JSON.stringify(actual)}, want ${JSON.stringify(expected)}`);
};

const BLANK = {paymentMethod: "", amountReceived: 0, breakdown: {}, paymentDate: "", notes: ""};
const base = {
    invoiceNumber: "INV-T-001", customerId: 1, currency: "USD", status: "draft",
    issueDate: "2026-12-01", dueDate: "2026-12-31", items: [],
    subtotal: 100, total: 118, totalPaidINR: 0, balanceDueINR: 0,
    tax: {rate: 18, amount: 18},
} as unknown as InvoiceData;

// P0-1: the blank form's payment must not reach the backend.
check("blank form payment is empty", isEmptyPayment(BLANK as InvoiceData["payment"]), true);
check("draft create: no payment key on the wire", "payment" in invoiceWirePayload({...base, payment: BLANK} as InvoiceData), false);
check("missing / null payment is empty", [isEmptyPayment(undefined), isEmptyPayment(null)], [true, true]);
check("negative / NaN / '' amounts are empty",
    [-5, NaN, ""].map((a) => isEmptyPayment({...BLANK, amountReceived: a} as unknown as InvoiceData["payment"])), [true, true, true]);

// A real payment (paid create, or the echo of a stored payment on edit) still goes.
const paid = {...BLANK, paymentMethod: "bank", amountReceived: 500, paymentDate: "2026-12-05"};
check("positive amountReceived is a payment", isEmptyPayment(paid as InvoiceData["payment"]), false);
check("originalAmount alone is NOT a payment (it's stripped from the wire)", isEmptyPayment({...BLANK, originalAmount: 10} as InvoiceData["payment"]), true);
check("…so that payload carries no payment", "payment" in invoiceWirePayload({...base, payment: {...BLANK, originalAmount: 10}} as unknown as InvoiceData), false);
const wire = invoiceWirePayload({...base, status: "paid", payment: {...paid, inrAmount: 41000, fxRate: 82, originalAmount: 500, originalCurrency: "USD"}} as unknown as InvoiceData);
check("paid create keeps the payment", (wire as {payment?: {amountReceived?: number}}).payment?.amountReceived, 500);
check("server-owned FX fields still stripped from the payment",
    Object.keys((wire as {payment?: object}).payment ?? {}).filter((k) => ["inrAmount", "fxRate", "originalAmount", "originalCurrency", "fxRateSource", "convertedAt"].includes(k)), []);

// Unchanged behaviour of the rest of the payload.
const w2 = invoiceWirePayload({...base, payment: BLANK} as InvoiceData) as unknown as Record<string, unknown>;
check("client money fields stripped", ["subtotal", "total", "totalPaidINR", "balanceDueINR"].filter((k) => k in w2), []);
check("tax keeps rate, amount zeroed for BE recompute", w2.tax, {rate: 18, amount: 0});
check("other fields pass through", [w2.invoiceNumber, w2.status, w2.currency], ["INV-T-001", "draft", "USD"]);

// ak-9k2h: an invoice whose customer was deleted is saved with customerId
// undefined, so the key never reaches the wire (BE keeps customer_id NULL);
// a linked invoice still sends its id.
const unlinked = JSON.parse(JSON.stringify(invoiceWirePayload({...base, customerId: undefined, payment: BLANK} as InvoiceData)));
check("unlinked edit: no customerId key on the wire", "customerId" in unlinked, false);
check("linked edit: customerId still sent", JSON.parse(JSON.stringify(w2)).customerId, 1);

// ak-8bt3: the id and the signed seal are server-owned; a PUT body never carries them.
const sealed = invoiceWirePayload({...base, payment: BLANK, id: "3f1c2b9e-0000-4000-8000-000000000001", signed: true, signedAt: "2026-12-23T10:00:00Z"} as InvoiceData) as unknown as Record<string, unknown>;
check("id / signed / signedAt stripped from the wire", ["id", "signed", "signedAt"].filter((k) => k in sealed), []);
check("…and invoiceNumber still sent", sealed.invoiceNumber, "INV-T-001");

if (failures > 0) {
    console.log(`\n${failures} invoicePayload check(s) FAILED`);
    process.exit(1);
}
console.log("\nAll invoicePayload checks passed");
