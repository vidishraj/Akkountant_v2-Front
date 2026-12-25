// Checks for utils/jobStatus.ts (ak-4vsp). No test runner:
//   npx esbuild src/utils/jobStatus.check.ts --bundle --platform=node --format=esm \
//     --outfile=node_modules/.cache/jobStatus.check.mjs && node node_modules/.cache/jobStatus.check.mjs
import {readFileSync} from "node:fs";
import {
    jobDisplayName,
    jobNameMap,
    DOMINANT_PRIORITY, STATUS_COLORS, STATUS_ORDER, deferredCount, dominantStatus,
    isTerminalRunStatus, lastNDatesIst, problemCount, runPollShouldGiveUp, runToast, statusLabel,
    successRate, summaryTotal,
} from "./jobStatus.ts";
import type {JobSummary} from "../services/jobService.ts";

let failures = 0;
const check = (label: string, actual: unknown, expected: unknown): void => {
    if (JSON.stringify(actual) === JSON.stringify(expected)) {
        console.log(`ok   ${label}`);
        return;
    }
    failures += 1;
    console.log(`FAIL ${label}: got ${JSON.stringify(actual)}, want ${JSON.stringify(expected)}`);
};

// Day-cell priority: Failed > Overdue > Deferred > Pending > Completed.
check("priority order", DOMINANT_PRIORITY, ["Failed", "Overdue", "Deferred", "Pending", "Completed"]);
check("Deferred beats Pending and Completed", dominantStatus({Completed: 4, Pending: 2, Deferred: 1}), "Deferred");
check("Overdue beats Deferred", dominantStatus({Deferred: 5, Overdue: 1}), "Overdue");
check("Failed beats everything", dominantStatus({Deferred: 5, Overdue: 3, Failed: 1}), "Failed");
check("Deferred alone is not hidden", dominantStatus({Deferred: 2}), "Deferred");
check("zero counts are ignored", dominantStatus({Failed: 0, Deferred: 0, Pending: 1}), "Pending");
check("empty day → Completed (unchanged)", dominantStatus({}), "Completed");

// Run-now polling ends on Deferred; toast is info, never error.
check("terminal statuses", ["running", "Completed", "Failed", "Deferred"].map(isTerminalRunStatus), [false, true, true, true]);
check("Deferred run → info toast", runToast("Deferred"), {type: "info", deferred: true});
check("Completed → success, Failed → error",
    [runToast("Completed").type, runToast("Failed").type], ["success", "error"]);

// Labels / colours.
check("Deferred label", statusLabel("Deferred"), "Waiting – AI limit, retrying");
check("other labels unchanged / unknown passes through",
    ["Pending", "Overdue", "Completed", "Failed", "Running"].map(statusLabel), ["Pending", "Overdue", "Completed", "Failed", "Running"]);
check("legend has all 5 statuses incl. Deferred", [...STATUS_ORDER].sort(), ["Completed", "Deferred", "Failed", "Overdue", "Pending"]);
check("Deferred colour differs from Failed and Overdue (never red)",
    [STATUS_COLORS.Deferred !== STATUS_COLORS.Failed, STATUS_COLORS.Deferred !== STATUS_COLORS.Overdue, STATUS_COLORS.Deferred !== STATUS_COLORS.Pending],
    [true, true, true]);

// Counts: deferred is in the total, never in the problem (health) count.
const job = (over: Partial<JobSummary>): JobSummary => ({
    title: "T", priority: "High", pending_count: 1, overdue_count: 0, completed_count: 6, failed_count: 0,
    is_disabled: false, ...over,
});
check("deferred_count included in the total", summaryTotal(job({deferred_count: 3})), 10);
check("older BE without deferred_count → 0", [deferredCount(job({})), summaryTotal(job({}))], [0, 7]);
check("deferred never counted as a problem", problemCount(job({deferred_count: 9})), 0);
// Success % leaves Deferred out of the denominator (neither success nor failure).
check("deferred does not lower success %", [successRate(job({})), successRate(job({deferred_count: 5}))], [86, 86]);
check("failed still lowers it", successRate(job({failed_count: 1})), 75);
check("only deferred / nothing recorded → 0", [
    successRate(job({pending_count: 0, completed_count: 0, deferred_count: 3})),
    successRate(job({pending_count: 0, completed_count: 0})),
], [0, 0]);
check("failed + overdue still are", problemCount(job({failed_count: 2, overdue_count: 1, deferred_count: 4})), 3);

