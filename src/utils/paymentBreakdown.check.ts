// Checks for utils/paymentBreakdown.ts + its InvoiceFormTab wiring (ak-38wg P1).
// No test runner; run from the repo root:
//   npx esbuild src/utils/paymentBreakdown.check.ts --bundle --platform=node --format=esm \
//     --outfile=node_modules/.cache/paymentBreakdown.check.mjs && node node_modules/.cache/paymentBreakdown.check.mjs
// All data synthetic.
import {readFileSync} from "node:fs";
import {breakdownAmount, breakdownFromRows, invalidRowIds, newBreakdownRow, rowsFromBreakdown} from "./paymentBreakdown.ts";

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
check("duplicate row is marked invalid", [...invalidRowIds(dup).label], [dup[1].id]);

// Blank label mid-retype: row stays, amount not saved silently.
const blank = rows.map((r, i) => (i === 0 ? {...r, label: "  "} : r));
check("blank label → issue, row kept in the editor", [breakdownFromRows(blank).issues, blank.length], [["Payment breakdown row 1: label is required"], 2]);

check("new row label skips used ones", newBreakdownRow(rowsFromBreakdown({"Item 2": 1, "Item 3": 2})).label, "Item 4");
check("new row starts at 0", newBreakdownRow([]).amount, 0);

// Review n2: labels are trimmed, for the duplicate check and the saved key.
const spaced = rowsFromBreakdown({Design: 1000}).concat(rowsFromBreakdown({" Design ": 5}));
check("n2: ' Design ' repeats 'Design'", breakdownFromRows(spaced), {breakdown: {Design: 1000}, issues: ['Payment breakdown row 2: "Design" is already used; use a different label']});
check("n2: saved key is trimmed", breakdownFromRows(rowsFromBreakdown({"  Hosting ": 250})).breakdown, {Hosting: 250});

// Review n3: the server hides keys starting with "_", so they are rejected.
const under = rowsFromBreakdown({_fee: 10, " _x": 2});
check("n3: '_' labels rejected (also after trim), not saved", breakdownFromRows(under), {breakdown: {}, issues: ['Payment breakdown row 1: a label can\'t start with "_"', 'Payment breakdown row 2: a label can\'t start with "_"']});
check("n3: '_' row label is marked invalid", invalidRowIds(under).label.size, 2);
check("n3: '_' inside a label is fine", breakdownFromRows(rowsFromBreakdown({"Fee_1": 3})).breakdown, {"Fee_1": 3});

// Review m2: negative amounts rejected; amounts rounded to 2dp at entry.
const neg = rowsFromBreakdown({Refund: -50, Design: 100});
check("m2: negative amount → issue, not saved", breakdownFromRows(neg), {breakdown: {Design: 100}, issues: ["Payment breakdown row 1: amount can't be negative"]});
check("m2: negative amount marks the amount input, not the label", [[...invalidRowIds(neg).amount], invalidRowIds(neg).label.size], [[neg[0].id], 0]);
check("m2: zero is allowed", breakdownFromRows(rowsFromBreakdown({Waived: 0})).issues, []);
for (const [raw, want] of [["12.345", 12.35], ["1.005", 1.01], ["0.125", 0.13], ["12.344", 12.34], ["1500", 1500], ["1500.5", 1500.5], [".5", 0.5], ["7.", 7], ["", 0], ["-3.456", -3.46], ["-0.001", 0], ["1e3", 1000], ["99999999.999", 100000000]] as const) {
    check(`m2: entry ${JSON.stringify(raw)} → ${want}`, breakdownAmount(raw), want);
}

const tab = readFileSync("src/components/InvoiceCreator/InvoiceFormTab.tsx", "utf8");
check("rows keyed by stable id, not label", /breakdownRows\.map\(\(row, i\) => \(\s*<div key=\{row\.id\}/.test(tab) && !/key=\{key\} className=\{formStyles\.breakdownGrid\}/.test(tab), true);
check("validate includes breakdown issues", /errs\.push\(\.\.\.breakdownIssuesRef\.current\)/.test(tab), true);
// Review m1: a load/template/reset must clear the old rows' issues BEFORE
// validating (the old effect ran after updateFormData had validated).
const upd = tab.slice(tab.indexOf("const updateFormData = useCallback("), tab.indexOf("const updateField ="));
const resetAt = upd.indexOf("breakdownIssuesRef.current = [];"), validateAt = upd.indexOf("validate(recalculated)");
check("m1: updateFormData resets external breakdown rows + issues before validate", resetAt > 0 && validateAt > resetAt && /if \(incoming !== ownBreakdownRef\.current\)/.test(upd) && /setBreakdownRows\(rowsFromBreakdown\(incoming\)\)/.test(upd), true);
check("m1: the editor marks its own record (no reset on its own writes)", /breakdownIssuesRef\.current = issues;\s*ownBreakdownRef\.current = breakdown;/.test(tab), true);
check("m1: no after-the-fact reset effect left", /sameBreakdown|formBreakdown/.test(tab), false);
check("m2: amount input rounds at entry + marks invalid", /amount: breakdownAmount\(e\.target\.value\)/.test(tab) && /aria-invalid=\{invalidBreakdownIds\.amount\.has\(row\.id\)/.test(tab), true);

if (failures > 0) {
    console.log(`\n${failures} paymentBreakdown check(s) FAILED`);
    process.exit(1);
}
console.log("\nAll paymentBreakdown checks passed");
