import React, {useCallback, useEffect, useRef, useState} from 'react';
import {
    fetchJobsSummary,
    fetchJobsByTitleStatus,
    fetchJobsDailyHistory,
    cancelJob,
    cancelJobsBulk,
    runJobNow,
    getRunStatus,
    JobSummary,
    JobDetail,
    DailyHistory,
    RunStatusResponse,
} from '../../services/jobService.ts';
import {fetchJobsTable} from '../../services/investmentService.ts';
import {useMessage} from '../../contexts/MessageContext.tsx';
import AccountDialogShell from '../AccountDialog/AccountDialogShell.tsx';
import {
    DEFERRED_TOAST,
    STATUS_COLORS,
    STATUS_ORDER,
    dominantStatus,
    isTerminalRunStatus,
    jobDisplayName,
    jobNameMap,
    lastNDatesIst,
    problemCount,
    RUN_LOST_MESSAGE,
    runPollShouldGiveUp,
    runToast,
    statusLabel,
    summaryTotal,
} from '../../utils/jobStatus.ts';
import {
    DETAIL_VIEWS,
    DetailViewKey,
    detailsNote,
    detailView,
    fetchStatusRows,
    isCancellable,
    jobCountsLine,
    mergeJobRows,
    pageCount,
    pageRows,
    shortDayLabel,
    viewForStatus,
} from '../../utils/jobDetails.ts';
import cardStyles from './JobsDialog.module.scss';
import JobCancelConfirm from './JobCancelConfirm.tsx';
import type {JobCancelRequest} from './jobCancel.ts';

/**
 * Jobs Management (account menu). ak-71dv slice 7: layout per
 * AccountMenu.dc.html › Jobs (2026-11-24 export), on the shared
 * AccountDialogShell (880px; full screen on phones):
 *   - header: job select + Run Now, Refresh, Close;
 *   - run rows (icon · title · status) while a run-now is live;
 *   - status legend;
 *   - one card per job: name, health badge, "n done · n pending · n overdue
 *     · n failed", Details/Hide, a 14-day strip, "<from> … Today";
 *   - Details: ONE table per job with "Select pending or overdue jobs to
 *     cancel" / "Cancel selected", columns Priority, Due Date, Failures,
 *     Result, Status, Actions, and a pager.
 * Kept from the live dialog (later features / data the design doesn't
 * model): the Deferred ("waiting – AI limit") status, a view picker in
 * Details (the BE lists one status at a time, so Failed / Waiting /
 * Completed stay reachable), and run-poll give-up (ak-5tbv).
 */

interface JobsDialogProps {
    open: boolean,
    onClose: () => void
}

interface ExpandedJobType {
    view: DetailViewKey;
    page: number;
    rows: JobDetail[];
    /** Server total across the view's statuses (may exceed rows.length). */
    total: number;
    selected: Set<number>;
    loading: boolean;
    error?: boolean;
}

// Design: a 14-day strip per job.
const HISTORY_DAYS = 14;

const PRIORITY_CLASS: Record<string, string> = {
    High: cardStyles.priorityHigh,
    Medium: cardStyles.priorityMedium,
};

const RUN_META = (status: string): {icon: string; className: string; label: string} => {
    if (status === 'running') return {icon: 'ph-circle-notch', className: cardStyles.runRunning, label: 'Running…'};
    if (status === 'Completed') return {icon: 'ph-check-circle', className: cardStyles.runDone, label: 'Completed'};
    if (status === 'Failed') return {icon: 'ph-x-circle', className: cardStyles.runFailed, label: 'Failed'};
    return {icon: 'ph-clock-countdown', className: cardStyles.runWaiting, label: statusLabel(status)};
};

