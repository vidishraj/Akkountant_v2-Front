// Checks for utils/dataFileAge.ts. No test runner:
//   npx esbuild src/utils/dataFileAge.check.ts --bundle --platform=node --format=esm \
//     --outfile=node_modules/.cache/dataFileAge.check.mjs && node node_modules/.cache/dataFileAge.check.mjs
import {dataFileAgeNote} from "./dataFileAge.ts";

let failures = 0;
const check = (label: string, actual: unknown, expected: unknown): void => {
    if (JSON.stringify(actual) === JSON.stringify(expected)) {
        console.log(`ok   ${label}`);
        return;
    }
    failures += 1;
    console.log(`FAIL ${label}: got ${JSON.stringify(actual)}, want ${JSON.stringify(expected)}`);
};

const now = Date.parse("2026-12-25T06:00:00Z");
const ago = (days: number): string => new Date(now - days * 86400000).toISOString();
check("fresh today", dataFileAgeNote(ago(0), now), null);
check("fresh at 7 days", dataFileAgeNote(ago(7), now), null);
check("8 days", dataFileAgeNote(ago(8), now), "not updated in 8 days");
check("59 days", dataFileAgeNote(ago(59), now), "not updated in 59 days");
check("about six months", dataFileAgeNote(ago(185), now), "not updated in 6 months");
check("years", dataFileAgeNote(ago(800), now), "not updated in 2 years");
check("unparseable", dataFileAgeNote("not a date", now), null);
check("future date is fresh", dataFileAgeNote(ago(-3), now), null);

if (failures > 0) {
    console.log(`\n${failures} dataFileAge check(s) FAILED`);
    process.exit(1);
}
console.log("\nAll dataFileAge checks passed");
