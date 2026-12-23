// Checks for utils/istDate.ts (ak-71dv: Past digests built UTC days). No test runner:
//   npx esbuild src/utils/istDate.check.ts --bundle --platform=node --format=esm \
//     --outfile=node_modules/.cache/istDate.check.mjs && node node_modules/.cache/istDate.check.mjs
// Run it under several host zones (TZ=UTC, TZ=Asia/Kolkata, TZ=America/Los_Angeles):
// the results must not depend on the machine's zone.
import {istDayKey, recentIstDays, shiftDayKey} from "./istDate.ts";

let failures = 0;
const check = (label: string, actual: unknown, expected: unknown): void => {
    if (JSON.stringify(actual) === JSON.stringify(expected)) {
        console.log(`ok   ${label}`);
        return;
    }
    failures += 1;
    console.log(`FAIL ${label}: got ${JSON.stringify(actual)}, want ${JSON.stringify(expected)}`);
};

// 03:00 IST on Dec 23 is 21:30 UTC on Dec 22: the window that used to break.
const earlyMorning = new Date("2026-12-22T21:30:00Z");
check("03:00 IST is today in IST, not the UTC day", istDayKey(earlyMorning), "2026-12-23");
check("the old UTC key was a day behind (the bug)", earlyMorning.toISOString().slice(0, 10), "2026-12-22");
check("Past digests start at today in the 00:00-05:30 window", recentIstDays(3, earlyMorning), ["2026-12-23", "2026-12-22", "2026-12-21"]);

check("23:59:59 IST stays on that day", istDayKey(new Date("2026-12-23T18:29:59Z")), "2026-12-23");
check("00:00 IST starts the next day", istDayKey(new Date("2026-12-23T18:30:00Z")), "2026-12-24");
check("05:29 IST (still UTC yesterday)", istDayKey(new Date("2026-12-23T23:59:00Z")), "2026-12-24");
check("05:30 IST (UTC catches up)", istDayKey(new Date("2026-12-24T00:00:00Z")), "2026-12-24");

check("shift across a month", shiftDayKey("2026-12-01", -1), "2026-11-30");
check("shift across a year", shiftDayKey("2027-01-01", -1), "2026-12-31");
check("shift onto a leap day", shiftDayKey("2028-03-01", -1), "2028-02-29");
check("shift forward", shiftDayKey("2026-02-28", 1), "2026-03-01");
check("shift by 0", shiftDayKey("2026-12-23", 0), "2026-12-23");

const list = recentIstDays(30, earlyMorning);
check("30 days", list.length, 30);
check("30th entry is 29 days back", list[29], "2026-11-24");
check("newest first, no duplicates", new Set(list).size === 30 && list.every((d, i) => i === 0 || d < list[i - 1]), true);
check("all keys YYYY-MM-DD", list.every((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)), true);

if (failures > 0) {
    console.log(`\n${failures} istDate check(s) FAILED`);
    process.exit(1);
}
console.log(`\nAll istDate checks passed (TZ=${process.env.TZ ?? "host"})`);
