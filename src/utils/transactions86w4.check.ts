// ak-86w4 (audit ak-fkqi F5/F7/F8/F9): Transactions + Statements.
//   npx esbuild src/utils/transactions86w4.check.ts --bundle --platform=node --format=esm \
//     --outfile=/tmp/c.mjs && node /tmp/c.mjs
import {readFileSync} from "node:fs";
import {readFileDetailsPage, readLedgerPage} from "./ledgerLoad.ts";
import {canDeleteStatement} from "./fileDeleteMessage.ts";
import {filterReducer, initialState as ledgerInit} from "../contexts/FilterContext.tsx";
import {fileFilterReducer, initialState as fileInit} from "../contexts/FileFilterContext.tsx";

let failures = 0;
const check = (label: string, actual: unknown, expected: unknown): void => {
    if (JSON.stringify(actual) === JSON.stringify(expected)) {
        console.log(`ok   ${label}`);
        return;
    }
    failures += 1;
    console.log(`FAIL ${label}: got ${JSON.stringify(actual)}, want ${JSON.stringify(expected)}`);
};

// ── F5: response shapes (synthetic figures) ──
const good = {results: [{referenceID: "r1"}], in_sum: 1234.56, out_sum: 789.1, net: 445.46, total_count: 1};
check("ledger: a full page reads exactly", readLedgerPage(good),
    {rows: [{referenceID: "r1"}], inSum: 1234.56, outSum: 789.1, net: 445.46, totalCount: 1});
check("ledger: {} → null (was a render crash)", readLedgerPage({}), null);
check("ledger: error envelope → null", readLedgerPage({error: "x", results: []}), null);
check("ledger: results not an array → null", readLedgerPage({...good, results: null}), null);
check("ledger: missing in_sum → null (was ₹NaN)", readLedgerPage({...good, in_sum: undefined}), null);
check("ledger: NaN net → null", readLedgerPage({...good, net: Number.NaN}), null);
check("ledger: missing count → null", readLedgerPage({...good, total_count: undefined}), null);
check("ledger: negative count → null", readLedgerPage({...good, total_count: -1}), null);
check("ledger: numeric strings accepted", readLedgerPage({...good, in_sum: "10.50", out_sum: "0", net: "10.5", total_count: "3"})?.inSum, 10.5);
check("ledger: zero is a real figure", readLedgerPage({results: [], in_sum: 0, out_sum: 0, net: 0, total_count: 0})?.totalCount, 0);
check("ledger: null / string body → null", [readLedgerPage(null), readLedgerPage("oops")], [null, null]);

const files = {results: [{fileID: "pe_a"}], total_count: 7, truncated: false, scan_cap: null};
check("files: a page reads", readFileDetailsPage(files), {rows: [{fileID: "pe_a"}], totalCount: 7, scanCap: null});
check("files: {} → null (was a render crash)", readFileDetailsPage({}), null);
check("files: missing count → null", readFileDetailsPage({results: []}), null);
check("files: truncated keeps the cap", readFileDetailsPage({...files, truncated: true, scan_cap: 500})?.scanCap, 500);
check("files: truncated without a cap → 0", readFileDetailsPage({...files, truncated: true, scan_cap: null})?.scanCap, 0);

// ── F7: email statements can't be deleted here (BE has no pe_ branch yet) ──
check("pe_ id → no delete", canDeleteStatement("pe_18c0ffee"), false);
check("local_ id → delete", canDeleteStatement("local_HDFC_x.pdf"), true);
check("FileDetails id → delete", canDeleteStatement("1AbCdEf"), true);
check("empty id → no delete", [canDeleteStatement(""), canDeleteStatement(undefined)], [false, false]);

// ── F9: a changed filter / page size goes back to page 1 ──
const onPage5 = {...ledgerInit, page: 4};
const after = (a: Parameters<typeof filterReducer>[1]) => filterReducer(onPage5, a).page;
check("ledger: bank change → page 0", after({type: "SET_BANK", payload: "HDFC"}), 0);
check("ledger: search change → page 0", after({type: "SET_SEARCH_TERM", payload: "x"}), 0);
check("ledger: From change → page 0", after({type: "SET_START_DATE", payload: "2026-04-01"}), 0);
check("ledger: To change → page 0", after({type: "SET_END_DATE", payload: "2026-04-30"}), 0);
check("ledger: month change → page 0", after({type: "SET_MONTH", payload: "April, 2026"}), 0);
check("ledger: source change → page 0", after({type: "SET_SOURCE", payload: "email"}), 0);
check("ledger: rows-per-page change → page 0", after({type: "SET_LIMIT", payload: onPage5.limit + 25}), 0);
check("ledger: same bank keeps the page", filterReducer({...onPage5, bank: "HDFC"}, {type: "SET_BANK", payload: "HDFC"}).page, 4);
check("ledger: same From returns the same state (no refetch)",
    filterReducer({...onPage5, startDate: "2026-04-01"}, {type: "SET_START_DATE", payload: "2026-04-01"}).page, 4);
