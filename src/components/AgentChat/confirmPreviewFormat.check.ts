// Checks for AgentChat/confirmPreviewFormat.ts (ak-rj34: record_payment card,
// BE ak-e1xj). No test runner:
//   npx esbuild src/components/AgentChat/confirmPreviewFormat.check.ts --bundle --platform=node --format=esm \
//     --outfile=node_modules/.cache/confirmPreviewFormat.check.mjs && node node_modules/.cache/confirmPreviewFormat.check.mjs
import { formatMoney, formatPreviewField, opVerb } from "./confirmPreviewFormat.ts";
import { formatMoney as sharedFormatMoney } from "../../utils/currencySymbol.ts";
import type { ConfirmPreviewField } from "../../services/agentService.ts";
import { setMoneyMasked } from "../WealthDigest/formatters.ts";

let failures = 0;
const check = (label: string, actual: unknown, expected: unknown): void => {
  if (JSON.stringify(actual) === JSON.stringify(expected)) {
    console.log(`ok   ${label}`);
    return;
  }
  failures += 1;
  console.log(`FAIL ${label}: got ${JSON.stringify(actual)}, want ${JSON.stringify(expected)}`);
};
const val = (f: ConfirmPreviewField) => formatPreviewField(f).value;

// The record_payment card exactly as BE ak-e1xj sends it (USD invoice, estimate path).
const card: ConfirmPreviewField[] = [
  { key: "invoice_number", label: "Invoice", value: "INV-2026-014" },
  { key: "amount", label: "Amount", value: 1000, currency: "USD" },
  { key: "currency", label: "Currency", value: "USD" },
  { key: "received_date", label: "Received", value: "2026-12-10" },
  { key: "inr_estimate", label: "INR (estimate)", value: 84512.3, currency: "INR", approximate: true },
  { key: "outstanding_before", label: "Outstanding before", value: 2500, currency: "USD" },
  { key: "outstanding_after", label: "Outstanding after", value: 1500, currency: "USD" },
  { key: "status_after", label: "Status after", value: "partially_paid" },
];
check("USD amount is NOT shown as rupees", val(card[1]), "$1,000.00");
check("invoice number / currency / date verbatim", [val(card[0]), val(card[2]), val(card[3])], ["INV-2026-014", "USD", "2026-12-10"]);
check("inr_estimate: ≈ ₹ with a note", [val(card[4]), Boolean(formatPreviewField(card[4]).note)], ["≈ ₹84,512.30", true]);
check("outstanding before/after in the invoice currency", [val(card[5]), val(card[6])], ["$2,500.00", "$1,500.00"]);
check("status_after readable", [val(card[7]), val({ key: "status_after", label: "s", value: "paid" })], ["Part-paid", "Paid"]);
check("unknown status passes through", val({ key: "status_after", label: "s", value: "weird" }), "weird");

check("inr_amount (booked): exact ₹, no ≈, no note",
  [val({ key: "inr_amount", label: "INR", value: 83000, currency: "INR" }), formatPreviewField({ key: "inr_amount", label: "INR", value: 83000, currency: "INR" }).note],
  ["₹83,000.00", undefined]);
check("INR payment amount", val({ key: "amount", label: "Amount", value: 50000, currency: "INR" }), "₹50,000.00");
check("other currencies", [formatMoney(10, "EUR"), formatMoney(10, "GBP"), formatMoney(10, "aud"), formatMoney(10, "SGD")], ["€10.00", "£10.00", "A$10.00", "SGD 10.00"]);
check("USD 100000 groups in thousands, not lakhs", formatMoney(100000, "USD"), "$100,000.00");
check("INR 100000 keeps lakh grouping", formatMoney(100000, "INR"), "₹1,00,000.00");
check("large values: USD millions, INR crores", [formatMoney(12345678.9, "USD"), formatMoney(12345678.9, "INR")], ["$12,345,678.90", "₹1,23,45,678.90"]);
check("EUR / unknown code use thousands grouping", [formatMoney(250000, "EUR"), formatMoney(250000, "SGD")], ["€250,000.00", "SGD 250,000.00"]);
check("card field: USD outstanding 100000", val({ key: "outstanding_before", label: "o", value: 100000, currency: "USD" }), "$100,000.00");
check("card field: ≈ INR estimate 100000", val({ key: "inr_estimate", label: "e", value: 100000, currency: "INR", approximate: true }), "≈ ₹1,00,000.00");
check("never a guessed $ for an unknown code", [formatMoney(5, "SGD").startsWith("SGD "), formatMoney(5, "XYZ").startsWith("XYZ ")], [true, true]);
// ak-dq7o: the shared formatter (utils/currencySymbol), so every BE currency is known.
check("dq7o: re-exports the shared formatMoney (one implementation)", formatMoney === sharedFormatMoney, true);
check("dq7o: CAD and JPY (BE CurrencyEnum) get their symbols; JPY has no decimals", [formatMoney(1200, "CAD"), formatMoney(12000, "JPY")], ["C$1,200.00", "¥12,000"]);
check("dq7o: a CAD card field shows C$, not 'CAD '", val({ key: "outstanding_before", label: "o", value: 1500, currency: "CAD" }), "C$1,500.00");
check("negative money uses U+2212", formatMoney(-12.5, "USD"), "−$12.50");
check("zero outstanding_after", val({ key: "outstanding_after", label: "o", value: 0, currency: "USD" }), "$0.00");

