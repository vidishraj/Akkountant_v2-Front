// ak-1omn (from ak-ndy7 review): what the MSN holdings list should say about
// itself. A failed refetch used to keep the old rows with only a toast, so a
// list that couldn't be refreshed looked current. Since ak-ndy7 a failed
// holdings read is a 500 (not a 200 "no holdings"), so the FE knows.
//  - loading: nothing yet, first load in flight
//  - error:   nothing loaded, and the load failed ("Couldn't load", Retry)
//  - empty:   loaded, genuinely no holdings
//  - stale:   rows from an earlier load are shown, but the latest refresh
//             failed (marker + Retry; the rows stay, never blanked)
//  - refreshing: rows from an earlier load are shown while a refetch (or a
//             Retry) is in flight; a muted note says so, so they don't read as
//             current for that moment
//  - ready:   rows from the latest load
export type MsnListStatus = "loading" | "error" | "empty" | "stale" | "refreshing" | "ready";

export function msnListStatus(rowCount: number, loading: boolean, failed: boolean): MsnListStatus {
    if (rowCount === 0) {
        if (loading) return "loading";
        return failed ? "error" : "empty";
    }
    if (loading) return "refreshing";
    return failed ? "stale" : "ready";
}

export const STALE_LIST_TITLE = "Couldn't refresh holdings";
export const STALE_LIST_DETAIL = "Showing the last loaded list; values may be out of date.";
export const REFRESHING_LIST_NOTE = "Refreshing holdings...";
