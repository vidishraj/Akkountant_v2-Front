/**
 * ak-71dv (slice 7): rules for the Jobs dialog's per-job "Details" table
 * (AccountMenu.dc.html › Jobs). Pure, so jobDetails.check.ts can pin them.
 *
 * The design shows ONE table per job ("Select pending or overdue jobs to
 * cancel" + "Cancel selected"). The BE lists jobs one status at a time
 * (jobs/by-title-status requires `status`), so a view is a set of statuses
 * fetched separately and merged here.
 */
import type {JobDetail, JobSummary} from "../services/jobService.ts";
import {deferredCount} from "./jobStatus.ts";

export type DetailViewKey = "open" | "Failed" | "Deferred" | "Completed";

export interface DetailView {
    key: DetailViewKey;
    label: string;
    statuses: string[];
}

/** "open" (the design's default) = the cancellable ones. */
export const DETAIL_VIEWS: DetailView[] = [
    {key: "open", label: "Pending & overdue", statuses: ["Overdue", "Pending"]},
    {key: "Failed", label: "Failed", statuses: ["Failed"]},
    {key: "Deferred", label: "Waiting (AI limit)", statuses: ["Deferred"]},
    {key: "Completed", label: "Completed", statuses: ["Completed"]},
];

export const detailView = (key: DetailViewKey): DetailView =>
    DETAIL_VIEWS.find((v) => v.key === key) ?? DETAIL_VIEWS[0];

/** The view a timeline day opens: its worst status (Pending/Overdue → "open"). */
export function viewForStatus(status: string): DetailViewKey {
    if (status === "Failed" || status === "Deferred" || status === "Completed") return status;
    return "open";
}

/** Only pending / overdue jobs can be cancelled (BE rule). */
export const isCancellable = (status: string): boolean =>
    status === "Pending" || status === "Overdue";

/** Rows per request (BE max per_page is 100). */
export const DETAIL_FETCH_LIMIT = 100;
/** Most rows read per status (10 requests); beyond it the note says so. */
export const DETAIL_MAX_ROWS = 1000;
export const DETAIL_PAGE_SIZE = 10;

export interface StatusPage {
    jobs: JobDetail[];
    /** BE pagination.total; undefined when the BE omitted it. */
    total?: number;
}

/**
 * Every row of one status, up to `cap`. The BE orders by due date NEWEST
 * first, so stopping after page 1 hid the oldest (most overdue) jobs: keep
 * reading pages until the BE total is reached, an empty page comes back, or
 * the cap. Rows are de-duplicated by id (a job can shift pages between
 * requests). When capped, the missing rows are the oldest ones.
 */
export async function fetchStatusRows(
    fetchPage: (page: number, perPage: number) => Promise<StatusPage>,
    cap = DETAIL_MAX_ROWS,
    perPage = DETAIL_FETCH_LIMIT,
): Promise<{rows: JobDetail[]; total: number}> {
    const seen = new Map<number, JobDetail>();
    let total = 0;
    const maxPages = Math.ceil(cap / perPage);
    for (let page = 1; page <= maxPages; page += 1) {
        const res = await fetchPage(page, perPage);
        if (page === 1) total = res.total ?? res.jobs.length;
        res.jobs.forEach((j) => { if (!seen.has(j.id)) seen.set(j.id, j); });
        if (res.jobs.length < perPage || seen.size >= Math.min(total, cap)) break;
    }
    return {rows: [...seen.values()].slice(0, cap), total: Math.max(total, seen.size)};
}

/** Pager note when not every row could be read (null when all are shown). */
export function detailsNote(shown: number, total: number): string | null {
    return total > shown ? `Showing the newest ${shown} of ${total}` : null;
}

/** Merge per-status lists, oldest due date first (ties: lower id first). */
export function mergeJobRows(lists: JobDetail[][]): JobDetail[] {
    const due = (j: JobDetail) => {
        const t = Date.parse(j.due_date);
        return Number.isFinite(t) ? t : Number.POSITIVE_INFINITY;
    };
    return lists.flat().sort((a, b) => due(a) - due(b) || a.id - b.id);
}

export function pageCount(rows: number, pageSize = DETAIL_PAGE_SIZE): number {
    return Math.max(1, Math.ceil(rows / pageSize));
}

export function pageRows<T>(rows: T[], page: number, pageSize = DETAIL_PAGE_SIZE): T[] {
    const p = Math.min(Math.max(1, page), pageCount(rows.length, pageSize));
    return rows.slice((p - 1) * pageSize, p * pageSize);
}

/** Design line: "12 done · 0 pending · 1 overdue · 0 failed" (+ waiting when any). */
export function jobCountsLine(job: JobSummary): string {
    if (job.is_disabled) return "Disabled";
    const base = `${job.completed_count} done · ${job.pending_count} pending · ${job.overdue_count} overdue · ${job.failed_count} failed`;
    const waiting = deferredCount(job);
    return waiting > 0 ? `${base} · ${waiting} waiting` : base;
}

/** "9 Nov" for a YYYY-MM-DD key (read as a calendar date, no timezone shift). */
export function shortDayLabel(key: string): string {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(key);
    if (!m) return key;
    const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
    return d.toLocaleDateString("en-GB", {day: "numeric", month: "short", timeZone: "UTC"});
}
