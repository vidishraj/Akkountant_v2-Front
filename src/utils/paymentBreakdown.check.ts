// Checks for utils/paymentBreakdown.ts + its InvoiceFormTab wiring (ak-38wg P1).
// No test runner; run from the repo root:
//   npx esbuild src/utils/paymentBreakdown.check.ts --bundle --platform=node --format=esm \
//     --outfile=/home/opc/data/tmp/paymentBreakdown.check.mjs && node /home/opc/data/tmp/paymentBreakdown.check.mjs
// All data synthetic.
import {readFileSync} from "node:fs";
import {breakdownFromRows, invalidRowIds, newBreakdownRow, rowsFromBreakdown, sameBreakdown} from "./paymentBreakdown.ts";

let failures = 0;
const check = (label: string, actual: unknown, expected: unknown): void => {
    if (JSON.stringify(actual) === JSON.stringify(expected)) {
        console.log(`ok   ${label}`);
        return;
    }
    failures += 1;
    console.log(`FAIL ${label}: got ${JSON.stringify(actual)}, want ${JSON.stringify(expected)}`);
};

const rows = rowsFromBreakdown({Design: 1000, Hosting: 250.5});
check("record → rows keeps order, labels, amounts", rows.map((r) => [r.label, r.amount]), [["Design", 1000], ["Hosting", 250.5]]);
check("ids are unique", new Set(rows.map((r) => r.id)).size, 2);
check("rows → record round-trips", breakdownFromRows(rows), {breakdown: {Design: 1000, Hosting: 250.5}, issues: []});

// Renaming keeps the row's id and position (the old key={label} remounted it and moved it).
const renamed = rows.map((r, i) => (i === 0 ? {...r, label: "Desig"} : r));
check("rename keeps id + position", [renamed[0].id === rows[0].id, renamed.map((r) => r.label)], [true, ["Desig", "Hosting"]]);
check("rename writes the new label, nothing lost", breakdownFromRows(renamed).breakdown, {Desig: 1000, Hosting: 250.5});

// Duplicate label: was a silent overwrite of the other amount.
const dup = rows.map((r, i) => (i === 1 ? {...r, label: "Design"} : r));
const dupOut = breakdownFromRows(dup);
check("duplicate label → first kept, not overwritten", dupOut.breakdown, {Design: 1000});
check("duplicate label → validation issue (blocks Save)", dupOut.issues, ['Payment breakdown row 2: "Design" is already used; use a different label']);
check("duplicate row is marked invalid", [...invalidRowIds(dup)], [dup[1].id]);

// Blank label mid-retype: row stays, amount not saved silently.
const blank = rows.map((r, i) => (i === 0 ? {...r, label: "  "} : r));
check("blank label → issue, row kept in the editor", [breakdownFromRows(blank).issues, blank.length], [["Payment breakdown row 1: label is required"], 2]);

check("new row label skips used ones", newBreakdownRow(rowsFromBreakdown({"Item 2": 1, "Item 3": 2})).label, "Item 4");
check("new row starts at 0", newBreakdownRow([]).amount, 0);
check("sameBreakdown ignores order", sameBreakdown({a: 1, b: 2}, {b: 2, a: 1}), true);
check("sameBreakdown sees an amount change", sameBreakdown({a: 1}, {a: 2}), false);
check("sameBreakdown: missing vs empty", sameBreakdown(undefined, {}), true);

const tab = readFileSync("src/components/InvoiceCreator/InvoiceFormTab.tsx", "utf8");
check("rows keyed by stable id, not label", /breakdownRows\.map\(\(row, i\) => \(\s*<div key=\{row\.id\}/.test(tab) && !/key=\{key\} className=\{formStyles\.breakdownGrid\}/.test(tab), true);
check("validate includes breakdown issues", /errs\.push\(\.\.\.breakdownIssuesRef\.current\)/.test(tab), true);
check("external breakdown (load/template) resets the rows", /if \(sameBreakdown\(formBreakdown, breakdownFromRows\(rows\)\.breakdown\)\) return rows;/.test(tab), true);

if (failures > 0) {
    console.log(`\n${failures} paymentBreakdown check(s) FAILED`);
    process.exit(1);
}
console.log("\nAll paymentBreakdown checks passed");
