/**
 * ak-mly8: what the cancel-jobs confirm says. It names how many jobs and of
 * which kind, so a stray click on "Cancel selected" can't cancel a whole page
 * of jobs unseen.
 */
export interface JobCancelRequest {
    /** The job type (the Jobs card title). */
    title: string;
    ids: number[];
    /** "one" = a row's own Cancel (cancelJob); "bulk" = Cancel selected (cancelJobsBulk). */
    kind: "one" | "bulk";
}

export function jobCancelCopy(req: Pick<JobCancelRequest, "title" | "ids">): {heading: string; body: string; confirmLabel: string} {
    const n = req.ids.length;
    const jobs = n === 1 ? "job" : "jobs";
    const name = req.title.trim() || "scheduled";
    return {
        heading: n === 1 ? "Cancel this job?" : `Cancel ${n} jobs?`,
        body: n === 1
            ? `This ${name} job won't run.`
            : `These ${n} ${name} ${jobs} won't run.`,
        confirmLabel: n === 1 ? "Cancel job" : `Cancel ${n} ${jobs}`,
    };
}