const JobsDialog: React.FC<JobsDialogProps> = ({open, onClose}) => {
    const [jobsSummary, setJobsSummary] = useState<JobSummary[]>([]);
    const [dailyHistory, setDailyHistory] = useState<DailyHistory>({});
    const [expanded, setExpanded] = useState<Record<string, ExpandedJobType>>({});
    const [loading, setLoading] = useState(false);
    // A failed summary load used to leave the body blank (the toast was easy
    // to miss on a phone); this drives the inline error + Retry.
    const [loadError, setLoadError] = useState(false);
    const [loaded, setLoaded] = useState(false);
    const [availableJobs, setAvailableJobs] = useState<Record<string, string>>({});
    const [selectedJob, setSelectedJob] = useState<string>("");
    const {setPayload} = useMessage();

    // Active runs (run-now with polling)
    const [activeRuns, setActiveRuns] = useState<Record<string, RunStatusResponse>>({});
    const pollRefs = useRef<Record<string, ReturnType<typeof setInterval>>>({});

    const loadJobsSummary = async (clearCache = false) => {
        try {
            setLoading(true);
            const [summaryRes, historyRes] = await Promise.all([
                fetchJobsSummary(clearCache),
                fetchJobsDailyHistory(HISTORY_DAYS, clearCache),
            ]);
            if (summaryRes.status === 'success') setJobsSummary(summaryRes.data);
            if (historyRes.status === 'success') setDailyHistory(historyRes.data);
            setLoadError(summaryRes.status !== 'success');
        } catch (error) {
            setLoadError(true);
            console.error("Error fetching jobs summary:", error);
        } finally {
            setLoading(false);
            setLoaded(true);
        }
    };

    const startRunPolling = useCallback((runId: string, title: string) => {
        setActiveRuns(prev => ({
            ...prev,
            [runId]: {run_id: runId, job_id: 0, title, status: 'running', started_at: new Date().toISOString()},
        }));
        const dismissLater = (ms: number) => setTimeout(() => {
            setActiveRuns(prev => {
                const next = {...prev};
                delete next[runId];
                return next;
            });
        }, ms);
        let consecutiveFailures = 0;
        pollRefs.current[runId] = setInterval(async () => {
            try {
                const status = await getRunStatus(runId);
                consecutiveFailures = 0;
                setActiveRuns(prev => ({...prev, [runId]: status}));
                // ak-4vsp: 'Deferred' (AI usage limit) also ends the run and
                // is an info toast, not an error.
                if (isTerminalRunStatus(status.status)) {
                    clearInterval(pollRefs.current[runId]);
                    delete pollRefs.current[runId];
                    loadJobsSummary(true);
                    const toast = runToast(status.status);
                    setPayload({
                        type: toast.type,
                        message: toast.deferred
                            ? `${title}: ${DEFERRED_TOAST}`
                            : `${title}: ${status.result || status.error || status.status} (${status.duration_seconds}s)`,
                    });
                    dismissLater(15000);
                }
            } catch (err) {
                // ak-5tbv: a 404 (the BE restarted and forgot the run) or
                // repeated failures used to poll every 3 s forever.
                consecutiveFailures += 1;
                if (!runPollShouldGiveUp(err, consecutiveFailures)) return;
                clearInterval(pollRefs.current[runId]);
                delete pollRefs.current[runId];
                setActiveRuns(prev => prev[runId] ? {
                    ...prev,
                    [runId]: {...prev[runId], status: 'Unknown', error: RUN_LOST_MESSAGE},
                } : prev);
                loadJobsSummary(true);
                dismissLater(30000);
            }
        }, 3000);
    }, [setPayload]); // eslint-disable-line react-hooks/exhaustive-deps

    // Cleanup polling on unmount
    useEffect(() => {
        return () => {
            Object.values(pollRefs.current).forEach(clearInterval);
        };
    }, []);

    const dateRange = lastNDatesIst(HISTORY_DAYS);

    const loadAvailableJobs = async () => {
        try {
            const jobsData = await fetchJobsTable(1, false, {}, 'due_date', 'desc');
            // ak-86w4: the BE answers a failed query with 200 and no `jobs`;
            // undefined here crashed Object.entries in render.
            setAvailableJobs(jobNameMap(jobsData?.jobs));
        } catch (error) {
            console.error("Error fetching available jobs:", error);
        }
    };

    useEffect(() => {
        if (open) {
            loadJobsSummary();
            loadAvailableJobs();
        }
    }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

    /** Load a job's Details view: each status fetched, then merged. */
    const loadDetails = async (title: string, view: DetailViewKey, page = 1, fresh = false) => {
        setExpanded(prev => ({
            ...prev,
            [title]: {view, page, rows: [], total: 0, selected: new Set(), loading: true},
        }));
        try {
            // Every page per status (the BE pages newest-first; page 1 alone hid the oldest).
            const results = await Promise.all(
                detailView(view).statuses.map((s) => fetchStatusRows(async (p, perPage) => {
                    const r = await fetchJobsByTitleStatus(title, s, p, perPage, fresh);
                    if (r.status !== 'success') throw new Error('non-success');
                    return {jobs: r.data.jobs, total: r.data.pagination?.total};
                })),
            );
            const rows = mergeJobRows(results.map((r) => r.rows));
            const total = results.reduce((n, r) => n + r.total, 0);
            setExpanded(prev => prev[title]?.view === view ? {
                ...prev,
                [title]: {view, page: Math.min(page, pageCount(rows.length)), rows, total, selected: new Set(), loading: false},
            } : prev);
        } catch (error) {
            console.error("Error fetching job details:", error);
            // ak-5tbv: an error row with Try again, not "Loading…" forever.
            setExpanded(prev => prev[title]?.view === view ? {
                ...prev,
                [title]: {...prev[title], loading: false, error: true},
            } : prev);
        }
    };

    const toggleDetails = (title: string) => {
        if (expanded[title]) {
            setExpanded(prev => {
                const next = {...prev};
                delete next[title];
                return next;
            });
        } else {
            void loadDetails(title, 'open');
        }
    };

    const setPage = (title: string, page: number) =>
        setExpanded(prev => prev[title] ? {...prev, [title]: {...prev[title], page}} : prev);

    const toggleRow = (title: string, id: number) =>
        setExpanded(prev => {
            const cur = prev[title];
            if (!cur) return prev;
            const selected = new Set(cur.selected);
            if (selected.has(id)) selected.delete(id); else selected.add(id);
            return {...prev, [title]: {...cur, selected}};
        });

    const toggleAllOnPage = (title: string) =>
        setExpanded(prev => {
            const cur = prev[title];
            if (!cur) return prev;
            const ids = pageRows(cur.rows, cur.page).filter((r) => isCancellable(r.status)).map((r) => r.id);
            const all = ids.length > 0 && ids.every((id) => cur.selected.has(id));
            const selected = new Set(cur.selected);
            ids.forEach((id) => (all ? selected.delete(id) : selected.add(id)));
            return {...prev, [title]: {...cur, selected}};
        });

    const afterCancel = async (title: string) => {
        await loadJobsSummary(true);
        const cur = expanded[title];
        // ak-86w4: bypass the cache, or the cancelled rows stay Pending.
        if (cur) await loadDetails(title, cur.view, cur.page, true);
    };

    // ak-mly8: Cancel and Cancel selected only open the confirm; the BE call
    // runs from runCancel once the user confirms (one at a time).
    const [cancelRequest, setCancelRequest] = useState<JobCancelRequest | null>(null);
    const [cancelBusy, setCancelBusy] = useState(false);
    const cancelBusyRef = useRef(false);

    const handleCancelJob = (jobId: number, title: string) => {
        setCancelRequest({title, ids: [jobId], kind: "one"});
    };

    const handleCancelSelected = (title: string) => {
        const ids = Array.from(expanded[title]?.selected ?? []);
        if (ids.length === 0) {
            setPayload({type: "warning", message: "Select jobs to cancel"});
            return;
        }
        setCancelRequest({title, ids, kind: "bulk"});
    };

    const runCancel = async () => {
        const req = cancelRequest;
        if (!req || cancelBusyRef.current) return;
        cancelBusyRef.current = true;
        setCancelBusy(true);
        try {
            if (req.kind === "one") {
                const response = await cancelJob(req.ids[0]);
                if (response.status === 'success') {
                    setPayload({type: "success", message: response.message});
                    await afterCancel(req.title);
                }
            } else {
                const response = await cancelJobsBulk(req.ids);
                if (response.status === 'success') {
                    setPayload({type: "success", message: `${response.message} (${req.ids.length} job${req.ids.length > 1 ? 's' : ''})`});
                    await afterCancel(req.title);
                }
            }
        } catch (error) {
            setPayload({type: "error", message: req.kind === "one" ? "Failed to cancel job" : "Failed to cancel selected jobs"});
            console.error("Error canceling jobs:", error);
        } finally {
            cancelBusyRef.current = false;
            setCancelBusy(false);
            setCancelRequest(null);
        }
    };
    const closeCancelConfirm = useCallback(() => setCancelRequest(null), []);

    // fkqi F44: one start at a time (a double tap used to send two; the
    // BE's already-running guard is per worker).
    const [startingRun, setStartingRun] = useState(false);
    const startingRunRef = useRef(false);
    const handleRunNow = async () => {
        if (startingRunRef.current) return;
        if (!selectedJob) {
            setPayload({type: "warning", message: "Select a job to start"});
            return;
        }
        startingRunRef.current = true;
        setStartingRun(true);
        try {
            const response = await runJobNow(selectedJob);
            setPayload({type: "success", message: `${selectedJob} started — running now`});
            startRunPolling(response.run_id, selectedJob);
            setSelectedJob("");
        } catch (error) {
            const anyErr = error as {response?: {data?: {message?: string}}};
            setPayload({type: "error", message: anyErr?.response?.data?.message || "Failed to start job"});
            console.error("Error starting job:", error);
        } finally {
            startingRunRef.current = false;
            setStartingRun(false);
        }
    };

    const getHealthStatus = (job: JobSummary): {label: string; className: string} => {
        if (job.is_disabled) return {label: 'Down', className: cardStyles.down};
        const total = summaryTotal(job);
        if (total === 0) return {label: 'Idle', className: cardStyles.idle};
        const problematic = problemCount(job);
        if (problematic === 0) return {label: 'Healthy', className: cardStyles.healthy};
        if (problematic / total > 0.5) return {label: 'Critical', className: cardStyles.critical};
        return {label: 'Degraded', className: cardStyles.degraded};
    };

    const formatDue = (raw: string): string => {
        const d = new Date(raw);
        if (!Number.isFinite(d.getTime())) return raw || '—';
        return d.toLocaleDateString('en-IN', {year: 'numeric', month: 'short', day: 'numeric'});
    };

    const renderStrip = (job: JobSummary) => {
        const jobHistory = dailyHistory[job.title] || {};
        return (
            <>
                <div className={cardStyles.strip}>
                    {dateRange.map((date) => {
                        const dayData = jobHistory[date];
                        const label = shortDayLabel(date);
                        if (!dayData || Object.values(dayData).every((n) => !n)) {
                            return <span key={date} className={cardStyles.stripDay} data-tap-tip="" title={`${label}: no runs`}/>;
                        }
                        const total = Object.values(dayData).reduce((a, b) => a + b, 0);
                        const statuses = Object.keys(dayData).filter((s) => dayData[s] > 0);
                        const dominant = dominantStatus(dayData);
                        const title = `${label}: ${statuses.map((s) => `${statusLabel(s)} ${dayData[s]}`).join(', ')}`;
                        return (
                            <button
                                type="button"
                                key={date}
                                className={cardStyles.stripDay}
                                style={{
                                    background: statuses.length > 1
                                        ? buildGradient(dayData, total)
                                        : (STATUS_COLORS as Record<string, string>)[dominant] ?? 'var(--color-neutral-700)',
                                }}
                                title={title}
                                aria-label={`${title}. Show these jobs`}
                                onClick={() => void loadDetails(job.title, viewForStatus(dominant))}
                            />
                        );
                    })}
                </div>
                <div className={cardStyles.stripLabels}>
                    <span>{shortDayLabel(dateRange[0])}</span>
                    <span>Today</span>
                </div>
            </>
        );
    };

    const renderDetails = (job: JobSummary, d: ExpandedJobType) => {
        const rows = pageRows(d.rows, d.page);
        const pages = pageCount(d.rows.length);
        const cancellableOnPage = rows.filter((r) => isCancellable(r.status));
        const allSel = cancellableOnPage.length > 0 && cancellableOnPage.every((r) => d.selected.has(r.id));
        const someSel = !allSel && cancellableOnPage.some((r) => d.selected.has(r.id));
        const canCancelView = detailView(d.view).statuses.some(isCancellable);
        return (
            <div className={cardStyles.details}>
                <div className={cardStyles.detailsBar}>
                    <select
                        className={`input ${cardStyles.viewSelect}`}
                        value={d.view}
                        onChange={(e) => void loadDetails(job.title, e.target.value as DetailViewKey)}
                        aria-label={`Which ${job.title} jobs to show`}
                    >
                        {DETAIL_VIEWS.map((v) => <option key={v.key} value={v.key}>{v.label}</option>)}
                    </select>
                    {canCancelView && (
                        <span className={cardStyles.selCount}>
                            {d.selected.size > 0 ? `${d.selected.size} selected` : 'Select pending or overdue jobs to cancel'}
                        </span>
                    )}
                    <span className={cardStyles.spacer}/>
                    {canCancelView && (
                        <button
                            type="button"
                            className={`btn btn-secondary ${cardStyles.cancelSelected}`}
                            onClick={() => handleCancelSelected(job.title)}
                            disabled={d.selected.size === 0}
                        >
                            Cancel selected
                        </button>
                    )}
                </div>
                <div className={cardStyles.tableWrapper}>
                    <table className={`table ${cardStyles.table}`}>
                        <thead>
                            <tr>
                                <th className={cardStyles.checkCol}>
                                    {canCancelView && (
                                        <input
                                            type="checkbox"
                                            checked={allSel}
                                            ref={(el) => { if (el) el.indeterminate = someSel; }}
                                            onChange={() => toggleAllOnPage(job.title)}
                                            disabled={cancellableOnPage.length === 0}
                                            aria-label="Select all on page"
                                        />
                                    )}
                                </th>
                                <th>Priority</th>
                                <th>Due Date</th>
                                <th>Failures</th>
                                <th>Result</th>
                                <th>Status</th>
                                <th className={cardStyles.stickyActionCol} aria-label="Actions"><span className={cardStyles.actionsLabel} aria-hidden>Actions</span></th>
                            </tr>
                        </thead>
                        <tbody>
                            {d.loading ? (
                                <tr><td colSpan={7} className={cardStyles.tableNote}>Loading…</td></tr>
                            ) : d.error ? (
                                <tr>
                                    <td colSpan={7} className={cardStyles.tableNote}>
                                        Couldn't load these jobs.{' '}
                                        <button
                                            type="button"
                                            className={cardStyles.retryLink}
                                            onClick={() => void loadDetails(job.title, d.view, d.page)}
                                        >
                                            Try again
                                        </button>
                                    </td>
                                </tr>
                            ) : rows.length === 0 ? (
                                <tr><td colSpan={7} className={cardStyles.tableNote}>No {detailView(d.view).label.toLowerCase()} jobs.</td></tr>
                            ) : rows.map((r) => {
                                const cancellable = isCancellable(r.status);
                                return (
                                    <tr key={r.id}>
                                        <td className={cardStyles.checkCol}>
                                            {cancellable && (
                                                <input
                                                    type="checkbox"
                                                    checked={d.selected.has(r.id)}
                                                    onChange={() => toggleRow(job.title, r.id)}
                                                    aria-label={`Select job ${r.id}`}
                                                />
                                            )}
                                        </td>
                                        <td className={PRIORITY_CLASS[r.priority] ?? cardStyles.priorityLow}>{r.priority}</td>
                                        <td className={cardStyles.noWrap}>{formatDue(r.due_date)}</td>
                                        <td>{r.failures}</td>
                                        <td className={cardStyles.resultCell} title={r.result || 'No result yet'}>
                                            {r.result || 'Pending…'}
                                        </td>
                                        <td className={cardStyles.noWrap}>
                                            {statusLabel(r.status)}
                                            {r.job_type_disabled && <span className={cardStyles.disabledTag}> · disabled</span>}
                                        </td>
                                        <td className={cardStyles.stickyActionCol}>
                                            {cancellable && (
                                                <button
                                                    type="button"
                                                    className={`btn btn-icon ${cardStyles.rowIconBtn}`}
                                                    onClick={() => handleCancelJob(r.id, job.title)}
                                                    aria-label={`Cancel job ${r.id}`}
                                                    title="Cancel job"
                                                >
                                                    <i className="ph ph-x-circle" aria-hidden/>
                                                </button>
                                            )}
                                        </td>
                                    </tr>
                                );
                            })}
                        </tbody>
                    </table>
                </div>
                <div className={cardStyles.pager}>
                    {detailsNote(d.rows.length, d.total) && (
                        <span className={cardStyles.pagerNote}>{detailsNote(d.rows.length, d.total)}</span>
                    )}
                    <button
                        type="button"
                        className={`btn btn-icon ${cardStyles.rowIconBtn}`}
                        onClick={() => setPage(job.title, d.page - 1)}
                        disabled={d.page <= 1 || d.loading}
                        aria-label="Previous page"
                    >
                        <i className="ph ph-caret-left" aria-hidden/>
                    </button>
                    <span>Page {Math.min(d.page, pages)} / {pages}</span>
                    <button
                        type="button"
                        className={`btn btn-icon ${cardStyles.rowIconBtn}`}
                        onClick={() => setPage(job.title, d.page + 1)}
                        disabled={d.page >= pages || d.loading}
                        aria-label="Next page"
                    >
                        <i className="ph ph-caret-right" aria-hidden/>
                    </button>
                </div>
            </div>
        );
    };

    const headerActions = (
        <div className={cardStyles.headActions}>
            <select
                className={`input ${cardStyles.jobSelect}`}
                value={selectedJob}
                onChange={(e) => setSelectedJob(e.target.value)}
                aria-label="Select job"
            >
                <option value="">Select a job to run…</option>
                {Object.entries(availableJobs).map(([key, value]) => (
                    <option key={key} value={key}>{value}</option>
                ))}
            </select>
            <button
                type="button"
                className={`btn btn-primary ${cardStyles.runBtn}`}
                onClick={() => void handleRunNow()}
                disabled={!selectedJob || loading || startingRun}
                aria-busy={startingRun || undefined}
            >
                <i className="ph ph-play" aria-hidden/>
                {startingRun ? "Starting…" : "Run Now"}
            </button>
        </div>
    );

    return (
        <AccountDialogShell
            open={open}
            onClose={onClose}
            title="Jobs Management"
            icon="ph-briefcase"
            width="880px"
            headerActions={headerActions}
            onRefresh={() => void loadJobsSummary(true)}
            refreshing={loading}
            fullScreenOnPhone
            locked={cancelRequest !== null}
        >
            {Object.values(activeRuns).map((run) => {
                const meta = RUN_META(run.status);
                return (
                    <div key={run.run_id} className={cardStyles.runRow}>
                        <i className={`ph ${meta.icon} ${meta.className}`} aria-hidden/>
                        <span className={cardStyles.runTitle}>
                            {run.title}
                            {run.error && <span className={cardStyles.runError}>{run.error}</span>}
                        </span>
                        <span className={meta.className}>
                            {meta.label}{run.duration_seconds != null && run.status !== 'running' ? ` (${run.duration_seconds}s)` : ''}
                        </span>
                    </div>
                );
            })}

            <div className={cardStyles.legend}>
                {STATUS_ORDER.map((status) => (
                    <span key={status} className={cardStyles.legendItem}>
                        <span className={cardStyles.legendDot} style={{backgroundColor: STATUS_COLORS[status]}}/>
                        {statusLabel(status)}
                    </span>
                ))}
            </div>

            {loading && jobsSummary.length === 0 && (
                <div className={cardStyles.emptyNote}>Loading jobs…</div>
            )}

            {!loading && loadError && jobsSummary.length === 0 && (
                <div className={cardStyles.emptyNote} role="alert">
                    <span>Couldn't load the jobs.</span>{" "}
                    <button type="button" className="btn btn-secondary" onClick={() => void loadJobsSummary(true)}>
                        Retry
                    </button>
                </div>
            )}

            {/* A failed refresh keeps the earlier list on screen; say so. */}
            {!loading && loadError && jobsSummary.length > 0 && (
                <div className={cardStyles.staleNote} role="status">
                    <i className="ph ph-warning-circle" aria-hidden/>
                    <span>Couldn't refresh, showing earlier data.</span>{" "}
                    <button type="button" className={cardStyles.retryLink} onClick={() => void loadJobsSummary(true)}>
                        Retry
                    </button>
                </div>
            )}

            {loaded && !loading && !loadError && jobsSummary.length === 0 && (
                <div className={cardStyles.emptyNote}>No jobs yet.</div>
            )}

            {jobsSummary.map((job) => {
                const health = getHealthStatus(job);
                const d = expanded[job.title];
                return (
                    <section key={job.title} className={cardStyles.jobCard} aria-label={job.title}>
                        <div className={cardStyles.cardHead}>
                            <span className={cardStyles.jobName} title={availableJobs[job.title] ?? job.title}>{jobDisplayName(job.title, availableJobs)}</span>
                            <span className={`${cardStyles.healthBadge} ${health.className}`}>{health.label}</span>
                            <span className={cardStyles.counts}>{jobCountsLine(job)}</span>
                            <button
                                type="button"
                                className={`btn btn-ghost ${cardStyles.detailsBtn}`}
                                onClick={() => toggleDetails(job.title)}
                                aria-expanded={!!d}
                            >
                                {d ? 'Hide' : 'Details'}
                                <i className={`ph ${d ? 'ph-caret-up' : 'ph-caret-down'}`} aria-hidden/>
                            </button>
                        </div>
                        {renderStrip(job)}
                        {d && renderDetails(job, d)}
                    </section>
                );
            })}
            <JobCancelConfirm
                request={cancelRequest}
                busy={cancelBusy}
                onConfirm={() => void runCancel()}
                onCancel={closeCancelConfirm}
            />
        </AccountDialogShell>
    );
};

/**
 * A CSS gradient showing proportional status colors for a mixed-status day.
 */
function buildGradient(dayData: Record<string, number>, total: number): string {
    const stops: string[] = [];
    let pct = 0;
    for (const status of STATUS_ORDER) {
        const count = dayData[status];
        if (!count) continue;
        const color = STATUS_COLORS[status];
        const nextPct = pct + (count / total) * 100;
        stops.push(`${color} ${pct}%`);
        stops.push(`${color} ${nextPct}%`);
        pct = nextPct;
    }
    return `linear-gradient(to top, ${stops.join(', ')})`;
}

export default JobsDialog;
