// Checks for utils/jobStatus.ts (ak-4vsp). No test runner:
//   npx esbuild src/utils/jobStatus.check.ts --bundle --platform=node --format=esm \
//     --outfile=node_modules/.cache/jobStatus.check.mjs && node node_modules/.cache/jobStatus.check.mjs
import {
    DOMINANT_PRIORITY, STATUS_COLORS, STATUS_ORDER, deferredCount, dominantStatus,
    isTerminalRunStatus, problemCount, runToast, statusLabel, successRate, summaryTotal,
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

if (failures > 0) {
    console.log(`\n${failures} jobStatus check(s) FAILED`);
    process.exit(1);
}
console.log("\nAll jobStatus checks passed");
