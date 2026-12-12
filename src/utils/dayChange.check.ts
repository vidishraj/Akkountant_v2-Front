// Checks for utils/dayChange.ts (ak-3qom). No test runner:
//   npx esbuild src/utils/dayChange.check.ts --bundle --platform=node --format=esm \
//     --outfile=node_modules/.cache/dayChange.check.mjs && node node_modules/.cache/dayChange.check.mjs
import {aggregateDayChange} from "./dayChange.ts";
import type {MSNListResponse} from "./interfaces.ts";

let failures = 0;
const check = (label: string, actual: unknown, expected: unknown): void => {
    if (JSON.stringify(actual) === JSON.stringify(expected)) {
        console.log(`ok   ${label}`);
        return;
    }
    failures += 1;
    console.log(`FAIL ${label}: got ${JSON.stringify(actual)}, want ${JSON.stringify(expected)}`);
};

// Row stub: the day change rides on buyPrice so the aggregate can be checked
// without market fixtures; null = unknown (the real helper's "unknown" case).
const r = (amt: number | null) => ({buyPrice: amt} as unknown as MSNListResponse);
const amt = (row: MSNListResponse) => (row as unknown as {buyPrice: number | null}).buyPrice;

check("P0-4 regression: only stocks loaded → unknown, NOT the stocks figure",
    aggregateDayChange({stocks: [r(500)]}, amt), {dayChange: 0, dayChangeKnown: false});
check("a list still loading (null) → unknown",
    aggregateDayChange({stocks: [r(500)], mf: [r(10)], nps: null}, amt), {dayChange: 0, dayChangeKnown: false});
check("all three loaded → sum", aggregateDayChange({stocks: [r(500.1)], mf: [r(-20.2)], nps: [r(0.3)]}, amt),
    {dayChange: 480.2, dayChangeKnown: true});
check("an empty LOADED list counts as zero", aggregateDayChange({stocks: [r(100)], mf: [], nps: []}, amt),
    {dayChange: 100, dayChangeKnown: true});
check("one unknown row poisons the total", aggregateDayChange({stocks: [r(100), r(null)], mf: [], nps: []}, amt),
    {dayChange: 0, dayChangeKnown: false});
check("no holdings at all → unknown (not ₹0 today)", aggregateDayChange({stocks: [], mf: [], nps: []}, amt),
    {dayChange: 0, dayChangeKnown: false});
check("paise-exact (0.1 + 0.2)", aggregateDayChange({stocks: [r(0.1), r(0.2)], mf: [], nps: []}, amt).dayChange, 0.3);
check("non-finite row amount → unknown", aggregateDayChange({stocks: [r(NaN)], mf: [], nps: []}, amt).dayChangeKnown, false);
check("negative total", aggregateDayChange({stocks: [r(-1200.5)], mf: [r(200)], nps: []}, amt), {dayChange: -1000.5, dayChangeKnown: true});

if (failures > 0) {
    console.log(`\n${failures} dayChange check(s) FAILED`);
    process.exit(1);
}
console.log("\nAll dayChange checks passed");
