// Checks for ak-h28x (utils/ledgerLoad.ts + the Transactions consumer). No test runner:
//   npx esbuild src/utils/ledgerLoad.check.ts --bundle --platform=node --format=esm \
//     --outfile=/tmp/ledgerLoad.check.mjs && node /tmp/ledgerLoad.check.mjs
// Run from the repo root.
import {readFileSync} from "node:fs";
import {ledgerRowsLine, ledgerScope, ledgerView, shownScope} from "./ledgerLoad.ts";

let failures = 0;
const check = (label: string, got: unknown, want: unknown): void => {
    const ok = JSON.stringify(got) === JSON.stringify(want);
    if (ok) { console.log(`ok   ${label}`); return; }
    failures += 1;
    console.log(`FAIL ${label}: got ${JSON.stringify(got)} want ${JSON.stringify(want)}`);
};

// First load in flight: no figures (the context's zeros are not data).
check("first load → totals unknown, loading body", ledgerView("loading", false),
    {totalsKnown: false, body: "loading", busy: true});
// First load failed: no figures, failed body with retry.
check("first load failed → totals unknown, failed body", ledgerView("failed", false),
    {totalsKnown: false, body: "failed", busy: false});
// A later load failed: the figures on screen may be for other filters → dropped.
check("reload failed → totals unknown, failed body", ledgerView("failed", true),
    {totalsKnown: false, body: "failed", busy: false});
// A reload over loaded figures keeps them, marked busy (no blank on page turns).
check("reload in flight → previous figures, busy", ledgerView("loading", true),
    {totalsKnown: true, body: "rows", busy: true});
check("loaded → figures", ledgerView("ready", true), {totalsKnown: true, body: "rows", busy: false});

// The page renders the totals, net, row counts and pager only when known.
const page = readFileSync("src/pages/Transactions/Transactions.tsx", "utf8");
const has = (label: string, re: RegExp): void => check(label, re.test(page), true);
has("page starts in the loading state", /useState<LedgerFetch>\("loading"\)/);
has("a failed fetch sets the failed state", /\.catch\([^]*?setLedgerFetch\("failed"\)/);
has("only the latest request settles the state", /seq !== ledgerSeq\.current/);
has("credit tile gated on known", /\{known \? \([^]*?formatCompact\(Math\.abs\(credit\)\)/);
has("debit tile gated on known", /\{known \? \([^]*?formatCompact\(Math\.abs\(debit\)\)/);
has("net gated on known", /!known \? UNKNOWN_FIGURE : amountsHidden \? AMOUNT_MASK : signedMoney\(net\)/);
has("hero row count gated on known", /known \? state\.transactionCount\.toLocaleString\("en-IN"\) : UNKNOWN_FIGURE\} rows\n/);
has("mode subtitle row count gated on known", /ledgerRowsLine\(known \? state\.transactionCount : null, optedBanks\.length\)/);
has("pager hidden until known", /\{known && <div className=\{style\.paginationContainer\}>/);
has("failed body offers Retry", /Couldn't load transactions[^]*?onClick=\{refreshTransactions\}[^]*?Retry/);
check("no ungated transactionCount text left",
    (page.match(/state\.transactionCount\.toLocaleString/g) ?? []).length,
    (page.match(/known \? state\.transactionCount\.toLocaleString/g) ?? []).length);

// m1: the Statements strip's Transactions count is the same ledger total.
const summary = readFileSync("src/components/FileSummaryComponent/FileSummary.tsx", "utf8");
check("FileSummary count gated on transactionsKnown",
    /transactionsKnown \? filterState\.transactionCount\.toLocaleString\("en-IN"\) : "—"/.test(summary), true);
check("FileSummary has no ungated count",
    (summary.match(/filterState\.transactionCount\.toLocaleString/g) ?? []).length, 1);
has("Transactions passes known to FileSummary", /<FileSummary[^>]*transactionsKnown=\{known\}/);

// m2: figures carry the labels of the load that produced them.
const dec = ledgerScope({month: "2026-12", startDate: "2026-12-01", endDate: "2026-12-31", source: "statement"});
const nov = ledgerScope({month: "2026-11", startDate: "2026-11-01", endDate: "2026-11-30", source: "all", bank: "X"});
check("scope: period differs by month", dec.period !== nov.period, true);
check("scope: source statement", [dec.scopeLabel.endsWith(" · statements only"), dec.mayDoubleCount], [true, false]);
check("scope: filtered + all sources", [nov.scopeLabel.startsWith("Filtered view · "), nov.mayDoubleCount], [true, true]);
check("loaded figures keep the loaded scope while new filters load", shownScope(true, dec, nov), dec);
check("unknown figures show the scope being loaded", shownScope(false, dec, nov), nov);
check("first load (nothing loaded yet) → current scope", shownScope(true, null, nov), nov);
has("request scope captured when the request starts", /const requestScope = ledgerScope\(state\);/);
has("loaded scope committed only on success", /setLedgerEverLoaded\(true\);\s*setLoadedScope\(requestScope\);/);
has("tile labels come from the shown scope", /\{period, scopeLabel, mayDoubleCount\} = shownScope\(known, loadedScope, currentScope\)/);
check("no label computed from the live filters directly", /periodLabel\(state\./.test(page), false);
has("pending note while busy or filters differ", /scopePending \? "Updating…/);

// ak-xkkw P3: the rows line under the mode toggle.
check("rows line: loading", ledgerRowsLine(null, 6), "Loading rows…");
check("rows line: no accounts", ledgerRowsLine(0, 0), "0 rows");
check("rows line: one row, one account", ledgerRowsLine(1, 1), "1 row across 1 account");
check("rows line: grouped count", ledgerRowsLine(12345, 6), "12,345 rows across 6 accounts");

if (failures) {
    console.log(`\n${failures} check(s) failed`);
    process.exit(1);
}
console.log("\nall ledgerLoad checks passed");
