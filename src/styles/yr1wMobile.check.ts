// Checks for the phone fixes from the ak-yr1w UX pass (P1/P2). No test runner;
// static checks on the shipped files so a later edit can't silently undo one:
//   npx esbuild src/styles/yr1wMobile.check.ts --bundle --platform=node --format=esm \
//     --outfile=node_modules/.cache/yr1wMobile.check.mjs && node node_modules/.cache/yr1wMobile.check.mjs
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
const noComments = (css: string): string => css.replace(/\/\*[\s\S]*?\*\//g, "");

// P1-1: a failed visitors load shows an inline error + Try again, not a blank body.
const visitors = read("src/components/PortfolioVisitorsModal/PortfolioVisitorsModal.tsx");
check("visitors: stats failure sets an error flag", /catch \(e\) \{[^}]*setStatsError\(true\)/.test(visitors));
check("visitors: log failure sets an error flag", /catch \(e\) \{[^}]*setVisitorsError\(true\)/.test(visitors));
check("visitors: stats error renders an alert with Try again", /statsError && !stats[\s\S]{0,200}role="alert"[\s\S]{0,300}loadStats\(true\)[\s\S]{0,80}Try again/.test(visitors));
check("visitors: log error row with Try again", /visitorsError \?[\s\S]{0,300}role="alert"[\s\S]{0,300}loadVisitors\(true\)[\s\S]{0,80}Try again/.test(visitors));

// P1-2: a failed jobs summary shows an inline error + Retry.
const jobs = read("src/components/JobsDialogComponent/JobsDialogComponent.tsx");
check("jobs: summary failure sets loadError", /catch \(error\) \{\s*setLoadError\(true\)/.test(jobs));
check("jobs: a non-success summary also counts as an error", /setLoadError\(summaryRes\.status !== 'success'\)/.test(jobs));
check("jobs: inline alert with Retry", /loadError && jobsSummary\.length === 0[\s\S]{0,200}role="alert"[\s\S]{0,300}loadJobsSummary\(true\)[\s\S]{0,60}Retry/.test(jobs));

// P2-3: the vault Upload button keeps the primary look.
const filesScss = noComments(read("src/pages/Files/Files.module.scss"));
const uploadRule = /\.header \.uploadBtn\s*{[^}]*}/.exec(filesScss)?.[0] ?? "";
check("files: header Upload button not unset", uploadRule.length > 0 && !/unset/.test(uploadRule));
check("files: header Upload button has the accent border", /border:\s*1px solid var\(--color-accent\)/.test(uploadRule));

// P2-4: the list view drops Size + Last opened on phones.
check("files: list hides columns 2 and 4 under 600px", /\.listTable\s*{[\s\S]*?@media \(max-width: 600px\)\s*{[^}]*nth-child\(2\)[^}]*nth-child\(4\)[^}]*display:\s*none/.test(filesScss));

// P2-5: the Jobs sticky Actions cell is opaque, narrow and edged.
const jobsScss = noComments(read("src/components/JobsDialogComponent/JobsDialog.module.scss"));
const sticky = /\.stickyActionCol\s*{[^}]*}/.exec(jobsScss)?.[0] ?? "";
check("jobs: sticky Actions cell opaque", /background:\s*var\(--color-surface\)/.test(sticky));
check("jobs: sticky Actions cell has an edge shadow", /box-shadow:[^;]*,\s*-10px/.test(sticky));
check("jobs: Actions header text hidden on phone, name kept", /\.actionsLabel\s*{\s*@media \(max-width: 600px\)\s*{\s*display:\s*none/.test(jobsScss) && /aria-label="Actions"><span className=\{cardStyles\.actionsLabel\}/.test(jobs));

// P2-6: Statements filters collapse behind a Filters toggle on phones.
const fileFilter = read("src/components/FileFilterComponent/FileFilterCompact.tsx");
check("statements: Filters toggle", /styles\.filtersToggle[\s\S]{0,200}aria-expanded=\{filtersOpen\}/.test(fileFilter));
check("statements: advanced filters wrapped", /className=\{`\$\{styles\.advanced\} \$\{styles\.statementsAdvanced\}/.test(fileFilter));

// P2-7: account names ellipsize.
const accScss = noComments(read("src/components/AccountsCard/AccountsCard.module.scss"));
check("accounts: name in its own ellipsis box", /\.rowNameText\s*{[^}]*text-overflow:\s*ellipsis/.test(accScss)
    && /className=\{styles\.rowNameText\}/.test(read("src/components/AccountsCard/AccountsCard.tsx")));

// P2-8 / P2-9: header pills tell apart; the menu button names the page.
const header = read("src/components/Header/Header.tsx");
const headerScss = noComments(read("src/components/Header/Header.module.scss"));
check("header: page pill has a short label (not a span)", /<small className=\{styles\.pillShort\}/.test(header));
check("header: short label only 601-1240px", /\.pillShort\s*{\s*display:\s*none;[\s\S]*?@media \(min-width: 601px\) and \(max-width: 1240px\)\s*{\s*display:\s*inline/.test(headerScss));
check("header: menu button shows the current page", /styles\.menuLabel\}>\{currentPage\?\.label \?\? "Menu"\}/.test(header));
const menuPhone = /\.menuBtn\s*{[\s\S]*?@media \(max-width: 600px\)\s*{([^}]*)/.exec(headerScss)?.[1] ?? "";
check("header: menu button label stays on phone (no fixed 44px width)", menuPhone.length > 0 && !/(^|[^-])width:\s*44px/.test(menuPhone));

// P2-10 / P2-11: assistant composer with the keyboard up.
const chat = read("src/components/AgentChat/AgentChat.tsx");
const chatScss = noComments(read("src/components/AgentChat/AgentChat.module.scss"));
check("assistant: composer autogrows with the draft", /el\.style\.height = `\$\{el\.scrollHeight \+ border\}px`/.test(chat));
check("assistant: short viewport hides history + chips while typing", /@media \(max-height: 500px\)[\s\S]*\.drawer:has\(\.textInput:focus\)\s*{\s*\.historyBar,\s*\.promptChips\s*{\s*display:\s*none/.test(chatScss));

if (failures > 0) {
    console.log(`\n${failures} yr1wMobile check(s) FAILED`);
    process.exit(1);
}
console.log("\nAll yr1wMobile checks passed");