// Legacy cards (no per-field currency) are unchanged.
check("legacy amount (investment insert) stays INR", val({ key: "amount", label: "Amount", value: 1234.5 }), "₹1,234.50");
check("legacy nav 4dp", val({ key: "nav", label: "NAV", value: 12.34567 }), "₹12.3457");
check("legacy non-money number", val({ key: "qty", label: "Qty", value: 7 }), "7");

// Overseer: overpayment stays confirmable, shown as a caution row.
const over = formatPreviewField({ key: "overpaid_by", label: "Overpaid by", value: 250, currency: "USD" });
check("overpaid_by: 'Overpaid by $250.00' in caution tone",
  [over.label, over.value, over.warn, Boolean(over.note)], ["Overpaid by", "$250.00", true, true]);
check("overpaid_by: INR uses lakh grouping", formatPreviewField({ key: "overpaid_by", label: "x", value: 150000, currency: "INR" }).value, "₹1,50,000.00");
check("no overpaid_by → no caution on other money rows", formatPreviewField(card[6]).warn, undefined);

check("verb for op payment", opVerb({ op: "payment", op_label: "Record payment", fields: [] }, false), "record");
check("other verbs unchanged", [opVerb({ op: "insert", op_label: "", fields: [] }, false), opVerb(undefined, true)], ["insert", "delete"]);

// ── ak-glom (review M3): Hide amounts masks every money field on the card ──
setMoneyMasked(true);
check("hidden: no digit survives in any money field of the record_payment card",
  card.filter((f) => typeof f.value === "number").map((f) => /\d/.test(val(f))), card.filter((f) => typeof f.value === "number").map(() => false));
check("hidden: the field's currency and ≈ stay", [val(card[1]), val(card[4])], ["$••••", "≈ ₹••••"]);
check("hidden: legacy INR money keys masked", val({ key: "employee_amount", label: "Employee", value: 1800 }), "₹••••");
check("hidden: a future money field without a currency is still masked", /\d/.test(val({ key: "some_future_total", label: "Total", value: 4200 })), false);
check("hidden: units / quantity stay", [val({ key: "units", label: "Units", value: 12.5 }), val({ key: "quantity", label: "Qty", value: 3 })], ["12.5", "3"]);
check("hidden: amounts inside text masked", val({ key: "note", label: "Note", value: "≈ ₹41,500 at today's rate" }), "≈ ₹ •••• at today's rate");
check("hidden: plain text untouched", val({ key: "invoice_number", label: "Invoice", value: "INV-2026-014" }), "INV-2026-014");
check("m3: ids stay identifiable", [val({ key: "buy_id", label: "Buy", value: 1234 }), val({ key: "file_id", label: "File", value: 77 }), val({ key: "id", label: "Id", value: 9 })], ["1234", "77", "9"]);
check("m4: money sent as a numeric string is masked", [val({ key: "amount", label: "Amount", value: "41500.50" }), val({ key: "inr_amount", label: "INR", value: "1,200" })], ["₹••••", "••••"]);
check("m4: a non-numeric string is not treated as money", val({ key: "amount_note", label: "Note", value: "pending" }), "pending");
setMoneyMasked(false);
check("shown again: real figures", val(card[1]), "$1,000.00");

if (failures > 0) {
  console.log(`\n${failures} confirmPreviewFormat check(s) FAILED`);
  process.exit(1);
}
console.log("\nAll confirmPreviewFormat checks passed");
