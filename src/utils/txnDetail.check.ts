// Checks for ak-fkqi slice 2, Transactions area (F12, F13, F14, F16, F19,
// F40, F41). Pure helper + static checks; no test runner:
//   scripts/run-checks src/utils/txnDetail.check.ts
import {readFileSync} from "node:fs";
import {repickById} from "./txnDetail.ts";

let failures = 0;
const check = (label: string, actual: unknown, expected: unknown): void => {
    if (JSON.stringify(actual) === JSON.stringify(expected)) {
        console.log(`ok   ${label}`);
        return;
    }
    failures += 1;
    console.log(`FAIL ${label}: got ${JSON.stringify(actual)}, want ${JSON.stringify(expected)}`);
};

// F14: re-pick the open transaction from refreshed rows (synthetic rows).
const old = {referenceID: "SYN-1", transfer: null as string | null};
const fresh = {referenceID: "SYN-1", transfer: "SYN-2"};
const other = {referenceID: "SYN-9", transfer: null};
check("F14 refreshed rows -> the fresh object for the same id", repickById(old, [other, fresh]) === fresh, true);
check("F14 not on the new page -> keep the current object", repickById(old, [other]) === old, true);
check("F14 unchanged object -> same reference (no re-render)", repickById(old, [old]) === old, true);
check("F14 nothing open -> stays closed", repickById(null, [fresh]), null);
check("F14 malformed rows -> keep the current object", repickById(old, undefined as unknown as []) === old, true);

const tx = readFileSync("src/pages/Transactions/Transactions.tsx", "utf8");
const drawer = readFileSync("src/components/TransactionDetailDrawer/TransactionDetailDrawer.tsx", "utf8");
const summary = readFileSync("src/components/FileSummaryComponent/FileSummary.tsx", "utf8");
const summaryScss = readFileSync("src/components/FileSummaryComponent/FileSummary.module.scss", "utf8");
const recon = readFileSync("src/components/ReconciliationDialog/ReconciliationDialog.tsx", "utf8");
const filters = readFileSync("src/components/TransactionFilterComponent/TransactionFilters.tsx", "utf8");

check("F12 the drawer is keyed per transaction",
    /<TransactionDetailDrawer\s+key=\{detailTx\?\.referenceID \?\? "none"\}\s+txn=\{detailTx\}/.test(tx), true);
check("F14 the page re-picks detailTx when the ledger rows change",
    /useEffect\(\(\) => \{\s*setDetailTx\(\(cur\) => repickById\(cur, ledgerTxns\)\);\s*\}, \[ledgerTxns\]\);/.test(tx)
    && tx.includes("const ledgerTxns = state.transactions.transaction;"), true);
check("F14 a re-pick doesn't reset the drawer (reset per referenceID, not per object)",
    /setBusy\(false\);[\s\S]{0,400}\}, \[txn\?\.referenceID\]\);/.test(drawer) && !/\}, \[txn\]\);/.test(drawer), true);
check("F13 closing saves with closing=true, and a failed closing save toasts",
    drawer.includes("if (note !== savedNote) void saveNote(true);")
    && /const saveNote = async \(closing = false\)[\s\S]*?catch \{\s*setNoteState\("error"\);\s*if \(closing \|\| !mountedRef\.current\) setPayload\(\{type: "error", message: NOTE_SAVE_ON_CLOSE_FAILED\}\);/.test(drawer), true);
check("A-m2 a blur save that fails after the drawer unmounted (docked, another row clicked) also toasts",
    /const mountedRef = useRef\(false\);\s*useEffect\(\(\) => \{\s*mountedRef\.current = true;\s*return \(\) => \{\s*mountedRef\.current = false;\s*\};\s*\}, \[\]\);/.test(drawer)
    && drawer.includes("onBlur={() => void saveNote()}")
    && tx.includes("key={detailTx?.referenceID ?? \"none\"}"), true);
check("F13 the toast copy", drawer.includes(`const NOTE_SAVE_ON_CLOSE_FAILED = "Couldn't save your note. Open the transaction and try again.";`), true);
check("F16 chips say 'On this page' when the total spans more pages",
    summary.includes("const chipsPageOnly = statementsKnown && state.fileCount > data.length && data.length > 0;")
    && summary.includes('{chipsPageOnly && <span className={styles.chipsScope}>On this page</span>}')
    && /\.chipsScope \{/.test(summaryScss), true);
check("F19 a failed load shows an error with Retry, not 'Nothing to review'",
    /issues\.length === 0 && loadFailed \? \([\s\S]{0,120}role="alert"[\s\S]{0,200}onClick=\{\(\) => void load\(status, true\)\}/.test(recon)
    && /setIssues\(\[\]\);\s*\/\/ fkqi F19[^\n]*\n\s*setLoadFailed\(true\);/.test(recon)
    && /setLoadFailed\(false\);\s*\} catch/.test(recon), true);
check("F19 the error branch comes before the empty branch",
    recon.indexOf("issues.length === 0 && loadFailed ?") > 0 && recon.indexOf("issues.length === 0 && loadFailed ?") < recon.indexOf('"Nothing to review. Daily reconcile found no deltas."'), true);
check("F19 opening loads fresh (clearCache true)", recon.includes("void load(status, true, () => !cancelled);"), true);
check("F40 + n2 the filters' debounced fetch skips the mount run, and every run cancels it",
    /const filtersMounted = useRef\(false\);\s*useEffect\(\(\) => \{\s*if \(filtersMounted\.current\) debouncedFetchData\(\);\s*filtersMounted\.current = true;\s*return \(\) => debouncedFetchData\.cancel\(\);\s*\}, \[debouncedFetchData\]\);/.test(filters), true);
check("F41 statement downloads go through saveBlobAs (revokes the URL)",
    tx.includes("saveBlobAs(new Blob([res.data]), file.fileName, browserSaveEnv());") && !tx.includes("window.URL.createObjectURL(new Blob([res.data]))"), true);

if (failures > 0) {
    console.log(`\n${failures} txnDetail check(s) FAILED`);
    process.exit(1);
}
console.log("\nAll txnDetail checks passed");