check("ledger: a new date still clears the month", filterReducer({...onPage5, month: "April, 2026"}, {type: "SET_START_DATE", payload: "2026-05-02"}).month, "");
check("ledger: sort keeps the page", after({type: "SET_SORT_BY", payload: {sortBy: "date", sortDirection: "asc"}}), 4);
check("ledger: SET_PAGE still sets", after({type: "SET_PAGE", payload: 2}), 2);
{
    // The Month picker dispatches From, To, then Month: the month must survive.
    let st = onPage5;
    st = filterReducer(st, {type: "SET_START_DATE", payload: "2026-04-01"});
    st = filterReducer(st, {type: "SET_END_DATE", payload: "2026-04-30"});
    st = filterReducer(st, {type: "SET_MONTH", payload: "April, 2026"});
    check("ledger: month picker sequence", [st.startDate, st.endDate, st.month, st.page], ["2026-04-01", "2026-04-30", "April, 2026", 0]);
}
const fileP5 = {...fileInit, filePage: 4};
const fAfter = (a: Parameters<typeof fileFilterReducer>[1]) => fileFilterReducer(fileP5, a).filePage;
check("files: bank change → page 0", fAfter({type: "SET_BANK", payload: "HDFC"}), 0);
check("files: name change → page 0", fAfter({type: "SET_FILE_NAME", payload: "x"}), 0);
check("files: dates change → page 0", [fAfter({type: "SET_START_DATE", payload: "2026-04-01"}), fAfter({type: "SET_END_DATE", payload: "2026-04-30"})], [0, 0]);
check("files: rows-per-page change → page 0", fAfter({type: "SET_LIMIT", payload: fileP5.limit + 25}), 0);
check("files: Clear → page 0", fAfter({type: "RESET_FILTERS"}), 0);
check("files: same bank keeps the page", fileFilterReducer({...fileP5, bank: "HDFC"}, {type: "SET_BANK", payload: "HDFC"}).filePage, 4);

// ── wiring (source invariants) ──
const page = readFileSync("src/pages/Transactions/Transactions.tsx", "utf8");
check("ledger load goes through readLedgerPage", /readLedgerPage<Transaction>\(result\)/.test(page), true);
check("ledger: raw result.results is never dispatched", /transaction:\s*result\.results/.test(page), false);
check("files load goes through readFileDetailsPage", /readFileDetailsPage<FileDetails>\(result\)/.test(page), true);
check("files load has an ordering guard", /seq !== filesSeq\.current/.test(page), true);
check("Statements: failed panel with Retry", /Couldn't load statements[\s\S]{0,400}onClick=\{refreshFileDetails\}/.test(page), true);
check("Statements: loading panel", /Loading statements…/.test(page), true);
check("Statements: pager only when known", /statementsLoad\.totalsKnown && <NocturnePager/.test(page), true);
check("Statements: FileSummary told when unknown", /statementsKnown=\{statementsLoad\.totalsKnown\}/.test(page), true);
check("Statements: Delete gated on canDeleteStatement", /onDelete=\{!canDeleteStatement\(file\.fileID\) \? undefined :/.test(page), true);
const summary = readFileSync("src/components/FileSummaryComponent/FileSummary.tsx", "utf8");
check("FileSummary shows — when statements unknown", /statementsKnown \? state\.fileCount\.toLocaleString\("en-IN"\) : "—"/.test(summary), true);
const card = readFileSync("src/components/FileDetailsCardComponent/FileDetailsCard.tsx", "utf8");
check("card: Delete disabled without onDelete", /disabled=\{!onDelete\}/.test(card), true);

if (failures > 0) {
    console.log(`\n${failures} check(s) failed`);
    process.exit(1);
}
console.log("\nall transactions86w4 checks passed");
