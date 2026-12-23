// Checks for utils/wireDate.ts (ak-4msw). No test runner in the repo; run with:
//   npx esbuild src/utils/wireDate.check.ts --bundle --platform=node \
//     --format=esm --outfile=node_modules/.cache/wireDate.check.mjs \
//     && node node_modules/.cache/wireDate.check.mjs
// Run it under different TZs to prove TZ-independence, e.g.
//   TZ=Asia/Kolkata node … ; TZ=America/Los_Angeles node … ; TZ=UTC node …
import {formatLedgerDay, formatLedgerDayShort, istYear, wireCalendarParts} from "./wireDate.ts";

let failures = 0;
const check = (label: string, actual: unknown, expected: unknown): void => {
    if (JSON.stringify(actual) === JSON.stringify(expected)) {
        console.log(`ok   ${label}`);
        return;
    }
    failures += 1;
    console.log(`FAIL ${label}: got ${JSON.stringify(actual)}, want ${JSON.stringify(expected)}`);
};

// Real prod shape: Flask http_date() of a naive IST datetime.
check("prod midnight row", formatLedgerDay("Thu, 01 Oct 2026 00:00:00 GMT"), "Thu, Oct 1, 2026");
check("prod 23:30 IST row stays Oct 1 (no +1 day)", formatLedgerDay("Thu, 01 Oct 2026 23:30:00 GMT"), "Thu, Oct 1, 2026");
check("prod 00:15 row stays Oct 1 (no -1 day)", formatLedgerDay("Thu, 01 Oct 2026 00:15:00 GMT"), "Thu, Oct 1, 2026");
check("prod month-end", formatLedgerDay("Wed, 30 Sep 2026 18:45:10 GMT"), "Wed, Sep 30, 2026");
check("prod leap day", formatLedgerDay("Thu, 29 Feb 2024 12:00:00 GMT"), "Thu, Feb 29, 2024");
check("parts from prod shape", wireCalendarParts("Thu, 01 Oct 2026 23:30:00 GMT"), {y: 2026, m: 10, d: 1});
// Other shapes the BE / older data use.
check("ISO date", formatLedgerDay("2026-10-01"), "Thu, Oct 1, 2026");
check("naive datetime", formatLedgerDay("2026-10-01 23:30:00"), "Thu, Oct 1, 2026");
check("naive ISO-T", formatLedgerDay("2026-10-01T23:30"), "Thu, Oct 1, 2026");
check("day-first dashes", formatLedgerDay("01-10-2026"), "Thu, Oct 1, 2026");
check("day-first slashes", formatLedgerDay("1/10/2026"), "Thu, Oct 1, 2026");
check("RFC without weekday", formatLedgerDay("01 Oct 2026 10:00:00 GMT"), "Thu, Oct 1, 2026");
// Rejections → null (caller shows "—", never a wrong day).
check("impossible date", formatLedgerDay("Mon, 31 Feb 2026 00:00:00 GMT"), null);
check("junk", formatLedgerDay("October 1"), null);
check("empty", formatLedgerDay(""), null);
check("null", formatLedgerDay(null), null);

// ── ak-mpps: compact phone ledger date ──
check("short: this year → '1 Oct'", formatLedgerDayShort("2026-10-01", 2026), "1 Oct");
check("short: other year → '1 Oct 2025'", formatLedgerDayShort("2025-10-01", 2026), "1 Oct 2025");
check("short: datetime string uses its calendar day (no TZ shift)", formatLedgerDayShort("2026-12-31T23:30:00", 2026), "31 Dec");
check("short: dd-mm-yyyy wire form", formatLedgerDayShort("05-03-2026", 2026), "5 Mar");
check("short: garbage → null", [formatLedgerDayShort("x", 2026), formatLedgerDayShort(null, 2026), formatLedgerDayShort("", 2026)], [null, null, null]);
check("istYear: 20:00 UTC on 31 Dec is next year in IST", istYear(new Date("2026-12-31T20:00:00Z")), 2027);

if (failures > 0) {
    console.log(`\n${failures} wireDate check(s) FAILED`);
    process.exit(1);
}
console.log("\nAll wireDate checks passed");