// ak-5tbv: run-now polling stops on a 404 (run unknown after a BE restart) or after 5 failures.
check("404 → give up at once", runPollShouldGiveUp({response: {status: 404}}, 1), true);
check("network error → retry, then give up at 5", [1, 4, 5].map((n) => runPollShouldGiveUp(new Error("Network Error"), n)), [false, false, true]);
check("500 → retry", runPollShouldGiveUp({response: {status: 500}}, 2), false);
// ak-5tbv: the 90-day grid keys are IST dates. 2026-03-13 20:00 UTC = 2026-03-14 01:30 IST.
const late = new Date("2026-03-13T20:00:00Z");
check("IST today after midnight IST (still the 13th in UTC)", lastNDatesIst(1, late), ["2026-03-14"]);
check("3 days, oldest first", lastNDatesIst(3, late), ["2026-03-12", "2026-03-13", "2026-03-14"]);
check("90 entries, unique, last is today", (() => { const d = lastNDatesIst(90, late); return [d.length, new Set(d).size, d[89]]; })(), [90, 90, "2026-03-14"]);

// ak-86w4 (fkqi F6): the BE answers a failed jobs query with 200 and no `jobs`.
check("jobs map: undefined → {}", jobNameMap(undefined), {});
check("jobs map: null / array / string → {}", [jobNameMap(null), jobNameMap(["a"]), jobNameMap("x")], [{}, {}, {}]);
check("jobs map: keeps string labels, drops others", jobNameMap({a: "Daily mail scan", b: 3, c: "", d: null}), {a: "Daily mail scan"});

// ak-86w4 (fkqi F28): a cancel refetches the details past the cache, and the
// refresh id carries the same params as a normal load (it was param-less).
{
    const dlg = readFileSync("src/components/JobsDialogComponent/JobsDialogComponent.tsx", "utf8");
    check("afterCancel reloads details fresh", /loadDetails\(title, cur\.view, cur\.page, true\)/.test(dlg), true);
    check("fresh flag reaches the fetch", /fetchJobsByTitleStatus\(title, s, p, perPage, fresh\)/.test(dlg), true);
    check("jobs map guarded in the dialog", /setAvailableJobs\(jobNameMap\(/.test(dlg), true);
    const svc = readFileSync("src/services/jobService.ts", "utf8");
    const fn = svc.slice(svc.indexOf("export async function fetchJobsByTitleStatus"), svc.indexOf("export async function fetchJobsByTitleStatus") + 900);
    check("by-title-status refresh keeps its params", /withCacheCleared\(\{params\}\)/.test(fn), true);
}

// ak-xkkw P3: card headings use the jobs-table label, not the raw key.
check("display name: label without its parenthetical", jobDisplayName("SetMFRate", {SetMFRate: "Set Mutual Funds Rate (AMFI daily NAV)"}), "Set Mutual Funds Rate");
check("display name: label with no parenthetical", jobDisplayName("SetEPFRate", {SetEPFRate: "Set EPF Rates"}), "Set EPF Rates");
check("display name: falls back to the key", jobDisplayName("CheckMail", {}), "CheckMail");
check("display name: blank label falls back", jobDisplayName("X", {X: "  "}), "X");
check("display name: prototype key falls back", jobDisplayName("constructor", {}), "constructor");

if (failures > 0) {
    console.log(`\n${failures} jobStatus check(s) FAILED`);
    process.exit(1);
}
console.log("\nAll jobStatus checks passed");
