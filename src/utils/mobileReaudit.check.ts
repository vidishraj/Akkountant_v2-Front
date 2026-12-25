// Checks for the ak-woby (ak-yr1w mobile re-audit) helpers. Synthetic data only.
//   npx esbuild src/utils/mobileReaudit.check.ts --bundle --platform=node --format=esm \
//     --outfile=node_modules/.cache/mobileReaudit.check.mjs && node node_modules/.cache/mobileReaudit.check.mjs
import {readFileSync} from "node:fs";
import {splitSchemeName, stockCaption} from "./schemeName.ts";
import {splitAccountLabel} from "./accountLabel.ts";
import {discrepancyLabel, issueSymbolOrNull} from "./reconcileLabel.ts";
import {archiveDayLabel, formatNewsTime} from "./newsTime.ts";
import {addLabel, assetLoadName, loadFailureMessage} from "./loadFailureToast.ts";
import {buildTrendPaths} from "./trendPaths.ts";
import type {ReconciliationIssue} from "./interfaces.ts";

let failures = 0;
const check = (label: string, actual: unknown, expected: unknown): void => {
    if (JSON.stringify(actual) === JSON.stringify(expected)) {
        console.log(`ok   ${label}`);
        return;
    }
    failures += 1;
    console.log(`FAIL ${label}: got ${JSON.stringify(actual)}, want ${JSON.stringify(expected)}`);
};
const src = (p: string): string => readFileSync(p, "utf8");
// Source without comment lines, for "this text is gone" checks.
const code = (p: string): string => src(p).split("\n").filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l)).join("\n");

// ── M1: scheme names keep the plan visible ──
check("scheme dash split", splitSchemeName("Example Flexi Cap Fund - Direct Plan - Growth"),
    {base: "Example Flexi Cap Fund", plan: "Direct Plan - Growth"});
check("scheme plan word split", splitSchemeName("Sample Small Cap Fund Direct Growth"),
    {base: "Sample Small Cap Fund", plan: "Direct Growth"});
check("scheme regular plan", splitSchemeName("Sample Index Fund Regular IDCW"),
    {base: "Sample Index Fund", plan: "Regular IDCW"});
check("scheme no plan", splitSchemeName("Sample Liquid Fund"), {base: "Sample Liquid Fund", plan: null});
check("scheme empty", splitSchemeName(""), {base: "", plan: null});
check("scheme null", splitSchemeName(null), {base: "", plan: null});
check("scheme trailing dash kept", splitSchemeName("Fund - "), {base: "Fund -", plan: null});

// ── S2: stock caption ──
check("caption name + industry", stockCaption("Example Industries Ltd", "Refineries", "EXAMPLE"), "Example Industries Ltd · Refineries");
check("caption Unknown name dropped", stockCaption("Unknown", "Refineries", "EXAMPLE"), "Refineries");
check("caption name equal to title dropped", stockCaption("example", "Banks", "EXAMPLE"), "Banks");
check("caption nothing", stockCaption("", "", "X"), "");
check("caption Unknown industry dropped", stockCaption("Example Ltd", "Unknown", "EX"), "Example Ltd");

