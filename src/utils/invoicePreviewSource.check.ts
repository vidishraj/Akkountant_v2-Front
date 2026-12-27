// Checks for ak-38wg (P1): the PDF preview shows the form's unsaved edits and
// never swaps in a refetched saved copy. Static wiring checks; run from the repo root:
//   npx esbuild src/utils/invoicePreviewSource.check.ts --bundle --platform=node --format=esm \
//     --outfile=node_modules/.cache/invoicePreviewSource.check.mjs && node node_modules/.cache/invoicePreviewSource.check.mjs
import {readFileSync} from "node:fs";
import type {InvoiceData} from "./interfaces";
import {initialPreviewState, issueCount, previewReducer, previewView, type DraftUpdate, type PreviewEvent, type PreviewState} from "./invoicePreviewState.ts";

let failures = 0;
const check = (label: string, actual: unknown, expected: unknown): void => {
    if (JSON.stringify(actual) === JSON.stringify(expected)) {
        console.log(`ok   ${label}`);
        return;
    }
    failures += 1;
    console.log(`FAIL ${label}: got ${JSON.stringify(actual)}, want ${JSON.stringify(expected)}`);
};

const creator = readFileSync("src/components/InvoiceCreator/InvoiceCreator.tsx", "utf8");
const form = readFileSync("src/components/InvoiceCreator/InvoiceFormTab.tsx", "utf8");
check("InvoiceCreator no longer refetches the saved invoice", /fetchInvoiceById/.test(creator), false);
check("preview state comes only from the form's hand-ups", /const handleInvoiceDataChange = \(_data: InvoiceData \| null, update\?: DraftUpdate\) => \{\s*if \(update\) dispatchPreview\(\{type: 'draft', update\}\);/.test(creator) && !/setInvoiceData/.test(creator), true);
check("the form stays mounted (hidden) on the preview tab", /<div hidden=\{activeSubTab !== 'creation'\}>\s*<InvoiceFormTab/.test(creator), true);
check("the form loads an edited invoice itself and hands it up", /loadInvoiceForEdit\(editingInvoiceId\)/.test(form) && /const invoice = await fetchInvoiceById\(invoiceId\);[\s\S]{0,180}updateFormData\(invoice\)/.test(form), true);
check("a failed edit load is shown, not console-only", /catch \{(?:\s*if \(currentEditIdRef\.current !== invoiceId\) return;)?\s*onEditLoad\?\.\(invoiceId, null\);\s*setPayload\(\{type: 'error', message: 'Failed to load invoice for editing'\}\)/.test(form), true);

// ── Review m3/m4: the preview state machine (synthetic invoices) ──
const inv = (projectName: string): InvoiceData => ({invoiceNumber: "INV-T-1", projectName} as unknown as InvoiceData);
const ok = (d: InvoiceData): DraftUpdate => ({valid: d, draft: d, errors: []});
const bad = (d: InvoiceData, errors: string[]): DraftUpdate => ({valid: null, draft: d, errors});
const run = (s: PreviewState, ...es: PreviewEvent[]): PreviewState => es.reduce(previewReducer, s);
const kind = (s: PreviewState, isNew: boolean) => {
    const v = previewView(s, isNew);
    return v.kind === "preview" ? {kind: v.kind, project: v.invoice.projectName, stale: v.staleIssues, ...(v.savedIssues.length ? {saved: v.savedIssues} : {})} : v;
};

// (c) new invoice
const fresh = initialPreviewState(false, false);
check("(c) new invoice, nothing valid yet → 'No invoice to preview yet'", kind(run(fresh, {type: "draft", update: bad(inv(""), ["Project name is required"])}), true), {kind: "empty"});
check("new invoice becomes valid → preview", kind(run(fresh, {type: "draft", update: ok(inv("Alpha"))}), true), {kind: "preview", project: "Alpha", stale: []});

// (a) keep the last valid preview, flagged out of date
const typo = run(fresh, {type: "draft", update: ok(inv("Alpha"))}, {type: "draft", update: bad(inv(""), ["Project name is required"])});
check("(a) a draft that fails keeps the last valid preview + out-of-date issues", kind(typo, true), {kind: "preview", project: "Alpha", stale: ["Project name is required"]});
check("(a) fixing it shows the new draft, banner gone", kind(run(typo, {type: "draft", update: ok(inv("Alpha 2"))}), true), {kind: "preview", project: "Alpha 2", stale: []});
check("banner count wording", [issueCount(1), issueCount(3)], ["1 issue", "3 issues"]);

// (b) edited invoice, no valid snapshot yet
const editing = initialPreviewState(true, false);
check("(b) edited invoice loading → loading (interim blank drafts ignored)", kind(run(editing, {type: "draft", update: bad(inv(""), ["Select a customer"])}), false), {kind: "loading"});
check("(b) edit load valid → preview", kind(run(editing, {type: "loaded", update: ok(inv("Saved"))}), false), {kind: "preview", project: "Saved", stale: []});
check("(b) edit load fails today's validator → issues list (from Edit)", kind(run(editing, {type: "loaded", update: bad(inv("Saved"), ["Select a customer", "Item 1: description is required"])}), false), {kind: "issues", issues: ["Select a customer", "Item 1: description is required"]});
check("(b) edit load failed → couldn't load", kind(run(editing, {type: "loaded", update: null}), false), {kind: "unavailable"});
check("duplicate with issues → issues list, not 'No invoice yet'", kind(run(fresh, {type: "draft", update: bad(inv("Copy"), ["Select a customer"])}), false), {kind: "issues", issues: ["Select a customer"]});

// List Preview: the saved invoice shows even if today's validator rejects it
const listPreview = initialPreviewState(true, true);
const shown = run(listPreview, {type: "loaded", update: bad(inv("Old saved"), ["Select a customer"])});
check("list Preview: saved invoice shown even when invalid today, no out-of-date banner (n5: quiet saved-issues note)", kind(shown, false), {kind: "preview", project: "Old saved", stale: [], saved: ["Select a customer"]});
check("list Preview of a valid saved invoice: no note", kind(run(listPreview, {type: "loaded", update: ok(inv("Good"))}), false), {kind: "preview", project: "Good", stale: []});
// Review n4: interim drafts while the invoice loads are ignored, VALID or not
// and in list-Preview follow mode too (else a blank PDF flashes first).
check("n4: list Preview loading ignores an interim invalid draft", kind(run(listPreview, {type: "draft", update: bad(inv(""), ["Select a customer"])}), false), {kind: "loading"});
check("n4: list Preview loading ignores an interim VALID draft", kind(run(listPreview, {type: "draft", update: ok(inv("Interim"))}), false), {kind: "loading"});
check("n4: Edit loading ignores an interim VALID draft", kind(run(editing, {type: "draft", update: ok(inv("Interim"))}), false), {kind: "loading"});
check("n4: the load result wins over interim drafts", kind(run(listPreview, {type: "draft", update: ok(inv("Interim"))}, {type: "loaded", update: ok(inv("Saved"))}), false), {kind: "preview", project: "Saved", stale: []});
check("list Preview: a late re-validation (seller profile) still follows the saved copy", kind(run(shown, {type: "draft", update: bad(inv("Old saved (stamped)"), ["Select a customer"])}), false), {kind: "preview", project: "Old saved (stamped)", stale: [], saved: ["Select a customer"]});
const thenEdited = run(shown, {type: "formOpened"}, {type: "draft", update: bad(inv("Typed"), ["Select a customer", "Project name is required"])});
check("after Back to editing the saved-issues note gives way to normal rules", kind(run(shown, {type: "formOpened"}), false), {kind: "preview", project: "Old saved", stale: []});
check("list Preview → Back to editing → edits: normal rules (kept + flagged)", kind(thenEdited, false), {kind: "preview", project: "Old saved", stale: ["Select a customer", "Project name is required"]});
check("reset (another invoice) starts over", kind(run(typo, {type: "reset", editing: true, fromPreview: false}), false), {kind: "loading"});

// Wiring
check("InvoiceCreator resets the preview while rendering on a new source", /if \(source\.editingInvoiceId !== editingInvoiceId \|\| source\.duplicatingInvoiceData !== duplicatingInvoiceData\) \{[\s\S]{0,160}dispatchPreview\(\{type: 'reset'/.test(creator), true);
check("going back to the form ends list-Preview follow mode", /if \(tab === 'creation'\) dispatchPreview\(\{type: 'formOpened'\}\);/.test(creator), true);
check("a stale load (moved to another invoice) is ignored", /if \(invoiceId === editingIdRef\.current\) dispatchPreview\(\{type: 'loaded', update\}\);/.test(creator), true);
check("the form reports its edit load, success and failure", /onEditLoad\?\.\(invoiceId, updateFormData\(invoice\)\);/.test(form) && /catch \{(?:\s*if \(currentEditIdRef\.current !== invoiceId\) return;)?\s*onEditLoad\?\.\(invoiceId, null\);/.test(form), true);
check("the form hands up every draft with its errors", /onInvoiceDataChange\(recalculated, update\)/.test(form) && /onInvoiceDataChange\(null, update\)/.test(form), true);
{
    const profileEffect = form.match(/ak-mv9b: when the profile arrives[\s\S]*?\}, \[sellerProfile\]\);/)?.[0] ?? "";
    check("seller profile re-show uses the latest invoice, not a stale formData (Edit never blanks)", profileEffect.includes("updateFormData(latestFormRef.current);") && !/updateFormData\(formData\)/.test(profileEffect) && /latestFormRef\.current = recalculated;\s*setFormData\(recalculated\);/.test(form), true);
}
{
    const loader = form.match(/const loadInvoiceForEdit = async[\s\S]*?\n    \};/)?.[0] ?? "";
    check("Edit A then B: a late response for A is dropped (never fills B's form)", /currentEditIdRef\.current = editingInvoiceId;\s*if \(editingInvoiceId\) \{/.test(form) && /await fetchInvoiceById\(invoiceId\);\s*if \(currentEditIdRef\.current !== invoiceId\) return;\s*unlinkedEditRef/.test(loader) && /catch \{\s*if \(currentEditIdRef\.current !== invoiceId\) return;/.test(loader), true);
    check("a dropped load leaves the spinner to the newer load, or clears it for a new invoice", /if \(!currentEditIdRef\.current \|\| currentEditIdRef\.current === invoiceId\) setLoading\(false\);/.test(loader), true);
}
const pdf = readFileSync("src/components/InvoiceCreator/InvoicePDFPreview.tsx", "utf8");
check("m5: Download is disabled while the preview is out of date, with the reason", /disabled=\{loading \|\| !!staleReason\} title=\{staleReason\} aria-describedby=\{staleReason \? 'pdf-download-off' : undefined\}/.test(pdf) && /const staleReason = staleIssues\.length > 0 \?/.test(pdf) && /if \(stale\) return;/.test(pdf), true);
check("m6: no PDF is generated or shown while stale (no Open PDF, no viewer)", /const stale = view\.kind === 'preview' && view\.staleIssues\.length > 0;/.test(pdf) && /const pdfSource = stale \? null : invoiceData;/.test(pdf) && /if \(!pdfSource\) \{[^}]*setPreviewUrl\(null\);\s*setLoading\(false\);\s*return;/.test(pdf) && /generateInvoicePDFLocal\(pdfSource\)/.test(pdf) && /\}, \[pdfSource\]\);/.test(pdf) && /\{stale \? \([\s\S]*?No PDF while the preview is out of date[\s\S]*?\) : previewUrl && !showFallback \?/.test(pdf), true);
check("n5: list Preview notes a saved invoice's issues quietly", pdf.includes("This saved invoice has {issueCount(savedIssues.length)} to fix the next time you edit it."), true);
check("preview renders the banner, issues list, loading and new-invoice prompt", ["Preview is out of date: {issueCount(staleIssues.length)}", "This invoice has {issueCount(view.issues.length)} to fix before it can be previewed", "Loading invoice…", "No invoice to preview yet"].every((t) => pdf.includes(t)), true);

if (failures > 0) {
    console.log(`\n${failures} invoicePreviewSource check(s) FAILED`);
    process.exit(1);
}
console.log("\nAll invoicePreviewSource checks passed");
