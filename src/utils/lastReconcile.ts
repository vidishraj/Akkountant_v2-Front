// ak-pn0f: what the daily trade reconcile actually did.
//
// GET /reconciliation/issues carries an additive `last_reconcile`
// {at, checked, reason} for the newest finished daily ReconcileTrades run.
// On days Kite was unavailable the run checked nothing, so an empty list
// must not read "found no deltas". Null-safe: an older backend sends no
// field (undefined) and a backend that could not read its jobs sends null;
// both are "unknown" and keep the old wording.

export interface LastReconcile {
    /** ISO-8601 UTC of the run's scheduled time; null when it never ran. */
    at: string | null;
    /** True only when the run reached Kite. */
    checked: boolean;
    /** Why it was not checked (closed set); null when checked. */
    reason: string | null;
}

const NAIVE_DATETIME = /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}/;
const HAS_OFFSET = /(?:Z|[+-]\d{2}(?::?\d{2})?)$/i;

/** The backend stamps are UTC: a date-time with no Z / +hh:mm offset is read as UTC, not browser-local. */
export function asUtcStamp(at: string): string {
    if (!NAIVE_DATETIME.test(at) || HAS_OFFSET.test(at)) return at;
    return `${at.replace(" ", "T")}Z`;
}

/** The field as sent, or null when it is missing / malformed (unknown). */
export function parseLastReconcile(raw: unknown): LastReconcile | null {
    if (!raw || typeof raw !== "object") return null;
    const r = raw as Record<string, unknown>;
    if (typeof r.checked !== "boolean") return null;
    return {
        at: typeof r.at === "string" && r.at ? asUtcStamp(r.at) : null,
        checked: r.checked,
        reason: typeof r.reason === "string" && r.reason ? r.reason : null,
    };
}

const IST_STAMP = new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Kolkata",
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
});

/** "Dec 26, 2026, 4:30 PM IST", or null for a missing / unparseable stamp. */
export function reconcileRunTime(at: string | null | undefined): string | null {
    if (!at) return null;
    const ms = Date.parse(asUtcStamp(at));
    if (Number.isNaN(ms)) return null;
    return `${IST_STAMP.format(new Date(ms))} IST`;
}

/** Why the run checked nothing, as a short phrase (unknown codes read generically). */
export function reconcileSkipReason(reason: string | null | undefined): string {
    switch (reason) {
        case "no_kite_user":
        case "token_expired":
            return "Kite not connected";
        case "token_rejected":
            return "Kite rejected the saved login, reconnect";
        case "run_failed":
            return "the run failed";
        default:
            return "Kite was unavailable";
    }
}

export const NO_DELTAS_TEXT = "Nothing to review. Daily reconcile found no deltas.";

/** One line on whether the last daily run checked anything; null when unknown. */
export function reconcileStatusText(last: LastReconcile | null): string | null {
    if (!last) return null;
    const when = reconcileRunTime(last.at);
    if (last.checked) return when ? `Last checked ${when}.` : null;
    if (last.reason === "never_run" || (!when && !last.reason)) return "Not checked: daily reconcile has not run yet.";
    if (last.reason === "run_failed") {
        return when ? `Not checked: the last daily run on ${when} failed.` : "Not checked: the last daily run failed.";
    }
    const why = reconcileSkipReason(last.reason);
    return when
        ? `Not checked: the last daily run on ${when} was skipped (${why}).`
        : `Not checked: the last daily run was skipped (${why}).`;
}

/** The open list's empty state: "no deltas" only when the run really checked (or unknown). */
export function reconcileEmptyText(last: LastReconcile | null): string {
    if (!last || last.checked) {
        const status = reconcileStatusText(last);
        return status ? `${NO_DELTAS_TEXT} ${status}` : NO_DELTAS_TEXT;
    }
    return reconcileStatusText(last) as string;
}

/** True when the last run is known to have checked nothing. */
export function reconcileNotChecked(last: LastReconcile | null): boolean {
    return last !== null && !last.checked;
}
