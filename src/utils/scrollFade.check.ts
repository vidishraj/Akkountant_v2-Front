// Checks for ak-cgxj P3-1 (utils/scrollFade.ts + the ScrollFade wrappers). No test runner:
//   npx esbuild src/utils/scrollFade.check.ts --bundle --platform=node --format=esm \
//     --outfile=/tmp/scrollFade.check.mjs && node /tmp/scrollFade.check.mjs
// Run from the repo root.
import {readFileSync} from "node:fs";
import {scrollFadeState} from "./scrollFade.ts";

let failures = 0;
const check = (label: string, got: unknown, want: unknown): void => {
    if (got === want) { console.log(`ok   ${label}`); return; }
    failures += 1;
    console.log(`FAIL ${label}: got ${JSON.stringify(got)} want ${JSON.stringify(want)}`);
};

// scrollFadeState(scrollLeft, clientWidth, scrollWidth)
check("fits → no fade", scrollFadeState(0, 328, 328), null);
check("at start, more right", scrollFadeState(0, 328, 640), "right");
check("middle → both", scrollFadeState(150, 328, 640), "both");
check("at end → left", scrollFadeState(312, 328, 640), "left");
check("end with sub-pixel shortfall → left", scrollFadeState(311.5, 328, 640), "left");
check("1px overflow is noise", scrollFadeState(0, 328, 329), null);
check("2px overflow fades", scrollFadeState(0, 328, 330), "right");
check("NaN → no fade", scrollFadeState(Number.NaN, 328, 640), null);

// Every table the audit measured scrolling sideways at 360 is wrapped.
const wraps: Array<[string, string, number]> = [
    ["src/pages/Investments/InvestmentsLanding.tsx", "<ScrollFade className={style.tradesTableWrap}>", 2],
    ["src/components/InvestmentEmails/InvestmentEmails.tsx", "<ScrollFade className={style.tableWrap}>", 1],
    ["src/components/EPGHomeComponent/EPGHome.tsx", "<ScrollFade className={style.table}>", 3],
    ["src/components/KiteMonitoring/KiteMonitoring.tsx", "<ScrollFade className={style.tableWrap}>", 2],
    ["src/components/KiteMonitoring/AlertHistoryModal.tsx", "<ScrollFade className={style.tableWrap}>", 1],
    ["src/components/CustomerManager/CustomerDetailModal.tsx", "<ScrollFade className={styles.cdTableWrap}>", 1],
];
for (const [file, tag, n] of wraps) {
    check(`${file.split("/").pop()} wraps ${n}`, readFileSync(file, "utf8").split(tag).length - 1, n);
}
const css = readFileSync("src/styles/nocturne.css", "utf8");
for (const edge of ["left", "right", "both"]) {
    check(`fade CSS for ${edge} (with -webkit- for Safari)`,
        new RegExp(`\\[data-scroll-fade="${edge}"\\]\\s*\\{[^}]*-webkit-mask-image[^}]*\\bmask-image`).test(css), true);
}

if (failures > 0) {
    console.log(`\n${failures} scrollFade check(s) FAILED`);
    process.exit(1);
}
console.log("\nAll scrollFade checks passed");
