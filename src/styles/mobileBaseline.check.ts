// Checks for the mobile S-A baseline (ak-9d0l). No test runner; static checks
// on the shipped files, so a later edit can't silently drop a piece:
//   npx esbuild src/styles/mobileBaseline.check.ts --bundle --platform=node --format=esm \
//     --outfile=node_modules/.cache/mobileBaseline.check.mjs && node node_modules/.cache/mobileBaseline.check.mjs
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

const html = read("index.html");
const viewport = /<meta[^>]*name="viewport"[^>]*>/.exec(html)?.[0] ?? "";
check("viewport: viewport-fit=cover", viewport.includes("viewport-fit=cover"));
check("viewport: interactive-widget=resizes-content", viewport.includes("interactive-widget=resizes-content"));
check("viewport: no user-scalable=no / maximum-scale (zoom stays allowed)", !/user-scalable\s*=\s*no|maximum-scale/.test(viewport));

const base = read("src/styles/mobile-baseline.css");
check("color-scheme: dark", /:root\s*{[^}]*color-scheme:\s*dark/.test(base));
check("coarse pointer: 16px inputs", /@media \(pointer: coarse\)[\s\S]*font-size:\s*max\(16px/.test(base));
check("coarse pointer: 44px .btn / .btn-icon", /\.btn-icon\s*{[^}]*min-height:\s*44px/.test(base));
check(".dialog capped at 100dvh and scrolls", /\.dialog\s*{[^}]*max-height:\s*calc\(100dvh[^}]*overflow-y:\s*auto/.test(base));
check("no overscroll-behavior on html/body (keeps pull-to-refresh)", !/(^|[,}\s])(html|body)\s*[,{][^}]*overscroll-behavior/m.test(base) && !/overscroll-behavior/.test(read("src/index.css")));

// ak-oebz: on touch screens the document is the scroller (pull-to-refresh).
const coarseOebz = base.slice(base.indexOf("ak-oebz"));
check("touch: html scrolls vertically, not sideways", /html:root\s*{[^}]*overflow-x:\s*hidden;[^}]*overflow-y:\s*auto/.test(coarseOebz));
check("touch: .content is not a scroller", /\.layout > \.content\s*{[^}]*overflow:\s*visible/.test(coarseOebz));
check("touch: header sticks at the top", /\.layout > \.header\s*{[^}]*position:\s*sticky;[^}]*top:\s*0/.test(coarseOebz));
// ak-3yqm: the sticky header must be opaque or scrolled content shows through it.
check("touch: sticky header has an opaque background", /\.layout > \.header\s*{[^}]*position:\s*sticky;[^}]*background-color:\s*var\(--color-bg\)/.test(coarseOebz));
const lockRule = /((?:html:root:has\([^{]+\),?\s*)+){[^}]*overflow:\s*hidden/.exec(coarseOebz)?.[1] ?? "";
for (const [what, sel] of [
    ["Nocturne .dialog-backdrop", ".dialog-backdrop"],
    ["any aria-modal dialog/drawer", '[aria-modal="true"]'],
    ["open MUI Dialog/Modal/Drawer", ".MuiModal-root:not(.MuiModal-hidden)"],
    ["overlay assistant", "body.agent-overlay-open"],
]) {
    check(`touch: page locked while ${what} is open`, lockRule.includes(`html:root:has(${sel})`));
}
check("touch: modal scrollers contain overscroll", /\[aria-modal="true"\] \*,\s*\.MuiModal-root,\s*\.MuiModal-root \*\s*{[^}]*overscroll-behavior:\s*contain/.test(coarseOebz));
check("docked assistant omits aria-modal (page stays scrollable)", /aria-modal=\{docked \? undefined : true\}/.test(read("src/components/AgentChat/AgentChat.tsx")));
check("--app-sticky-top is 0 by default, header height on touch", /:root\s*{\s*--app-sticky-top:\s*0px/.test(coarseOebz) && /--app-sticky-top:\s*calc\(54px \+ env\(safe-area-inset-top\)\)/.test(coarseOebz));
const freelance = read("src/pages/Freelance/Freelance.module.scss");
check("touch: Freelance shell is not an inner scroller", /ak-oebz[\s\S]*\.shellContent\s*{[^}]*overflow:\s*visible;[^}]*overflow-x:\s*clip/.test(freelance));
for (const [file, cls] of [
    ["src/components/WealthDigest/WealthDigest.module.scss", "actionsRowSticky"],
    ["src/components/WealthDigest/WealthDigest.module.scss", "insightsColumnSlot"],
    ["src/components/InvoiceCreator/InvoiceForm.module.scss", "rail"],
]) {
    check(`page sticky .${cls} sits below the header`, new RegExp(`\\.${cls}\\s*{[^}]*top:\\s*var\\(--app-sticky-top`).test(read(file)));
}
// ak-cgxj P1-1: the digest kebab stays at the right end of the wrapped bar, so
// its right-anchored menu opens on-screen.
const digestScss = read("src/components/WealthDigest/WealthDigest.module.scss").replace(/\/\*[\s\S]*?\*\//g, "");
check("digest kebab hugs the right end of its line", /\.kebabHost\s*{[^}]*margin-left:\s*auto/.test(digestScss));
check("digest kebab menu is right-anchored and no wider than the screen", /\.kebabMenu\s*{[^}]*right:\s*0[^}]*max-width:\s*calc\(100vw - \d+px\)/.test(digestScss));

// ak-91tv: the Transactions phone/tablet sidebar overlay is viewport-tall.
// .sidebar has align-self: start (sticky desktop rail); on the fixed overlay
// that sizes it to its content, past the viewport, with no way to scroll.
const txScss = read("src/pages/Transactions/Transaction.module.scss");
const sidebarMobileRule = /\.sidebarMobile\s*{([^}]*)}/.exec(txScss)?.[1] ?? "";
check("tx sidebar overlay: fixed with top+bottom insets", /position:\s*fixed/.test(sidebarMobileRule) && /inset:\s*0 0 0 auto/.test(sidebarMobileRule));
check("tx sidebar overlay: align-self stretch (not content-tall)", /align-self:\s*stretch/.test(sidebarMobileRule));
check("tx sidebar overlay scrolls inside", /overflow-y:\s*auto/.test(sidebarMobileRule));
// ak-s4qg (Jobs dialog): its touch block must not undercut the baseline.
const jobsScss = read("src/components/JobsDialogComponent/JobsDialog.module.scss");
const jobsCoarse = jobsScss.slice(jobsScss.indexOf("@media (pointer: coarse)"));
const ruleFor = (css: string, sel: string): string[] =>
    [...css.matchAll(/([^{}]+)\{([^}]*)\}/g)].filter((m) => m[1].split(",").map((x) => x.trim()).includes(sel)).map((m) => m[2]);
