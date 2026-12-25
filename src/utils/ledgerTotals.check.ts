// Checks for utils/ledgerTotals.ts (ak-beju, ak-alg5 H1). No test runner; run with:
//   npx esbuild src/utils/ledgerTotals.check.ts --bundle --platform=node \
//     --format=esm --outfile=node_modules/.cache/ledgerTotals.check.mjs \
//     && node node_modules/.cache/ledgerTotals.check.mjs
// All values are synthetic.
import {readFileSync} from "node:fs";
import {ledgerUnknownNote, readLedgerTotals} from "./ledgerTotals.ts";

let failures = 0;
const check = (label: string, actual: unknown, expected: unknown): void => {
    if (JSON.stringify(actual) === JSON.stringify(expected)) {
        console.log(`ok   ${label}`);
        return;
    }
    failures += 1;
    console.log(`FAIL ${label}: got ${JSON.stringify(actual)}, want ${JSON.stringify(expected)}`);
};

check("numbers verbatim", readLedgerTotals({in_sum: 1200.5, out_sum: 200.25, net: 1000.25}), {in: 1200.5, out: 200.25, net: 1000.25});
check("numeric strings accepted", readLedgerTotals({in_sum: "10", out_sum: "4", net: "6"}), {in: 10, out: 4, net: 6});
check("real zero kept", readLedgerTotals({in_sum: 0, out_sum: 0, net: 0}), {in: 0, out: 0, net: 0});
check("negative net kept (no FE re-derivation)", readLedgerTotals({in_sum: 5, out_sum: 9, net: -4}), {in: 5, out: 9, net: -4});
check("empty body → unknown, not 0", readLedgerTotals({}), null);
check("null body → unknown", readLedgerTotals(null), null);
check("one field missing → unknown", readLedgerTotals({in_sum: 5, out_sum: 1}), null);
check("non-numeric → unknown", readLedgerTotals({in_sum: "x", out_sum: 1, net: 1}), null);
check("null field → unknown", readLedgerTotals({in_sum: null, out_sum: 1, net: 1}), null);
check("empty string → unknown", readLedgerTotals({in_sum: "", out_sum: 1, net: 1}), null);
check("note while loading", ledgerUnknownNote(false), "Loading…");
check("note on failure", ledgerUnknownNote(true), "Couldn't load");

// Statics: Home no longer seeds or resets the tile to 0.
const home = readFileSync("src/pages/Home/Home.tsx", "utf8");
check("no useState<number>(0) ledger seed", /setLedger(In|Out|NetFromBe)/.test(home), false);
check("catch marks the tile failed", /setLedger\(null\);\s*setLedgerFailed\(true\);/.test(home), true);
check("unknown net renders —", home.includes('ledgerNet === null\n                                ? "—"'), true);
check("unknown sub uses the note", home.includes("ledgerUnknownNote(ledgerFailed)"), true);

if (failures) {
    console.log(`\n${failures} FAILED`);
    process.exit(1);
}
console.log("\nall ok");
