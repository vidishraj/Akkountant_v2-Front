// Checks for utils/invoiceCounts.ts (ak-eke8, BE ak-iicj). No test runner:
//   npx esbuild src/utils/invoiceCounts.check.ts --bundle --platform=node --format=esm \
//     --outfile=node_modules/.cache/invoiceCounts.check.mjs && node node_modules/.cache/invoiceCounts.check.mjs
import {fyLabelFrom, pendingCount, readFySummary, readStatusCounts} from "./invoiceCounts.ts";

let failures = 0;
const check = (label: string, actual: unknown, expected: unknown): void => {
    if (JSON.stringify(actual) === JSON.stringify(expected)) {
        console.log(`ok   ${label}`);
        return;
    }
    failures += 1;
    console.log(`FAIL ${label}: got ${JSON.stringify(actual)}, want ${JSON.stringify(expected)}`);
};

// Shape exactly as BE ak-iicj f60b717 dashboardService._status_counts emits it.
const all = {draft: 2, sent: 5, paid: 31, overdue: 7, partially_paid: 1};
const c = readStatusCounts(all)!;
check("all-time counts read verbatim", [c.draft, c.sent, c.paid, c.overdue, c.partially_paid], [2, 5, 31, 7, 1]);
check("total = sum", c.total, 46);
check("pending = sent + part-paid (drafts are not issued)", pendingCount(c), 6);
check("7 overdue even though only 5 recent invoices exist (the old cap)", c.overdue > 5, true);

check("missing field (older BE) → null, never a guessed count", [readStatusCounts(undefined), readStatusCounts(null)], [null, null]);
check("a missing status key → null", readStatusCounts({draft: 1, sent: 1, paid: 1, overdue: 1}), null);
check("negative / fractional / string counts → null",
    [readStatusCounts({...all, paid: -1}), readStatusCounts({...all, paid: 1.5}), readStatusCounts({...all, paid: "3"})], [null, null, null]);

const fy = readFySummary({fyStart: "2026-04-01", fyEnd: "2027-03-31", count: 12, byStatus: {...all, paid: 9, overdue: 1, sent: 1, partially_paid: 0, draft: 1}})!;
check("FY summary read", [fy.fyStart, fy.fyEnd, fy.count, fy.byStatus.paid], ["2026-04-01", "2027-03-31", 12, 9]);
check("FY label from the BE start year", fyLabelFrom(fy), "FY 2026-27");
check("FY summary without byStatus → null", readFySummary({fyStart: "2026-04-01", fyEnd: "2027-03-31", count: 3}), null);
check("FY summary with a bad date → null", readFySummary({fyStart: "Apr 2026", fyEnd: "2027-03-31", count: 3, byStatus: all}), null);
check("FY summary with a bad count → null", readFySummary({fyStart: "2026-04-01", fyEnd: "2027-03-31", count: -2, byStatus: all}), null);

if (failures > 0) {
    console.log(`\n${failures} invoiceCounts check(s) FAILED`);
    process.exit(1);
}
console.log("\nAll invoiceCounts checks passed");
