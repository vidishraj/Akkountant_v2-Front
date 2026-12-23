/**
 * ak-71dv slice 5 follow-up: a suggested prompt (draft_message) used to
 * REPLACE whatever the user had half-typed in the assistant input. Now:
 *  - empty / whitespace-only input → the draft
 *  - otherwise the draft is appended after one space (no double spaces)
 *  - tapping the suggestion that is already there does not duplicate it
 *  - an empty draft leaves the input unchanged
 */
export function appendDraft(current: string, draft: string): string {
    const add = draft.trim();
    if (!add) return current;
    if (!current.trim()) return add;
    if (current.trimEnd().endsWith(add)) return current;
    return `${current.trimEnd()} ${add}`;
}
