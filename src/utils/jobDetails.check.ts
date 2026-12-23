// Checks for utils/jobDetails.ts (ak-71dv slice 7). No test runner:
//   npx esbuild src/utils/jobDetails.check.ts --bundle --platform=node --format=esm \
//     --outfile=node_modules/.cache/jobDetails.check.mjs && node node_modules/.cache/jobDetails.check.mjs
import {
    DETAIL_VIEWS, detailsNote, detailView, fetchStatusRows, isCancellable, jobCountsLine, mergeJobRows,
    pageCount, pageRows, shortDayLabel, viewForStatus,
} from "./jobDetails.ts";
import type {JobDetail, JobSummary} from "../services/jobService.ts";

let failures = 0;
const check = (label: string, actual: unknown, expected: unknown): void => {
    if (JSON.stringify(actual) === JSON.stringify(expected)) {
        console.log(`ok   ${label}`);
        return;
    }
    failures += 1;
    console.log(`FAIL ${label}: got ${JSON.stringify(actual)}, want ${JSON.stringify(expected)}`);
};

const row = (id: number, status: JobDetail["status"], due: string): JobDetail => ({
    id, title: "Synthetic job", result: "", priority: "High", status, due_date: due, failures: 0, user_id: "x", job_type_disabled: false,
});
const job = (o: Partial<JobSummary>): JobSummary => ({
    title: "Synthetic job", priority: "High", pending_count: 2, overdue_count: 1, completed_count: 12, failed_count: 0, is_disabled: false, ...o,
});

check("default view = pending + overdue (the cancellable ones)", detailView("open").statuses, ["Overdue", "Pending"]);
check("every view's statuses are distinct", new Set(DETAIL_VIEWS.flatMap((v) => v.statuses)).size, DETAIL_VIEWS.flatMap((v) => v.statuses).length);
check("day cell → view", ["Pending", "Overdue", "Failed", "Deferred", "Completed", "Running"].map(viewForStatus), ["open", "open", "Failed", "Deferred", "Completed", "open"]);
check("only pending/overdue cancellable", ["Pending", "Overdue", "Failed", "Deferred", "Completed"].map(isCancellable), [true, true, false, false, false]);

const merged = mergeJobRows([
    [row(5, "Overdue", "2026-01-03T00:00:00"), row(2, "Overdue", "2026-01-01T00:00:00")],
    [row(9, "Pending", "2026-01-02T00:00:00"), row(1, "Pending", "2026-01-01T00:00:00"), row(7, "Pending", "not a date")],
]);
check("merged oldest due first, ties by id, bad dates last", merged.map((r) => r.id), [1, 2, 9, 5, 7]);
check("merge keeps every row", merged.length, 5);

const rows = Array.from({length: 23}, (_, i) => i);
check("page count", [pageCount(0), pageCount(10), pageCount(11), pageCount(23)], [1, 1, 2, 3]);
check("page slices", [pageRows(rows, 1).length, pageRows(rows, 3), pageRows(rows, 9)], [10, [20, 21, 22], [20, 21, 22]]);

check("counts line (design)", jobCountsLine(job({})), "12 done · 2 pending · 1 overdue · 0 failed");
check("counts line adds waiting only when any", jobCountsLine(job({deferred_count: 3})), "12 done · 2 pending · 1 overdue · 0 failed · 3 waiting");
check("disabled job", jobCountsLine(job({is_disabled: true})), "Disabled");

check("short day label", [shortDayLabel("2026-11-09"), shortDayLabel("2026-01-01")], ["9 Nov", "1 Jan"]);
check("bad key passes through", shortDayLabel("x"), "x");

// Review fix: the BE pages newest-first, so every page must be read.
// A fake BE over `n` rows (ids 1..n, newest first), counting requests.
const fakeBe = (n: number, totalOverride?: number) => {
    const all = Array.from({length: n}, (_, i) => row(n - i, "Overdue", "2026-01-01T00:00:00Z"));
    const calls: number[] = [];
    const fetchPage = async (page: number, perPage: number) => {
        calls.push(page);
        return {jobs: all.slice((page - 1) * perPage, page * perPage), total: totalOverride ?? n};
    };
    return {fetchPage, calls};
};
await (async () => {
    const a = fakeBe(250);
    const r = await fetchStatusRows(a.fetchPage);
    check("250 rows: all read over 3 pages", [r.rows.length, r.total, a.calls], [250, 250, [1, 2, 3]]);
    check("250 rows: the oldest (id 1) is reachable", r.rows.some((j) => j.id === 1), true);

    const b = fakeBe(100);
    const rb = await fetchStatusRows(b.fetchPage);
    check("exactly 100: stops after page 1 (total reached)", [rb.rows.length, b.calls], [100, [1]]);

    const c = fakeBe(7);
    const rc = await fetchStatusRows(c.fetchPage);
    check("short first page: one request", [rc.rows.length, c.calls], [7, [1]]);

    const d = fakeBe(2500);
    const rd = await fetchStatusRows(d.fetchPage);
    check("capped at 1000 (10 requests), total kept", [rd.rows.length, rd.total, d.calls.length], [1000, 2500, 10]);

    // BE total stale/absent: an empty page ends the loop.
    const e = fakeBe(150, 999);
    const re = await fetchStatusRows(e.fetchPage);
    check("stale total: stops on a short page", [re.rows.length, e.calls], [150, [1, 2]]);

    // A job shifting pages between requests is not listed twice.
    let n = 0;
    const dup = async (page: number) => {
        n += 1;
        const base = page === 1 ? 1 : 100;
        return {jobs: Array.from({length: page === 1 ? 100 : 20}, (_, i) => row(base + i, "Pending", "2026-01-01T00:00:00Z")), total: 120};
    };
    const rdup = await fetchStatusRows(dup);
    check("duplicate id across pages kept once", [rdup.rows.length, n], [119, 2]);
})();

check("note when capped", detailsNote(1000, 2500), "Showing the newest 1000 of 2500");
check("no note when complete", detailsNote(250, 250), null);

if (failures > 0) {
    console.log(`\n${failures} jobDetails check(s) FAILED`);
    process.exit(1);
}
console.log("\nAll jobDetails checks passed");
