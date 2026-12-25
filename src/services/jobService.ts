import axios from './AxiosConfig.tsx';
import {requestCacheId} from '../utils/requestCacheId.ts';
import {queueRequest} from './AxiosQueueManager.tsx';
import {withCacheCleared} from "./transactionService.ts";

// Types
export interface JobData {
    id: string;
    email_date: string;
    employer: string;
    role: string;
    email_body: string;
    verdict: 1 | 2 | 3;
}

export interface JobSummary {
    title: string;
    priority: string;
    pending_count: number;
    overdue_count: number;
    completed_count: number;
    failed_count: number;
    /** ak-1492 (additive): jobs deferred by an AI usage/rate limit; absent on an older BE. */
    deferred_count?: number;
    is_disabled: boolean;
}

export interface JobDetail {
    id: number;
    title: string;
    result: string;
    priority: string;
    status: 'Pending' | 'Overdue' | 'Completed' | 'Failed' | 'Deferred';
    due_date: string;
    failures: number;
    user_id: string;
    job_type_disabled: boolean;
}

export interface JobSummaryResponse {
    status: string;
    data: JobSummary[];
}

export interface JobDetailResponse {
    status: string;
    data: {
        jobs: JobDetail[];
        pagination: {
            page: number;
            per_page: number;
            total: number;
            pages: number;
            has_next: boolean;
            has_prev: boolean;
        };
    };
}

export interface CancelJobResponse {
    status: string;
    message: string;
}

export interface JobsResponse {
    items: JobData[];
    pagination: {
        has_next: boolean;
        has_prev: boolean;
        next_page: number | null;
        page: number;
        per_page: number;
        prev_page: number | null;
        total: number;
        total_pages: number;
    };
}

export interface JobUpdate {
    jobId: string;
    field: string;
    value: string;
}


/**
 * Helper to add request ID for tracking or cache invalidation.
 */
function withRequestId(endpoint: string, options: Record<string, any> = {}): Record<string, any> {
    return {
        ...options,
        id: requestCacheId(endpoint, options.params as Record<string, unknown> | undefined),
    };
}

/**
 * Process emails
 */
export async function processEmails(dateTo: string, dateFrom: string,
                                    clearCache = false): Promise<JobsResponse> {
    const options = withRequestId('api/jobs', clearCache ? withCacheCleared() : {
        params: {},
    });
    const response = await queueRequest(() =>
        axios.post(`processJobEmails?dateFrom=${dateFrom}&dateTo=${dateTo}`, options)
    );
    return response.data;
}

/**
 * Fetches jobs with pagination, filters, and sorting
 */
export async function fetchJobs(
    page: number, 
    limit: number,
    clearCache = false,
    filters: Record<string, any> = {},
    sortBy = 'due_date',
    sortOrder = 'desc'
): Promise<JobsResponse> {
    // Build query parameters
    const params = new URLSearchParams({
        page: page.toString(),
        per_page: limit.toString(),
        sort_by: sortBy,
        sort_order: sortOrder,
        ...Object.fromEntries(
            Object.entries(filters).filter(([_, v]) => v !== null && v !== '' && v !== undefined)
        )
    });

    const options = withRequestId('api/jobs', clearCache ? withCacheCleared() : {
        params: Object.fromEntries(params),
    });
    
    const response = await queueRequest(() =>
        axios.get(`getsJobs?${params}`, options)
    );
    return response.data;
}

/**
 * Updates multiple job fields
 */
export async function updateJobs(updates: JobUpdate[]): Promise<void> {
    const options = withRequestId('api/jobs/update', {});

    await queueRequest(() =>
        axios.post('jobUpdate', {updates}, options)
    );
}

/**
 * Fetch jobs summary for all job types
 */
export async function fetchJobsSummary(clearCache = false): Promise<JobSummaryResponse> {
    const options = withRequestId('api/jobs/summary', clearCache ? withCacheCleared() : {});
    
    const response = await queueRequest(() =>
        axios.get('jobs/summary', options)
    );
    return response.data;
}

/**
 * Fetch jobs by title and status with pagination
 */
export async function fetchJobsByTitleStatus(
    title: string,
    status: string,
    page = 1,
    perPage = 10,
    clearCache = false
): Promise<JobDetailResponse> {
    const params = {title, status, page: page.toString(), per_page: perPage.toString()};
    // ak-86w4: the refresh carries the same params as a normal load, so its
    // cache id names the entry a normal load filled (it used to be the
    // param-less 'api/jobs/by-title-status-{}', so a cancel never evicted
    // the status list it had just changed).
    const options = withRequestId('api/jobs/by-title-status', clearCache ? withCacheCleared({params}) : {params});

    const response = await queueRequest(() =>
        axios.get('jobs/by-title-status', options)
    );
    return response.data;
}

/**
 * Cancel a single job
 */
// { title: { "2026-03-13": { Completed: 5, Failed: 1 }, ... } }
export type DailyHistory = Record<string, Record<string, Record<string, number>>>;

export interface DailyHistoryResponse {
    status: string;
    data: DailyHistory;
}

/**
 * Fetch day-by-day status history for all job types
 */
export async function fetchJobsDailyHistory(days = 90, clearCache = false): Promise<DailyHistoryResponse> {
    const params = new URLSearchParams({ days: days.toString() });
    const options = withRequestId('api/jobs/daily-history', clearCache ? withCacheCleared() : {
        params: { days },
    });

    const response = await queueRequest(() =>
        axios.get(`jobs/daily-history?${params}`, options)
    );
    return response.data;
}

export async function cancelJob(jobId: number): Promise<CancelJobResponse> {
    const options = withRequestId(`api/jobs/${jobId}/cancel`, {});
    
    const response = await queueRequest(() =>
        axios.delete(`jobs/${jobId}/cancel`, options)
    );
    return response.data;
}

/**
 * Cancel multiple jobs at once
 */
export async function cancelJobsBulk(jobIds: number[]): Promise<CancelJobResponse> {
    const options = withRequestId('api/jobs/cancel-bulk', {});

    const response = await queueRequest(() =>
        axios.post('jobs/cancel-bulk', { job_ids: jobIds }, options)
    );
    return response.data;
}

// Run-now types and functions

export interface RunJobResponse {
    run_id: string;
    job_id: number;
    status: string;
}

export interface RunStatusResponse {
    run_id: string;
    job_id: number;
    title: string;
    // ak-1492: 'Deferred' = an AI usage/rate limit; retried later, not a failure.
    // ak-5tbv: 'Unknown' is FE-only: polling gave up (run lost after a BE restart).
    status: 'running' | 'Completed' | 'Failed' | 'Deferred' | 'Unknown';
    started_at: string;
    completed_at?: string;
    duration_seconds?: number;
    result?: string;
    error?: string;
}

export async function runJobNow(title: string): Promise<RunJobResponse> {
    const options = withRequestId('api/jobs/run-now', withCacheCleared());
    const response = await queueRequest(() =>
        axios.post('jobs/run-now', {title}, options)
    );
    return response.data;
}

export async function getRunStatus(runId: string): Promise<RunStatusResponse> {
    const response = await queueRequest(() =>
        // ak-86w4: a poll must reach the server; a cached answer kept
        // "Running…" on screen for up to the 5-minute cache TTL.
        axios.get(`jobs/run-status?run_id=${encodeURIComponent(runId)}`, {cache: false})
    );
    return response.data;
}