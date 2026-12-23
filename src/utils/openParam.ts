// ak-nzm7 P2-2: a consumable ?open=<dialog> deep link (push notification /
// bell). /home?open=jobs opens the Jobs dialog; the Header strips the param
// afterwards so a refresh or Back doesn't reopen it (pattern of ?statements=).

export const OPEN_JOBS_HREF = "/home?open=jobs";

export type OpenTarget = "jobs";
const TARGETS: ReadonlySet<string> = new Set<OpenTarget>(["jobs"]);

/**
 * `open`: the dialog to open, or null. `rest`: the search string without the
 * consumed param ("" or "?a=b"). An unknown value is left in place.
 */
export function readOpenParam(search: string): {open: OpenTarget | null; rest: string} {
    const params = new URLSearchParams(search);
    const value = params.get("open");
    if (value === null || !TARGETS.has(value)) return {open: null, rest: search};
    params.delete("open");
    const s = params.toString();
    return {open: value as OpenTarget, rest: s ? `?${s}` : ""};
}
