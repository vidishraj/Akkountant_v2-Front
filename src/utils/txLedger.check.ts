// Checks for utils/txLedger.ts (ak-71dv slice 8). No test runner:
//   npx esbuild src/utils/txLedger.check.ts --bundle --platform=node --format=esm \
//     --outfile=node_modules/.cache/txLedger.check.mjs && node node_modules/.cache/txLedger.check.mjs
import {ariaSortFor, LEDGER_SORT_COLUMNS, monthOptionLabel, nextLedgerSort, sortIconFor} from "./txLedger.ts";

let failures = 0;
const check = (label: string, actual: unknown, expected: unknown): void => {
    if (JSON.stringify(actual) === JSON.stringify(expected)) {
        console.log(`ok   ${label}`);
        return;
    }
    failures += 1;
    console.log(`FAIL ${label}: got ${JSON.stringify(actual)}, want ${JSON.stringify(expected)}`);
};

const byDateDesc = {sortBy: "date", sortDirection: "desc"} as const;

check("BE column names are real Transactions columns",
    Object.values(LEDGER_SORT_COLUMNS), ["details", "tag", "date", "amount"]);
check("same column flips desc → asc", nextLedgerSort(byDateDesc, "date"), {sortBy: "date", sortDirection: "asc"});
check("same column flips asc → desc",
    nextLedgerSort({sortBy: "date", sortDirection: "asc"}, "date"), {sortBy: "date", sortDirection: "desc"});
check("new numeric column starts desc", nextLedgerSort(byDateDesc, "amount"), {sortBy: "amount", sortDirection: "desc"});
check("Description starts A → Z", nextLedgerSort(byDateDesc, "details"), {sortBy: "details", sortDirection: "asc"});
check("Category starts A → Z", nextLedgerSort(byDateDesc, "tag"), {sortBy: "tag", sortDirection: "asc"});
check("from a legacy bank sort, Date starts desc",
    nextLedgerSort({sortBy: "bank", sortDirection: "asc"}, "date"), {sortBy: "date", sortDirection: "desc"});

check("aria-sort active desc", ariaSortFor(byDateDesc, "date"), "descending");
check("aria-sort active asc", ariaSortFor({sortBy: "details", sortDirection: "asc"}, "details"), "ascending");
check("aria-sort inactive", ariaSortFor(byDateDesc, "amount"), "none");
check("icon active desc", sortIconFor(byDateDesc, "date"), "ph-arrow-down");
check("icon active asc", sortIconFor({sortBy: "amount", sortDirection: "asc"}, "amount"), "ph-arrow-up");
check("icon inactive", sortIconFor(byDateDesc, "details"), "");

check("month label December", monthOptionLabel("December, 2026"), "Dec 2026");
check("month label September", monthOptionLabel("September, 2025"), "Sep 2025");
check("month label May", monthOptionLabel("May, 2026"), "May 2026");
check("month label case-insensitive", monthOptionLabel("march, 2026"), "Mar 2026");
check("unknown shape unchanged", monthOptionLabel("2026-11"), "2026-11");
check("unknown month name unchanged", monthOptionLabel("Smarch, 2026"), "Smarch, 2026");

if (failures) {
    console.log(`${failures} txLedger check(s) failed`);
    process.exit(1);
}
console.log("All txLedger checks passed");
