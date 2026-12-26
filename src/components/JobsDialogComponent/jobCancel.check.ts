// Checks for ak-mly8: cancelling scheduled jobs (a row's Cancel, or Cancel
// selected) goes through a confirm that names how many jobs. Synthetic data.
//   scripts/run-checks (or esbuild --packages=external + node)
import {readFileSync} from "node:fs";
import {jobCancelCopy} from "./jobCancel.ts";

let failures = 0;
const check = (label: string, actual: unknown, expected: unknown): void => {
    if (JSON.stringify(actual) === JSON.stringify(expected)) {
        console.log(`ok   ${label}`);
        return;
    }
    failures += 1;
    console.log(`FAIL ${label}: got ${JSON.stringify(actual)}, want ${JSON.stringify(expected)}`);
};

// ── copy names the count ──
check("one job", jobCancelCopy({title: "KiteSync", ids: [7]}), {
    heading: "Cancel this job?", body: "This KiteSync job won't run.", confirmLabel: "Cancel job",
});
check("three jobs", jobCancelCopy({title: "KiteSync", ids: [1, 2, 3]}), {
    heading: "Cancel 3 jobs?", body: "These 3 KiteSync jobs won't run.", confirmLabel: "Cancel 3 jobs",
});
check("blank title falls back to 'scheduled'", jobCancelCopy({title: "  ", ids: [1, 2]}).body, "These 2 scheduled jobs won't run.");

// ── wiring: the BE calls only run after the confirm ──
const tsx = readFileSync("src/components/JobsDialogComponent/JobsDialogComponent.tsx", "utf8");
const body = (name: string): string => {
    const at = tsx.indexOf(`const ${name} = `);
    if (at < 0) return "";
    const next = tsx.indexOf("\n    const ", at + 1);
    return tsx.slice(at, next < 0 ? undefined : next);
};
check("row Cancel only opens the confirm (no cancelJob call)",
    /setCancelRequest\(\{title, ids: \[jobId\], kind: "one"\}\)/.test(body("handleCancelJob")) && !/cancelJob\(/.test(body("handleCancelJob")), true);
check("Cancel selected only opens the confirm (no cancelJobsBulk call)",
    /setCancelRequest\(\{title, ids, kind: "bulk"\}\)/.test(body("handleCancelSelected")) && !/cancelJobsBulk\(/.test(body("handleCancelSelected")), true);
check("cancelJob / cancelJobsBulk are called only from runCancel",
    (tsx.match(/await cancelJob\(/g) ?? []).length === 1 && (tsx.match(/await cancelJobsBulk\(/g) ?? []).length === 1
    && /await cancelJob\(req\.ids\[0\]\)/.test(body("runCancel")) && /await cancelJobsBulk\(req\.ids\)/.test(body("runCancel")), true);
check("runCancel is single-flight (ref guard)", /if \(!req \|\| cancelBusyRef\.current\) return;/.test(body("runCancel")), true);
check("the Jobs dialog is locked while the confirm is open", /locked=\{cancelRequest !== null\}/.test(tsx), true);
check("the confirm is rendered with the request", /<JobCancelConfirm\s+request=\{cancelRequest\}/.test(tsx), true);

const confirm = readFileSync("src/components/JobsDialogComponent/JobCancelConfirm.tsx", "utf8");
check("confirm is an alertdialog with the shared focus trap", /role="alertdialog"/.test(confirm) && /useModalA11y\(/.test(confirm), true);
check("confirm button gets first focus (Enter confirms)", /firstFocusableRef: confirmRef/.test(confirm) && /ref=\{confirmRef\}/.test(confirm), true);
check("Esc dismisses (not while busy)", /e\.key === "Escape" && !busy/.test(confirm), true);

if (failures > 0) {
    console.log(`\n${failures} jobCancel check(s) FAILED`);
    process.exit(1);
}
console.log("\nAll jobCancel checks passed");
