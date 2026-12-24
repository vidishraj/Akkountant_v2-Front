// Checks for ak-7fre (utils/menuAlign.ts + the Transactions AddMenu and the
// leftover touch targets). No test runner:
//   npx esbuild src/utils/menuAlign.check.ts --bundle --platform=node --format=esm \
//     --outfile=/tmp/menuAlign.check.mjs && node /tmp/menuAlign.check.mjs
// Run from the repo root.
import {readFileSync} from "node:fs";
import {menuAlign} from "./menuAlign.ts";

let failures = 0;
const check = (label: string, got: unknown, want: unknown): void => {
    if (got === want) { console.log(`ok   ${label}`); return; }
    failures += 1;
    console.log(`FAIL ${label}: got ${JSON.stringify(got)} want ${JSON.stringify(want)}`);
};

// menuAlign(triggerLeft, triggerRight, panelWidth, viewportWidth)
check("button at row start (740 landscape: 14..85, panel 200) → start", menuAlign(14, 85, 200, 740), "start");
check("button mid-row (640: 383..455) → end", menuAlign(383, 455, 200, 640), "end");
check("button mid-row (900: 531..603) → end", menuAlign(531, 603, 200, 900), "end");
check("exactly the margin left → end", menuAlign(140, 208, 200, 768), "end");
check("1px short of the margin → start", menuAlign(139, 207, 200, 768), "start");
check("neither fits: keep the one that overflows less", menuAlign(20, 40, 400, 300), "start");
check("NaN → end (old behaviour)", menuAlign(Number.NaN, 85, 200, 740), "end");

const tsx = readFileSync("src/pages/Transactions/Transactions.tsx", "utf8");
const scss = readFileSync("src/pages/Transactions/Transaction.module.scss", "utf8");
check("AddMenu measures on open and passes data-align",
    /setAlign\(menuAlign\(t\.left, t\.right, panelRef\.current\.offsetWidth, window\.innerWidth\)\)/.test(tsx)
    && tsx.includes("<div className={style.addMenuPanel} data-align={align}"), true);
check("start alignment only above the phone sheet",
    /@media \(min-width: 601px\) \{\s*\.addMenuPanel\[data-align="start"\] \{\s*left: 0;\s*right: auto;/.test(scss), true);
check("phone sheet still pins left/right 12px under 600px",
    /@media \(max-width: 600px\) \{\s*\.addMenuPanel \{\s*position: fixed;[\s\S]*?left: 12px;\s*right: 12px;/.test(scss), true);

const im = readFileSync("src/components/InvoiceManager/InvoiceManager.tsx", "utf8");
const ims = readFileSync("src/components/InvoiceManager/InvoiceManager.module.scss", "utf8");
check("Manage checkboxes sit in a hit-area label (select-all + row)", im.split("<label className={ownStyles.selHit}><input type=\"checkbox\"").length - 1, 2);
check("label is 44px on touch", /\.selHit \{\s*min-width: 44px;\s*min-height: 44px;/.test(ims), true);
check("phone card grid leaves 44px for the label (no overlap with the number cell)", /tr \{\s*display: grid;[^}]*grid-template-columns: 44px minmax\(0, 1fr\) auto;/.test(ims), true);
check("label has no negative margin (it was clipped by the table scroller)", /\.selHit \{[^}]*margin: -/.test(ims), false);
check("Manage filter inputs 44px on touch", /\.filters :global\(\.input\),\s*\.moreFilters :global\(\.input\) \{\s*min-height: 44px;/.test(ims), true);

const jobs = readFileSync("src/components/JobsDialogComponent/JobsDialog.module.scss", "utf8");
check("Jobs day cells: 20px bar + 12px invisible hit area above and below (44px)",
    /\.stripDay \{\s*height: 20px;\s*\}[\s\S]*?button\.stripDay \{\s*position: relative;\s*&::after \{\s*content: "";\s*position: absolute;\s*inset: -12px 0;/.test(jobs), true);

if (failures > 0) {
    console.log(`\n${failures} menuAlign check(s) FAILED`);
    process.exit(1);
}
console.log("\nAll menuAlign checks passed");
