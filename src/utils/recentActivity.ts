// ak-alg5 H5: Home's "Recent activity" merges the latest transactions and the
// latest invoices. It used to say "No recent activity found." while either
// was still loading or after a failed load. This picks what the list shows.

export type SourceState = "loading" | "ok" | "failed";

export type ActivityView =
    | {kind: "loading"}
    | {kind: "failed"}
    | {kind: "empty"}
    /** `partial`: some rows are shown but a source failed (say so, offer Retry). */
    | {kind: "list"; partial: boolean};

export function recentActivityView(tx: SourceState, invoices: SourceState, rows: number): ActivityView {
    const anyFailed = tx === "failed" || invoices === "failed";
    if (rows > 0) return {kind: "list", partial: anyFailed};
    if (tx === "loading" || invoices === "loading") return {kind: "loading"};
    if (anyFailed) return {kind: "failed"};
    return {kind: "empty"};
}
