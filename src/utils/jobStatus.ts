/**
 * ak-4vsp: job-status vocabulary for the Jobs dialog, incl. BE ak-1492's
 * 'Deferred' (an AI usage / rate limit was hit; NOT a failure — the scheduler
 * retries the job ~60 min later and does not bump its failure count).
 *
 * Kept pure (no React, no SCSS) so the ordering / terminal / counting rules
 * are checked in jobStatus.check.ts.
 */
import type {JobSummary} from "../services/jobService.ts";

export type JobStatusName = "Pending" | "Overdue" | "Completed" | "Failed" | "Deferred";

/** Legend + gradient order (bottom → top of a mixed day cell). */
export const STATUS_ORDER: JobStatusName[] = ["Completed", "Pending", "Deferred", "Overdue", "Failed"];

/** Day-cell "worst wins" priority: Failed > Overdue > Deferred > Pending > Completed. */
export const DOMINANT_PRIORITY: JobStatusName[] = ["Failed", "Overdue", "Deferred", "Pending", "Completed"];

/**
 * Palette-aware status colours (oklch, same convention as the dialog's
 * existing tokens). Deferred is a muted slate — distinct from Pending's amber,
 * Overdue's red-orange and Failed's violet, and never a failure red.
 */
export const STATUS_COLORS: Record<JobStatusName, string> = {
    Completed: "oklch(0.80 0.13 155)",
    Pending: "oklch(0.80 0.13 85)",
    Deferred: "oklch(0.72 0.06 250)",
    Overdue: "oklch(0.74 0.15 25)",
    Failed: "oklch(0.60 0.25 300)",
};

/** Human label; the raw status value stays the API key. */
export const STATUS_LABEL: Record<JobStatusName, string> = {
    Completed: "Completed",
    Pending: "Pending",
    Deferred: "Waiting – AI limit, retrying",
    Overdue: "Overdue",
    Failed: "Failed",
};

export const statusLabel = (status: string): string =>
    (STATUS_LABEL as Record<string, string>)[status] ?? status;

export const DEFERRED_TOAST = "AI usage limit reached – will retry later";

/** Worst status present on a day (counts > 0); 'Completed' when none. */
export function dominantStatus(dayData: Record<string, number>): string {
    for (const s of DOMINANT_PRIORITY) {
        if (dayData[s] && dayData[s] > 0) return s;
    }
    return "Completed";
}

/** A run-now poll stops on any of these (Deferred included — it would spin forever otherwise). */
export const isTerminalRunStatus = (status: string): boolean =>
    status === "Completed" || status === "Failed" || status === "Deferred";

/** Toast tone for a finished run: Deferred is informational, never an error. */
export function runToast(status: string): {type: "success" | "error" | "info"; deferred: boolean} {
    if (status === "Completed") return {type: "success", deferred: false};
    if (status === "Deferred") return {type: "info", deferred: true};
    return {type: "error", deferred: false};
}

/** deferred_count is additive in BE ak-1492; an older BE omits it. */
export const deferredCount = (job: Pick<JobSummary, "deferred_count">): number => job.deferred_count ?? 0;

export const summaryTotal = (job: JobSummary): number =>
    job.pending_count + job.overdue_count + job.completed_count + job.failed_count + deferredCount(job);

/**
 * Success % = completed / (total − deferred), rounded. Deferred is neither a
 * success nor a failure (it is retried later), so it is left out of the
 * denominator. 0 when nothing but deferred (or nothing at all) is recorded.
 */
export function successRate(job: JobSummary): number {
    const decided = summaryTotal(job) - deferredCount(job);
    if (decided <= 0) return 0;
    return Math.round((job.completed_count / decided) * 100);
}

/** Counted against health: failures + overdue only. Deferred is not a problem state. */
export const problemCount = (job: JobSummary): number => job.failed_count + job.overdue_count;

/**
 * ak-5tbv (audit ak-5pas): when a run-now poll should stop instead of
 * retrying. A 404 means the BE no longer knows the run (it restarted), so
 * polling every 3 s would go on forever; other errors get a few retries.
 */
export const RUN_POLL_MAX_FAILURES = 5;

export function runPollShouldGiveUp(err: unknown, consecutiveFailures: number): boolean {
    const status = (err as {response?: {status?: unknown}} | null)?.response?.status;
    if (status === 404) return true;
    return consecutiveFailures >= RUN_POLL_MAX_FAILURES;
}

export const RUN_LOST_MESSAGE = "Lost track of this run (the server may have restarted). Check the job's history below.";

/**
 * The last `days` calendar dates in IST, oldest first, as YYYY-MM-DD. The
 * 90-day grid used UTC dates, so between 00:00 and 05:30 IST "today" was
 * yesterday's cell.
 */
export function lastNDatesIst(days: number, now: Date = new Date()): string[] {
    const fmt = new Intl.DateTimeFormat("en-CA", {timeZone: "Asia/Kolkata"});
    const dates: string[] = [];
    for (let i = days - 1; i >= 0; i--) {
        dates.push(fmt.format(new Date(now.getTime() - i * 86_400_000)));
    }
    return dates;
}

/**
 * ak-86w4: the job-name map of the jobs table ({key: label}). The BE answers
 * a failed query with HTTP 200 and no `jobs`; anything that is not a plain
 * object of string labels becomes an empty map (the picker shows no jobs)
 * instead of crashing Object.entries in render.
 */
export function jobNameMap(raw: unknown): Record<string, string> {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
        if (typeof v === "string" && v.trim()) out[k] = v;
    }
    return out;
}

/**
 * Card heading for a job: the jobs-table label ("Set Mutual Funds Rate (AMFI
 * daily NAV …)") without its parenthetical, instead of the raw key
 * ("SetMFRate"). Falls back to the key when there is no label.
 */
export function jobDisplayName(key: string, names: Record<string, string>): string {
    const label = Object.prototype.hasOwnProperty.call(names, key) ? names[key].trim() : "";
    if (!label) return key;
    const short = label.replace(/\s*\(.*$/, "").trim();
    return short || label;
}
