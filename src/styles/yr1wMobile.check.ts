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
check("visitors: log error row with Try again (empty list)", /visitorsError && visitors\.length === 0 \?[\s\S]{0,300}role="alert"[\s\S]{0,300}loadVisitors\(true\)[\s\S]{0,80}Try again/.test(visitors));
check("visitors: failed refresh over data says so", /\(statsError && stats\) \|\| \(visitorsError && visitors\.length > 0[\s\S]{0,300}Couldn't refresh, showing earlier data/.test(visitors));

// P1-2: a failed jobs summary shows an inline error + Retry.
const jobs = read("src/components/JobsDialogComponent/JobsDialogComponent.tsx");
check("jobs: summary failure sets loadError", /catch \(error\) \{\s*setLoadError\(true\)/.test(jobs));
check("jobs: a non-success summary also counts as an error", /setLoadError\(summaryRes\.status !== 'success'\)/.test(jobs));
check("jobs: inline alert with Retry", /loadError && jobsSummary\.length === 0[\s\S]{0,200}role="alert"[\s\S]{0,300}loadJobsSummary\(true\)[\s\S]{0,60}Retry/.test(jobs));
check("jobs: failed refresh over data says so", /loadError && jobsSummary\.length > 0[\s\S]{0,300}Couldn't refresh, showing earlier data/.test(jobs));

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
// ak-wxzw: from 681px; beside the area icon it overflowed the row at 601-655px.
check("header: short label only 681-1240px", /\.pillShort\s*{\s*display:\s*none;[\s\S]*?@media \(min-width: 681px\) and \(max-width: 1240px\)\s*{\s*display:\s*inline/.test(headerScss));
check("header: menu button shows the current page", /styles\.menuLabel\}>\{currentPage\?\.label \?\? "Menu"\}/.test(header));
const menuPhone = /\.menuBtn\s*{[\s\S]*?@media \(max-width: 600px\)\s*{([^}]*)/.exec(headerScss)?.[1] ?? "";
check("header: menu button label stays on phone (no fixed 44px width)", menuPhone.length > 0 && !/(^|[^-])width:\s*44px/.test(menuPhone));

// P2-10 / P2-11: assistant composer with the keyboard up.
const chat = read("src/components/AgentChat/AgentChat.tsx");
const chatScss = noComments(read("src/components/AgentChat/AgentChat.module.scss"));
// ak-zwp0 F6 owns the sizing (composerSize.ts, box-sizing aware); one path only.
check("assistant: composer autogrows with the draft", /el\.style\.height = `\$\{composerHeightPx\(readComposerMetrics\(el, getComputedStyle\(el\)\)\)\}px`/.test(chat)
    && !/el\.scrollHeight \+ border/.test(chat));
check("assistant: short viewport hides history + chips while typing", /@media \(max-height: 500px\)[\s\S]*\.drawer:has\(\.textInput:focus\)\s*{\s*\.historyBar,\s*\.promptChips\s*{\s*display:\s*none/.test(chatScss));

// ── P3 (items 12-33) ──
check("P3-12 omni placeholders ellipsize", /text-overflow:\s*ellipsis/.test(noComments(read("src/pages/Home/Home.module.scss")).split(".omniInput {")[1] ?? "")
    && /text-overflow:\s*ellipsis/.test(noComments(read("src/pages/Transactions/Transaction.module.scss")).split(".omniInput {")[1]?.split("}\n")[0] ?? ""));
check("P3-13 history chip title can ellipsize", /\.chipTitle\s*{\s*all:\s*unset;\s*display:\s*block;\s*min-width:\s*0/.test(chatScss));
check("P3-13 touch chip title stays block (ellipsis)", !/\.chipTitle\s*{[^}]*display:\s*flex/.test(chatScss));
check("P3-13 history row fades at the edge", /\.historyBar\s*{[^}]*mask-image:/.test(chatScss));
// ak-zwp0 F7 owns Try again (failedTurn.ts: no resend with attachments, for a
// decision turn, or after a confirm-token reject); one retry path only.
check("P3-14 failed plain-text turn offers Try again", /retryText: retryTextFor\(messageText, attachmentIds\.length > 0, /.test(chat)
    && /failed: isConfirmTokenReject \? \{ retryText: null \} : failedTurn/.test(chat)
    && /msg\.failed\.retryText && i === messages\.length - 1/.test(chat)
    && !/msg\.retryText|retryTurnBtn/.test(chat));
const toastSrc = read("src/components/NotificationBanner/NotificationBanner.tsx");
check("P3-15 identical toasts don't stack", /prev\.some\(\(t\) => t\.tone === item\.tone && t\.message === item\.message\)/.test(toastSrc));
check("P3-15 no \"Please try again!\" copy", !/Please try again!/.test(read("src/contexts/MSNContext.tsx") + read("src/pages/Transactions/Transactions.tsx")));  // fkqi F39: pages/Jobs/Jobs.tsx (dead) deleted
const tx = read("src/pages/Transactions/Transactions.tsx");
check("P3-16 empty money tile note wraps", /holdings\.value === null \? style\.heroSubWrap/.test(tx));
check("P3-17 no dev jargon in the category footnote", !/BE tagging pending/.test(tx));
check("P3-18 future filled day keeps readable ink", /\.dayFuture\.dayActive\s*{\s*color:\s*var\(--color-accent-100\)/.test(noComments(read("src/components/CalendarComponent/Calendar.module.scss"))));
check("P3-19 monogram tiles grow to fit", /\.chipMono\s*{[^}]*min-width:\s*20px/.test(noComments(read("src/components/FileSummaryComponent/FileSummary.module.scss")))
    && /\.bankMono\s*{[^}]*min-width:\s*26px/.test(noComments(read("src/pages/Transactions/Transaction.module.scss"))));
check("P3-20 summary divider hidden on phone", /@media \(max-width: 600px\)\s*{\s*\.divider\s*{\s*display:\s*none/.test(noComments(read("src/components/FileSummaryComponent/FileSummary.module.scss"))));
check("P3-21 delete title quotes the file name", /Delete “\{fileLabel\}”\?/.test(read("src/components/StatementsDialogs/StatementsDialogs.tsx")));
check("P3-22 Add sheet has a phone scrim", /style\.addMenuBackdrop/.test(tx) && /\.addMenuBackdrop\s*{\s*display:\s*block;\s*position:\s*fixed/.test(noComments(read("src/pages/Transactions/Transaction.module.scss"))));
check("P3-23 files sections not double-inset on phone", /\.categorySection\s*{\s*padding-inline:\s*0;\s*}/.test(filesScss));
check("P3-25 renewal card wraps its button", /\.renewalCard\s*{[^}]*flex-wrap:\s*wrap/.test(filesScss));
check("P3-26 sentence case folder dialog + search", /'Create folder'/.test(read("src/pages/Files/Files.tsx")) && /placeholder="File name"/.test(read("src/components/FileFilterComponent/FileFilterCompact.tsx")));
check("P3-27 job cards use display names", /jobDisplayName\(job\.title, availableJobs\)/.test(jobs));
check("P3-28 touch dialogs focus the panel, not the first control", /matchMedia\("\(pointer: coarse\)"\)\.matches\)\s*{[^}]*panel\.focus\(/.test(read("src/hooks/useModalA11y.ts")));
check("P3-29 stale data sources flagged", /dataFileAgeNote\(ts, Date\.now\(\)\)/.test(read("src/components/FileTimestampsDialog/FileTimestampsDialog.tsx")));
check("P3-30 visitors title matches the shell (500)", /\.title\s*{[^}]*font-size:\s*15px;\s*font-weight:\s*500/.test(noComments(read("src/components/PortfolioVisitorsModal/PortfolioVisitorsModal.module.scss"))) && !/<th>Bar<\/th>/.test(visitors));
check("P3-31 threshold shown grouped", /setThresholdText\(p\.push_large_debit_threshold\.toLocaleString\("en-IN"\)\)/.test(read("src/components/Push/NotificationsDialog.tsx")));
check("P3-32 no textarea resize grip on touch", /html textarea,\s*html textarea\.input\s*{\s*resize:\s*none/.test(read("src/styles/mobile-baseline.css")));
check("P3-33 current year, no header Sign in on /login, wordmark signed out", /© \{new Date\(\)\.getFullYear\(\)\}/.test(read("src/main.tsx"))
    && /location\.pathname !== "\/login"/.test(header) && /\.brandSignedOut \.brandWord/.test(headerScss));

if (failures > 0) {
    console.log(`\n${failures} yr1wMobile check(s) FAILED`);
    process.exit(1);
}
console.log("\nAll yr1wMobile checks passed");
