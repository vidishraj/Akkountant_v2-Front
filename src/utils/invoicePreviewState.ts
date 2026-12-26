// ak-38wg (review m3/m4): what the Create › PDF preview shows.
// The form hands up every draft with its validation errors. The preview keeps
// the last VALID draft (a typo mid-edit no longer blanks it; it is flagged as
// out of date instead). An invoice opened from the list's Preview action shows
// the saved invoice as loaded, even if today's validator rejects it, until
// the user goes back to the form. A new invoice with nothing valid yet keeps
// the "No invoice to preview yet" prompt.
import type {InvoiceData} from "./interfaces";

export interface PreviewState {
    /** What the preview renders (last valid draft, or the saved copy). */
    snapshot: InvoiceData | null;
    /** True when the snapshot is the form's current content. */
    current: boolean;
    /** The current draft's validation errors. */
    issues: string[];
    /** An edited/previewed invoice is still loading. */
    loading: boolean;
    /** List Preview: show the saved invoice as loaded, valid or not. */
    followDraft: boolean;
}

export interface DraftUpdate {
    /** The draft when it passed validation, else null. */
    valid: InvoiceData | null;
    draft: InvoiceData;
    errors: string[];
}

export type PreviewEvent =
    | {type: "reset"; editing: boolean; fromPreview: boolean}
    | {type: "draft"; update: DraftUpdate}
    | {type: "loaded"; update: DraftUpdate | null}
    | {type: "formOpened"};

export const initialPreviewState = (editing: boolean, fromPreview: boolean): PreviewState => ({
    snapshot: null,
    current: false,
    issues: [],
    loading: editing,
    followDraft: editing && fromPreview,
});

function applyDraft(s: PreviewState, u: DraftUpdate): PreviewState {
    if (u.valid) return {...s, snapshot: u.valid, current: true, issues: []};
    if (s.followDraft) return {...s, snapshot: u.draft, current: true, issues: u.errors};
    return {...s, current: false, issues: u.errors};
}

export function previewReducer(s: PreviewState, e: PreviewEvent): PreviewState {
    switch (e.type) {
        case "reset":
            return initialPreviewState(e.editing, e.fromPreview);
        case "draft":
            // While an edited invoice loads, the form's interim drafts (the
            // blank default) aren't that invoice; the load result decides.
            return s.loading ? s : applyDraft(s, e.update);
        case "loaded":
            return e.update ? applyDraft({...s, loading: false}, e.update) : {...s, loading: false};
        case "formOpened":
            return s.followDraft ? {...s, followDraft: false} : s;
    }
}

export type PreviewView =
    | {kind: "loading"}
    | {kind: "empty"}
    | {kind: "issues"; issues: string[]}
    | {kind: "unavailable"}
    /** staleIssues: the form moved on and fails validation (preview is old).
     *  savedIssues: list Preview of a saved invoice today's validator rejects. */
    | {kind: "preview"; invoice: InvoiceData; staleIssues: string[]; savedIssues: string[]};

/** What to render. `isNew`: a blank new invoice (not edit, not duplicate). */
export function previewView(s: PreviewState, isNew: boolean): PreviewView {
    if (s.snapshot) {
        return {
            kind: "preview",
            invoice: s.snapshot,
            staleIssues: s.current ? [] : s.issues,
            savedIssues: s.current && s.followDraft ? s.issues : [],
        };
    }
    if (s.loading) return {kind: "loading"};
    if (isNew) return {kind: "empty"};
    return s.issues.length ? {kind: "issues", issues: s.issues} : {kind: "unavailable"};
}

export const issueCount = (n: number): string => `${n} issue${n === 1 ? "" : "s"}`;
