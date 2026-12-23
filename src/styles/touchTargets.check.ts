// Checks for the touch-target slice (ak-cgxj P2-1, with the tablet T6 items).
// One rule set keyed on (pointer: coarse), so phones and tablets are covered
// alike. Two guards over every stylesheet under src/:
//   1. no size under 44px inside a (pointer: coarse) block (allowlist below);
//   2. each target the audit measured under 44px has a 44px coarse rule.
// Static checks on the shipped SCSS/CSS; no test runner:
//   npx esbuild src/styles/touchTargets.check.ts --bundle --platform=node --format=esm \
//     --outfile=node_modules/.cache/touchTargets.check.mjs && node node_modules/.cache/touchTargets.check.mjs
import {readdirSync, readFileSync, statSync} from "node:fs";
import {join} from "node:path";

let failures = 0;
const check = (label: string, ok: boolean): void => {
    if (ok) {
        console.log(`ok   ${label}`);
        return;
    }
    failures += 1;
    console.log(`FAIL ${label}`);
};

const walk = (dir: string): string[] =>
    readdirSync(dir).flatMap((n) => {
        const p = join(dir, n);
        return statSync(p).isDirectory() ? walk(p) : /\.(s?css)$/.test(n) ? [p] : [];
    });

// Every (pointer: coarse) block in a stylesheet, comments stripped.
const coarseBlocks = (css: string): string[] => {
    const s = css.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
    const out: string[] = [];
    const re = /@media[^{]*\(pointer:\s*coarse\)[^{]*\{/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(s))) {
        let depth = 1;
        let i = m.index + m[0].length;
        for (; i < s.length && depth > 0; i += 1) {
            if (s[i] === "{") depth += 1;
            else if (s[i] === "}") depth -= 1;
        }
        out.push(s.slice(m.index, i));
    }
    return out;
};

// 1. No sub-44px sizing on touch screens. Allowed on purpose:
//    - Manage table row checkbox: the 22px box itself (visual size).
//    - JobsDialog.module.scss is skipped whole: its 44px pass ships with the Jobs
//      dialog fix (b00088f / 569ac7b); editing it here only conflicts.
const SKIP = ["JobsDialog.module.scss"];
const ALLOW: [string, RegExp][] = [
    ["InvoiceManager.module.scss", /input\[type="checkbox"\]\s*\{\s*width:\s*22px;\s*height:\s*22px/],
];
const offenders: string[] = [];
const files = walk("src");
for (const f of files) {
    if (SKIP.some((n) => f.endsWith(n))) continue;
    for (const block of coarseBlocks(readFileSync(f, "utf8"))) {
        let scrubbed = block;
        for (const [file, re] of ALLOW) if (f.endsWith(file)) scrubbed = scrubbed.replace(re, "");
        for (const k of scrubbed.matchAll(/(?<![-\w])((?:min-)?(?:height|width)):\s*(\d+)px/g)) {
            if (Number(k[2]) < 44) offenders.push(`${f}: ${k[0]}`);
        }
    }
}
check(`no coarse-pointer size under 44px (${offenders.length})${offenders.length ? " → " + offenders.slice(0, 6).join(" | ") : ""}`, offenders.length === 0);

// 2. Measured targets → the stylesheet and selector that must reach 44px on touch.
const TARGETS: [string, string][] = [
    // header (phones + tablet T6)
    ["src/components/Header/Header.module.scss", ".brand"],
    ["src/components/Header/Header.module.scss", ".navLink"],
    ["src/components/Header/Header.module.scss", ".navLinkSecondary"],
    ["src/components/Header/Header.module.scss", ".popoverLink"],
    ["src/components/NetWorth/NetWorthCard.module.scss", ".item"],
    // Transactions
    ["src/pages/Transactions/Transaction.module.scss", ".addMenuItem"],
    ["src/pages/Transactions/Transaction.module.scss", ".ingestPwBtn"],
    ["src/components/CalendarComponent/Calendar.module.scss", ".day"],
    ["src/components/CalendarComponent/Calendar.module.scss", ".legendChip"],
    ["src/components/CalendarComponent/Calendar.module.scss", ".navBtn"],
    ["src/styles/mobile-baseline.css", "select.input"],
    // Investments (T6: asset tabs, sort segments, view headings)
    ["src/pages/Investments/InvestmentsLanding.module.scss", ".tradesHeader"],
    ["src/pages/Investments/InvestmentsLanding.module.scss", ".assetCardName"],
    ["src/pages/Investments/InvestmentsLanding.module.scss", ".assetCardOpen"],
    ["src/components/AssetDetail/AssetDetailShell.module.scss", ".pill"],
    ["src/components/AssetDetail/AssetDetailShell.module.scss", ".viewHeading"],
    ["src/components/MSNHome/MSNHome.module.scss", ".segment"],
    ["src/components/Watchlist/Watchlist.module.scss", ".noteDisplay"],
    ["src/components/KiteMonitoring/KiteMonitoring.module.scss", ".tab"],
    // Freelance
    ["src/components/InvoiceCreator/InvoiceForm.module.scss", ".mode"],
    ["src/components/InvoiceCreator/CustomerDropdown.module.scss", ".selectButton"],
    ["src/components/SignatureLibrary/SignatureLibrary.module.scss", ".mode"],
    ["src/components/InvoiceExporter/InvoiceExporter.module.scss", ".chip"],
    ["src/components/CustomerManager/CustomerManager.module.scss", ".cdTab"],
    ["src/components/InvoiceManager/InvoiceManager.module.scss", ".linkBtn"],
    ["src/components/InvoiceManager/InvoiceManager.module.scss", ".drawerStatusSelect"],
    // Digest
    ["src/components/WealthDigest/WealthDigest.module.scss", ".donutLegendRow"],
    ["src/components/WealthDigest/WealthDigest.module.scss", ".kebabItem"],
    ["src/components/WealthDigest/WealthDigest.module.scss", ".archiveListItem"],
    ["src/components/WealthDigest/WealthDigest.module.scss", ".newsChipsRow button"],
    ["src/components/WealthDigest/WealthDigest.module.scss", ".promptChip"],
    // Assistant drawer
    ["src/components/AgentChat/AgentChat.module.scss", ".newChatBtn"],
    ["src/components/AgentChat/AgentChat.module.scss", ".historyChip"],
    ["src/components/AgentChat/AgentChat.module.scss", ".capPrompt"],
    ["src/components/AgentChat/AgentChat.module.scss", ".promptChip"],
    // Visitors
    ["src/components/PortfolioVisitorsModal/PortfolioVisitorsModal.module.scss", ".tab"],
    ["src/components/PortfolioVisitorsModal/PortfolioVisitorsModal.module.scss", ".pagerSelect"],
];
const esc = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
for (const [file, sel] of TARGETS) {
    const blocks = coarseBlocks(readFileSync(file, "utf8")).join("\n");
    // The selector heads a rule (alone or in a list) whose body sets min-height: 44px.
    const re = new RegExp(`(^|[,{\\s])${esc(sel)}\\s*(,[^{]*)?\\{[^}]*min-height:\\s*44px`, "m");
    check(`${sel} reaches 44px on touch (${file.split("/").pop()})`, re.test(blocks));
}

// Explicit 44px boxes (min-width or width) for the narrow ones.
const wide = (file: string, sel: string, prop: RegExp): boolean =>
    new RegExp(`${esc(sel)}\\s*\\{[^}]*${prop.source}`).test(coarseBlocks(readFileSync(file, "utf8")).join("\n"));
check("Freelance icon-only tabs ≥44px wide", wide("src/pages/Freelance/Freelance.module.scss", ".segTab", /min-width:\s*44px/));
check("header brand and nav links ≥44px wide", wide("src/components/Header/Header.module.scss", ".navLinkSecondary", /min-width:\s*44px/));
check("asset card names ≥44px wide", wide("src/pages/Investments/InvestmentsLanding.module.scss", ".assetCardName", /min-width:\s*44px/));
check("calendar bank chips ≥44px wide", wide("src/components/CalendarComponent/Calendar.module.scss", ".legendChip", /min-width:\s*44px/));
check("holdings sort segments ≥44px wide", wide("src/components/MSNHome/MSNHome.module.scss", ".segment", /min-width:\s*44px/));
check("calendar cells drop aspect-ratio on touch (no 44px width overflow)", wide("src/components/CalendarComponent/Calendar.module.scss", ".day", /aspect-ratio:\s*auto/));
check("trend range options ≥44px wide", wide("src/pages/Investments/InvestmentsLanding.module.scss", ".trendRangeOpt", /min-width:\s*44px/));
check("assistant history delete is 44x44", wide("src/components/AgentChat/AgentChat.module.scss", ".chipDelete", /width:\s*44px;\s*height:\s*44px/));
check("invoice drawer Close is 44x44", wide("src/components/InvoiceManager/InvoiceManager.module.scss", ".drawerHeader .iconBtn", /min-width:\s*44px;\s*min-height:\s*44px/));
// Small visual boxes keep their look; an invisible hit area reaches 44px.
check("avatar hit area 30px + 2x7px", wide("src/components/Header/Header.module.scss", "&::after", /inset:\s*-7px/));
check("digest action checkbox hit area 18px + 2x13px", wide("src/components/WealthDigest/WealthDigest.module.scss", "&::after", /inset:\s*-13px/));
check("file name rename target 22px + 2x11px", wide("src/pages/Files/Files.module.scss", ".fileTitle", /padding-block:\s*11px;\s*margin-block:\s*-11px/));

if (failures > 0) {
    console.log(`\n${failures} touchTargets check(s) FAILED`);
    process.exit(1);
}
console.log("\nAll touchTargets checks passed");
