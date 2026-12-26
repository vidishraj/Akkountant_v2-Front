// Checks for Freelance on phones (mobile S-C3, ak-adlq). No test runner; static
// checks on the shipped files, so a later edit can't silently drop a piece:
//   npx esbuild src/pages/Freelance/freelanceMobile.check.ts --bundle --platform=node --format=esm \
//     --outfile=node_modules/.cache/freelanceMobile.check.mjs && node node_modules/.cache/freelanceMobile.check.mjs
import {readFileSync} from "node:fs";

let failures = 0;
const check = (label: string, ok: boolean): void => {
    if (ok) {
        console.log(`ok   ${label}`);
        return;
    }
    failures += 1;
    console.log(`FAIL ${label}`);
};
const read = (p: string): string => readFileSync(p, "utf8");
/** The body of the first `@media (<query>)` block (brace-matched). */
const mediaBlock = (css: string, query: string): string => {
    const start = css.indexOf(`@media (${query})`);
    if (start < 0) return "";
    let depth = 0;
    for (let i = css.indexOf("{", start); i < css.length; i++) {
        if (css[i] === "{") depth++;
        else if (css[i] === "}" && --depth === 0) return css.slice(start, i + 1);
    }
    return "";
};

// Line items (InvoiceForm)
const form = read("src/components/InvoiceCreator/InvoiceForm.module.scss");
const formPhone = mediaBlock(form, "max-width: 600px");
check("item grid: phone breakpoint hides the header row", /\.itemHead\s*{\s*display:\s*none/.test(formPhone));
check("item grid: description takes a full row", /\.itemGrid[\s\S]*grid-column:\s*1 \/ -1/.test(formPhone));
check("custom fields: phone layout", formPhone.includes(".customGrid"));
check("sticky Save: hidden by default", /\.stickySave\s*{\s*display:\s*none/.test(form));
check("sticky Save: sticky with the home-bar inset on phones", /\.stickySave[\s\S]*position:\s*sticky[\s\S]*safe-area-inset-bottom/.test(formPhone));
check("PDF frame height follows the screen", /\.pdfFrame[\s\S]*?height:\s*min\(800px,\s*75dvh\)/.test(form));
const formTab = read("src/components/InvoiceCreator/InvoiceFormTab.tsx");
check("line cells carry phone labels", (formTab.match(/formStyles\.cellLabel/g) || []).length >= 3);
check("sticky Save bar rendered", formTab.includes("formStyles.stickySave"));

// Invoice Manager cards
const mgr = read("src/components/InvoiceManager/InvoiceManager.module.scss");
const mgrPhone = mediaBlock(mgr, "max-width: 720px");
check("manage: card layout under 720px", /grid-template-areas/.test(mgrPhone) && /thead\s*{\s*display:\s*none/.test(mgrPhone));
check("manage: no 900px min-width on phones", /\.table\s*{\s*min-width:\s*0/.test(mgrPhone));
check("manage: 44px row actions on touch", /\.rowBtn\s*{\s*min-height:\s*44px/.test(mediaBlock(mgr, "pointer: coarse")));
const cNumPhone = /\.cNum\s*{([^}]*)}/.exec(mgrPhone)?.[1] ?? "";
check("manage: Signed seal wraps under the invoice number on phone cards", /white-space:\s*normal/.test(cNumPhone) && /flex-wrap:\s*wrap/.test(cNumPhone));
const mgrTsx = read("src/components/InvoiceManager/InvoiceManager.tsx");
check("manage: load error is not 'no invoices'", mgrTsx.includes("Couldn't load invoices."));
check("manage: filtered-empty offers Clear filters", mgrTsx.includes("No invoices match these filters."));
check("manage: drawer dates use fmtDay (no Invalid Date)", !/new Date\(detailInvoice\.(issueDate|dueDate)\)\.toLocaleDateString/.test(mgrTsx));
// The failure branch is an error toast that names the failed count (the
// message may carry a suffix, e.g. ak-8bt3's "N couldn't be marked signed").
check("manage: bulk download reports failures", /\{type: "error", message: `Downloaded \$\{count\} PDF\(s\), \$\{failed\} failed\b/.test(mgrTsx));

// Customer picker + templates
const cd = read("src/components/InvoiceCreator/CustomerDropdown.tsx");
check("customer picker: combobox + listbox + options", cd.includes('role="combobox"') && cd.includes('role="listbox"') && cd.includes('role="option"'));
check("customer picker: trigger is a button", /<button\s+ref={triggerRef}/.test(cd));
check("customer picker: no auto-focus on touch", cd.includes("(pointer: coarse)"));
check("customer picker: 16px search on touch", /\.searchInput\s*{\s*font-size:\s*16px/.test(read("src/components/InvoiceCreator/CustomerDropdown.module.scss")));
check("template picker: native select", read("src/components/InvoiceCreator/TemplateDropdown.tsx").includes("<select"));

// Dialogs
check("preview dialog: full screen on phones", read("src/components/FreelanceDashboard/FreelanceDashboard.tsx").includes("fullScreen={previewFullScreen}"));
for (const f of ["src/components/CustomerManager/CustomerManager.module.scss", "src/components/RecordPayment/RecordPaymentDialog.module.scss"]) {
    const phone = mediaBlock(read(f), "max-width: 600px");
    check(`${f.split("/").pop()}: full-screen panel + sticky actions`, phone.includes("100dvh") && /position:\s*sticky/.test(phone));
}
check("PDF fallback on any touch device", read("src/components/InvoiceCreator/InvoicePDFPreview.tsx").includes("(pointer: coarse)"));

// Dashboard
const dash = read("src/components/FreelanceDashboard/FreelanceDashboard.module.scss");
check("recent invoices: card under 600px", /thead\s*{\s*display:\s*none/.test(mediaBlock(dash, "max-width: 600px")));
check("bars: tap shows the value", read("src/components/FreelanceDashboard/FreelanceDashboard.tsx").includes("barReadout"));
// ak-oswh: the line chart is readable on touch too.
const dashTsx = read("src/components/FreelanceDashboard/FreelanceDashboard.tsx");
const lineBlock = dashTsx.slice(dashTsx.indexOf("ownStyles.lineWrap"), dashTsx.indexOf("ownStyles.lineLabels"));
check("line: one button per month point", /linePaths\.points\.map[\s\S]*<button[\s\S]*data-line-point/.test(lineBlock));
check("line: a point tap/focus picks its month", /onClick=\{\(\) => setPickedMonth\(pt\.month\)\}[\s\S]*onFocus=\{\(\) => setPickedMonth\(pt\.month\)\}/.test(lineBlock));
// A tap focuses the button and then clicks it; a toggling click undid the pick.
check("bars and points: a click never clears the picked month", !/setPickedMonth\(\(m\) =>/.test(dashTsx) && /onClick=\{\(\) => setPickedMonth\(b\.month\)\}/.test(dashTsx));
check("line: each point names its month and amount", /aria-label=\{text\}/.test(lineBlock) && /formatBaseCurrency\(pt\.value\)/.test(lineBlock));
check("readout is shared by bar and line", /linePaths\?\.points\.find\(\(pt\) => pt\.month === pickedMonth\)/.test(dashTsx) && /Tap a point to see its amount\./.test(dashTsx));
check("line points: positioned over the svg box", /\.lineBox\s*{\s*position:\s*relative/.test(dash) && /\.linePoints\s*{[^}]*position:\s*absolute[^}]*inset:\s*0[^}]*overflow:\s*hidden/.test(dash));
// ak-oswh: delete-customer confirm owns Esc; the drawer under it stays open.
const custMgr = read("src/components/CustomerManager/CustomerManager.tsx");
const escFx = custMgr.slice(custMgr.indexOf("if (!deleteConfirmCustomer) return;"), custMgr.indexOf("[deleteConfirmCustomer]);"));
check("delete confirm: Esc closes only the confirm", /"Escape"/.test(escFx) && /stopImmediatePropagation\(\)/.test(escFx) && /setDeleteConfirmCustomer\(null\)/.test(escFx) && !/setDetailCustomer/.test(escFx));
check("delete confirm: Esc listener runs in the capture phase", /addEventListener\("keydown", onKey, true\)/.test(escFx));

// Tabs, signatures, PDF pages
check("section tabs: icon-only inactive tabs under 420px", mediaBlock(read("src/pages/Freelance/Freelance.module.scss"), "max-width: 420px").includes(".segTabLabel"));
check("signature row is not a button holding buttons", !read("src/components/SignatureLibrary/SignatureLibrary.tsx").includes('role="button"'));
const svc = read("src/services/freelanceService.ts");
check("PDF: item rows break onto a new page", /tablePageBottom[\s\S]*doc\.addPage\(\)[\s\S]*drawTableHeader\(\)/.test(svc));

// ak-t2ps (ak-yr1w findings)
const placer = read("src/components/InvoiceSigner/SignaturePlacer.tsx");
check("placer: re-measures when the preview wrapper resizes", /new ResizeObserver\([\s\S]*setMeasureTick/.test(placer) && placer.includes("ref={setContainerRef}"));
check("placer: re-measures when the preview image loads", /onLoad=\{\(\) => setMeasureTick/.test(placer));
const dashCss = read("src/components/FreelanceDashboard/FreelanceDashboard.module.scss");
check("range chips never shrink below their label", /\.segBtn \{[^}]*flex: none;/.test(dashCss));
const shellCss = read("src/pages/Freelance/Freelance.module.scss");
check("invoice sub-tabs: one scrolling row", /\.subTabBar \{[^}]*flex-wrap: nowrap;/.test(shellCss) && /\.subTab \{[^}]*flex: none;/.test(shellCss));
const custCss = read("src/components/CustomerManager/CustomerManager.module.scss");
const custPhone = mediaBlock(custCss, "max-width: 600px");
check("customer detail invoices: stacked cards under 600px (status visible)", custPhone.includes(".cdTable") && /td:nth-child\(5\) \{ grid-column: 2;/.test(custPhone) && /thead \{\s*display: none;/.test(custPhone));
check("customer detail header: actions wrap to row 2 under 480px", /@media \(max-width: 480px\) \{\s*\.cdHead \{\s*flex-wrap: wrap;[\s\S]*?\.cdHead \.btn125 \{\s*order: 3;/.test(custCss));
const mgrCss = read("src/components/InvoiceManager/InvoiceManager.module.scss");
check("manage: bulk bar sticks below the header", /\.bulkBar \{[^}]*position: sticky;[^}]*top: var\(--app-sticky-top, 0px\);/.test(mgrCss));
check("manage: touch row buttons fit one row (8px sides)", /\.rowBtn \{\s*min-height: 44px;[^}]*padding: 0 8px;/.test(mediaBlock(mgrCss, "pointer: coarse")));
check("manage: status select is a pill on touch", /\.statusSelect \{[^}]*border-radius: 999px;/.test(mediaBlock(mgrCss, "pointer: coarse")));
check("dashboard: all-empty months show the empty message", read("src/components/FreelanceDashboard/FreelanceDashboard.tsx").includes("!bars.some((b) => b.value !== null && b.value > 0) ?"));
check("PDF preview: one Download PDF button", (read("src/components/InvoiceCreator/InvoicePDFPreview.tsx").match(/Download PDF/g) || []).length === 1);

// ak-t2ps leftovers (#9, #10, #14, #15)
check("toasts sit above the invoice sticky Save bar on phones", read("src/components/InvoiceCreator/InvoiceCreator.tsx").includes("document.body.classList.add('invoice-sticky-save')") && /:global\(body\.invoice-sticky-save\) \.region \{\s*bottom: calc\(76px/.test(read("src/components/NotificationBanner/NotificationBanner.module.scss")));
check("custom fields: name + value share row 1 on phones", /\.customGrid \{\s*grid-template-columns: minmax\(0, 2fr\) minmax\(0, 3fr\) auto 44px;[\s\S]*?> :nth-child\(2\) \{\s*grid-column: 2 \/ -1;\s*grid-row: 1;/.test(formPhone));
check("overdue currency note left-aligned on phones", /\.overdueAmountCol \{\s*align-items: flex-start;/.test(mediaBlock(read("src/components/FreelanceDashboard/FreelanceDashboard.module.scss"), "max-width: 600px")));
// ak-38wg: the Avg Invoice Value tile was dropped (lead decision), so #15 no longer applies.
check("no Avg Invoice Value tile (dropped)", !/avgInvoiceValue|>Avg Invoice Value</.test(read("src/components/FreelanceDashboard/FreelanceDashboard.tsx")));

if (failures > 0) {
    console.log(`\n${failures} failure(s)`);
    process.exit(1);
}
console.log("\nall freelanceMobile checks passed");