// ── H2: account label mask is its own piece ──
check("label bullets", splitAccountLabel("Sample Bank Credit Card ••••1234"), {name: "Sample Bank Credit Card", mask: "••••1234", tail: ""});
check("label xx + tail", splitAccountLabel("Sample Savings xx9876 (joint)"), {name: "Sample Savings", mask: "xx9876", tail: "(joint)"});
check("label spaced bullets", splitAccountLabel("Card •••• 4321"), {name: "Card", mask: "•••• 4321", tail: ""});
check("label no mask", splitAccountLabel("Cash wallet"), {name: "Cash wallet", mask: null, tail: ""});
check("label single x not a mask", splitAccountLabel("Box 12"), {name: "Box 12", mask: null, tail: ""});
{
    const mf = code("src/components/MSNHome/MFOrders.tsx");
    check("MF reason masked in text and tooltip", /amountsHidden \? maskAmountsInText\(o\.status_message\)/.test(mf) && !/[>{(]\s*o\.status_message\b(?! \?)/.test(mf.replace(/const reason = [^\n]*/, "")), true);
}
check("label word ending xx not a mask", splitAccountLabel("Maxx 12 Card"), {name: "Maxx 12 Card", mask: null, tail: ""});
check("label XX after space", splitAccountLabel("Maxx Card XX1234"), {name: "Maxx Card", mask: "XX1234", tail: ""});

// ── L6: reconciliation labels ──
check("recon missing_from_statement", discrepancyLabel("missing_from_statement"), "Not in your trade statement");
check("recon missing_in_db alias", discrepancyLabel("missing_in_db"), "Not in your trade statement");
check("recon qty", discrepancyLabel("quantity_mismatch"), "Quantity doesn't match");
check("recon price", discrepancyLabel("price_mismatch"), "Price doesn't match");
check("recon kite", discrepancyLabel("missing_from_kite"), "Not found on Kite");
check("recon unknown humanized", discrepancyLabel("odd_new-code"), "Odd new code");
check("recon empty", discrepancyLabel(""), "Needs review");
check("recon null", discrepancyLabel(null), "Needs review");
const issue = (detail: Record<string, unknown> | null): ReconciliationIssue => ({
    id: 1, kite_trade_id: "T1", discrepancy_type: "qty_mismatch", discrepancy_detail: detail,
    detected_at: "2026-01-01T00:00:00Z", resolved_at: null, resolution_note: null,
});
check("recon symbol", issueSymbolOrNull(issue({symbol: "SAMPLE"})), "SAMPLE");
check("recon tradingsymbol first", issueSymbolOrNull(issue({tradingsymbol: "TSYM", symbol: "S"})), "TSYM");
check("recon no symbol", issueSymbolOrNull(issue(null)), null);
check("recon blank symbol", issueSymbolOrNull(issue({symbol: ""})), null);

// ── W3: news timestamps ──
const now = new Date("2026-12-25T06:00:00Z");
check("news ISO → IST", formatNewsTime("2026-12-25T02:48:25.848Z", now), "25 Dec, 8:18 am");
check("news other year", formatNewsTime("2025-03-01T10:00:00Z", now), "1 Mar 2025, 3:30 pm");
check("news date only", formatNewsTime("2026-12-24", now), "24 Dec");
check("news non-ISO as sent", formatNewsTime("2 hours ago", now), "2 hours ago");
check("news empty", formatNewsTime("", now), "");
check("news null", formatNewsTime(null, now), "");
check("news bad ISO as sent", formatNewsTime("2026-13-45T99:99:00Z", now), "2026-13-45T99:99:00Z");

// ── G3: merged load-failure toast ──
check("asset PF → PPF", assetLoadName("PF"), "PPF");
check("asset Mutual_Funds", assetLoadName("Mutual_Funds"), "mutual funds");
check("asset ppf", assetLoadName("ppf"), "PPF");
check("asset Stocks", assetLoadName("Stocks"), "stocks");
check("asset unknown as-is", assetLoadName("Crypto"), "Crypto");
check("toast one", loadFailureMessage(["PPF"]), "Couldn't load PPF. Please try again.");
check("toast two", loadFailureMessage(["PPF", "gold"]), "Couldn't load PPF and gold. Please try again.");
check("toast three", loadFailureMessage(["stocks", "PPF", "gold"]), "Couldn't load stocks, PPF and gold. Please try again.");
check("toast dedupe", addLabel(["PPF"], "PPF"), ["PPF"]);
check("toast add", addLabel(["PPF"], "gold"), ["PPF", "gold"]);
const msn = src("src/contexts/MSNContext.tsx");
check("no raw 'Error fetching EPG' toast", /Error fetching EPG/.test(code("src/contexts/MSNContext.tsx")), false);
check("summary toasts grouped", (msn.match(/group: LOAD_FAILURE_GROUP/g) ?? []).length, 3);
const banner = src("src/components/NotificationBanner/NotificationBanner.tsx");
check("banner merges by group", /t\.group === group/.test(banner) && /loadFailureMessage\(groupLabels\)/.test(banner), true);

// ── L1 / W4: chart footer start / end values ──
const tp = buildTrendPaths([{date: "2026-01-01", value: 100}, {date: "2026-02-01", value: 150}, {date: "2026-03-01", value: 120}]);
check("trend start value", tp?.startValue, 100);
check("trend end value", tp?.endValue, 120);

// ── Statics for the markup-only fixes ──
const mf = src("src/components/MSNHome/MFSips.tsx");
check("M3 perpetual SIP reads Ongoing", /pending === -1[^\n]*\n?[^\n]*Ongoing/.test(mf) || /pending === -1.*Ongoing/s.test(mf), true);
const list = src("src/components/MSNHome/MSNList.tsx");
check("M4 per-unit label", /"per unit"/.test(list) && /dayPerUnit = !isStocks/.test(list), true);
const rail = src("src/components/MSNHome/StocksRail.tsx");
check("S4 Checking… before status", /!kite\.reconnect\.checked \? \(/.test(rail) && /Checking…/.test(rail), true);
check("S5 all GTT legs", /gttTriggers\(g\)/.test(rail) && !/trigger_values\?\.\[0\]/.test(rail), true);
check("S5 ≥ operator", /op === ">=" \? "≥"/.test(rail), true);
check("L6 rail uses human labels", /discrepancyLabel\(i\.discrepancy_type\)/.test(rail), true);
const rec = src("src/components/ReconciliationDialog/ReconciliationDialog.tsx");
check("L6 dialog no raw code", !/\{issue\.discrepancy_type \|\| "unknown"\}/.test(rec) && /discrepancyLabel\(issue\.discrepancy_type\)/.test(rec), true);
const recCss = src("src/components/ReconciliationDialog/ReconciliationDialog.module.scss");
check("L6 tabs own row on phones", /\.filterTabs\s*\{\s*order:\s*3;\s*flex-basis:\s*100%/.test(recCss), true);
const sync = src("src/components/KiteSync/KiteSyncDialog.module.scss");
check("S3 one scroller + fixed actions", /:global\(\.dialog-body\)\s*\{[^}]*overflow-y:\s*auto/.test(sync) && /:global\(\.dialog-actions\)\s*\{[^}]*flex:\s*none/.test(sync), true);
const del = src("src/components/DestructiveConfirmDialog/DestructiveConfirmDialog.module.scss");
check("S6 top-anchored on phones", /place-items:\s*start center/.test(del), true);
const news = src("src/components/WealthDigest/NewsCard.tsx");
check("W3 formatted timestamp", /formatNewsTime\(item\.timestamp\)/.test(news), true);
check("W3 non-route tags not buttons", /clickable \? \(\s*<button/.test(news) && !/disabled=\{!clickable\}/.test(news), true);
const wd = src("src/components/WealthDigest/WealthDigest.module.scss");
check("W2 hero value nowrap", /\.tileValueHero\s*\{[^}]*white-space:\s*nowrap/.test(wd), true);
const epg = src("src/components/EPGHomeComponent/EPGHome.tsx");
check("E2 newest first", (epg.match(/\]\.reverse\(\)\.map/g) ?? []).length >= 3, true);
const epgCss = src("src/components/EPGHomeComponent/EPGHome.module.scss");
check("E3 two-column tiles", /repeat\(2, minmax\(0, 1fr\)\)/.test(epgCss), true);
const shell = src("src/components/AssetDetail/AssetDetailShell.tsx");
check("E3 quiet action keeps its name", /b\.variant === "quiet" \? b\.label/.test(shell), true);
const home = src("src/pages/Home/Home.tsx");
check("H3 no Sample trend chip", /Sample trend/.test(code("src/pages/Home/Home.tsx")) || /trendIsSample/.test(home), false);
const land = src("src/pages/Investments/InvestmentsLanding.module.scss");
check("L5 note on its own line", /\.assetCardEpgBody > \.assetCardNote\s*\{[^}]*flex-basis:\s*100%/.test(land), true);

// ── commit 2 (P3) ──
check("W8 archive day", archiveDayLabel("2026-12-24", now), "Thu, 24 Dec");
check("W8 archive other year", archiveDayLabel("2025-12-24", now), "Wed, 24 Dec, 2025");
check("W8 archive not a day", archiveDayLabel("latest", now), "latest");
check("W4 digest chart has start/end values", /startValue: points\[0\]\.value/.test(src("src/components/WealthDigest/PortfolioTrendChart.tsx")), true);
check("G4 AppLoading in PrivateRoute", /return <AppLoading\/>/.test(src("src/utils/PrivateRoute.tsx")) && !/#121C24/.test(src("src/utils/PrivateRoute.tsx")), true);
check("H5 hide toggle right-aligned", /\.hideToggle\s*\{[^}]*margin-left:\s*auto/.test(src("src/pages/Home/Home.module.scss")), true);
check("H6 sparkline end dot", /sparklineEnd\(spark\)/.test(home) && /strokeLinecap="round"/.test(home), true);
check("L7 earned segment", /assetCardEpgBarEarned/.test(src("src/pages/Investments/InvestmentsLanding.tsx")), true);
const rates = src("src/components/RatesModal.tsx");
check("E4 'Gold rates' heading", /isGold \? "Gold" : title\.toUpperCase\(\)\} rates/.test(rates) && !/\{title\.toUpperCase\(\)\} Rates/.test(rates), true);
check("E5 hero skeleton", /heroGate === "loading" \? style\.heroSkeleton/.test(shell), true);
check("S7 pills scroll on phones", /\.pills\s*\{[^]*?overflow-x:\s*auto/.test(src("src/components/AssetDetail/AssetDetailShell.module.scss")), true);
check("W5 five-line collapse", /calc\(15px \* 1\.7 \* 5\)/.test(wd), true);
check("W6 no duplicate High priority", /action\.priority !== "high" &&/.test(src("src/components/WealthDigest/ActionCard.tsx")), true);
check("W7 no scheduler name in copy", /WealthDigestTask/.test(code("src/components/WealthDigest/DigestStateBanners.tsx")), false);
check("W8 archive labels used", /archiveDayLabel\(d\)/.test(src("src/components/WealthDigest/DigestArchiveModal.tsx")), true);

if (failures > 0) {
    console.log(`\n${failures} mobileReaudit check(s) FAILED`);
    process.exit(1);
}
console.log("\nAll mobileReaudit checks passed");