const px = (decls: string[], prop: string): number[] =>
    decls.flatMap((d) => [...d.matchAll(new RegExp(`(?:^|;|\\s)${prop}:\\s*(\\d+(?:\\.\\d+)?)px`, "g"))].map((m) => Number(m[1])));
check("jobs (touch): Run Now >= 44px", px(ruleFor(jobsCoarse, ".runBtn"), "min-height").some((v) => v >= 44) && !px(ruleFor(jobsCoarse, ".runBtn"), "min-height").some((v) => v < 44));
check("jobs (touch): Select job >= 44px tall and 16px text", px(ruleFor(jobsCoarse, ".jobSelect"), "min-height").some((v) => v >= 44) && px(ruleFor(jobsCoarse, ".jobSelect"), "font-size").some((v) => v >= 16));
check("jobs (touch): view select 16px text", px(ruleFor(jobsCoarse, ".viewSelect"), "font-size").some((v) => v >= 16));
const jobsPhone = jobsScss.slice(jobsScss.indexOf("{", jobsScss.indexOf("@media (max-width: 600px)")) + 1).replace(/\/\*[\s\S]*?\*\//g, "");
check("jobs (phone): controls row can shrink below the select's longest option", ruleFor(jobsPhone, ".headActions").some((d) => /min-width:\s*0\b/.test(d)));
check("jobs (touch): no 40px icon/button rules left", !/\b40px/.test(jobsCoarse.slice(0, jobsCoarse.indexOf(".stripDay"))));

const main = read("src/main.tsx");
const iIndex = main.indexOf('import "./index.css"');
const iBase = main.indexOf('import "./styles/mobile-baseline.css"');
check("mobile-baseline.css imported after index.css", iIndex >= 0 && iBase > iIndex);

const indexCss = read("src/index.css");
check("index.css: no light-mode block", !/prefers-color-scheme:\s*light/.test(indexCss));
check("index.css: no 'color-scheme: light dark'", !/color-scheme:\s*light dark/.test(indexCss));

const nocturne = read("src/styles/nocturne.css");
check("nocturne.css untouched by S-A (no ak-9d0l edits)", !nocturne.includes("ak-9d0l"));

const insets: [string, string][] = [
    ["src/components/Header/Header.module.scss", "safe-area-inset-top"],
    ["src/components/AgentChat/AgentChat.module.scss", "safe-area-inset-bottom"],
    ["src/components/NotificationBanner/NotificationBanner.module.scss", "safe-area-inset-bottom"],
    ["src/components/WealthDigest/WealthDigest.module.scss", "safe-area-inset-bottom"],
    ["src/components/PortfolioVisitorsModal/PortfolioVisitorsModal.module.scss", "safe-area-inset-top"],
];
// ak-cgxj P1-2: module rules under 16px that beat the coarse 16px baseline.
const chatScss = read("src/components/AgentChat/AgentChat.module.scss").replace(/\/\*[\s\S]*?\*\//g, "");
check("assistant composer is 16px on touch (no iOS focus zoom)", /\.textInput\s*{[^}]*@media \(pointer: coarse\)\s*{\s*font-size:\s*16px/.test(chatScss));
const mgrScss = read("src/components/InvoiceManager/InvoiceManager.module.scss");
const mgrCoarse = mgrScss.slice(mgrScss.indexOf("@media (pointer: coarse)"));
check("invoice drawer status select is 16px on touch", /\.drawerStatusSelect\s*{[^}]*font-size:\s*16px/.test(mgrCoarse));
for (const [file, token] of insets) check(`${file.split("/").pop()}: ${token}`, new RegExp(`env\\(${token}(\\s*,[^)]*)?\\)`).test(read(file)));

check("header dialogs rendered in a portal", /createPortal\(<>[\s\S]*SignOutDialog[\s\S]*document\.body\)/.test(read("src/components/Header/Header.tsx")));

if (failures > 0) {
    console.log(`\n${failures} mobileBaseline check(s) FAILED`);
    process.exit(1);
}
console.log("\nAll mobileBaseline checks passed");
