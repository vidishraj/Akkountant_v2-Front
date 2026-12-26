// Checks for utils/lastReconcile.ts (ak-pn0f): an empty reconciliation list
// says "found no deltas" only when the last daily run really reached Kite.
// Synthetic stamps only. No test runner:
//   npx esbuild src/utils/lastReconcile.check.ts --bundle --platform=node --format=esm \
//     --packages=external --outfile=node_modules/.cache/lastReconcile.check.mjs \
//     && node node_modules/.cache/lastReconcile.check.mjs
import {readFileSync} from "node:fs";
import {
    NO_DELTAS_TEXT,
    asUtcStamp,
    parseLastReconcile,
    reconcileEmptyText,
    reconcileNotChecked,
    reconcileRunTime,
    reconcileStatusText,
} from "./lastReconcile.ts";

let failures = 0;
const check = (label: string, actual: unknown, expected: unknown): void => {
    if (JSON.stringify(actual) === JSON.stringify(expected)) {
        console.log(`ok   ${label}`);
        return;
    }
    failures += 1;
    console.log(`FAIL ${label}: got ${JSON.stringify(actual)}, want ${JSON.stringify(expected)}`);
};

const AT = "2026-03-02T11:00:00Z"; // 16:30 IST
const WHEN = "Mar 2, 2026, 4:30 PM IST";
const skipped = (reason: string | null, at: string | null = AT) => parseLastReconcile({at, checked: false, reason});

// 1. Null-safe parsing: an older backend (no field) and null are both "unknown".
check("missing field (older BE) → unknown", parseLastReconcile(undefined), null);
check("null (jobs unreadable) → unknown", parseLastReconcile(null), null);
check("malformed (no boolean checked) → unknown", [parseLastReconcile({at: AT}), parseLastReconcile({checked: "false"}), parseLastReconcile("x")], [null, null, null]);
check("well-formed passes through", parseLastReconcile({at: AT, checked: true, reason: null}), {at: AT, checked: true, reason: null});
check("empty / non-string at and reason → null", parseLastReconcile({at: "", checked: false, reason: 7}), {at: null, checked: false, reason: null});

// 2. The run time is shown in IST.
check("UTC stamp → IST wall time", reconcileRunTime(AT), WHEN);
check("UTC evening rolls to the next IST day", reconcileRunTime("2026-03-02T20:00:00Z"), "Mar 3, 2026, 1:30 AM IST");
check("null / unparseable → null", [reconcileRunTime(null), reconcileRunTime("not a date")], [null, null]);

// 2b. A naive stamp (no Z / offset) is UTC, whatever the browser zone. Run under
// TZ=UTC, TZ=Asia/Kolkata and TZ=America/New_York; each must give the same IST time.
const ZONE = Intl.DateTimeFormat().resolvedOptions().timeZone;
const NAIVE = "2026-03-02T11:00:00";
check(`[${ZONE}] naive stamp read as UTC`, reconcileRunTime(NAIVE), WHEN);
check(`[${ZONE}] naive stamp with fraction / space separator read as UTC`,
    [reconcileRunTime("2026-03-02T11:00:00.123456"), reconcileRunTime("2026-03-02 11:00:00")], [WHEN, WHEN]);
check(`[${ZONE}] parse normalises a naive stamp to Z`, parseLastReconcile({at: NAIVE, checked: true, reason: null})?.at, `${NAIVE}Z`);
check(`[${ZONE}] naive checked stamp in the rail line`, reconcileStatusText(parseLastReconcile({at: NAIVE, checked: true, reason: null})), `Last checked ${WHEN}.`);
check(`[${ZONE}] explicit offsets are kept as sent`,
    [asUtcStamp(AT), asUtcStamp("2026-03-02T16:30:00+05:30"), asUtcStamp("2026-03-02T06:00:00-0500"), asUtcStamp("2026-03-02T11:00:00z")],
    [AT, "2026-03-02T16:30:00+05:30", "2026-03-02T06:00:00-0500", "2026-03-02T11:00:00z"]);
check(`[${ZONE}] +05:30 / -05:00 stamps give the same IST time`,
    [reconcileRunTime("2026-03-02T16:30:00+05:30"), reconcileRunTime("2026-03-02T06:00:00-05:00")], [WHEN, WHEN]);
check(`[${ZONE}] date-only / non-date strings left alone`, [asUtcStamp("2026-03-02"), asUtcStamp("not a date")], ["2026-03-02", "not a date"]);

// 3. Empty-state wording.
check("unknown keeps today's text exactly", reconcileEmptyText(null), NO_DELTAS_TEXT);
check("checked: no deltas + last run time", reconcileEmptyText(parseLastReconcile({at: AT, checked: true, reason: null})), `${NO_DELTAS_TEXT} Last checked ${WHEN}.`);
check("checked without a stamp: today's text", reconcileEmptyText(parseLastReconcile({at: null, checked: true, reason: null})), NO_DELTAS_TEXT);
check("no_kite_user → Kite not connected", reconcileEmptyText(skipped("no_kite_user")), `Not checked: the last daily run on ${WHEN} was skipped (Kite not connected).`);
check("token_expired → Kite not connected", reconcileEmptyText(skipped("token_expired")), `Not checked: the last daily run on ${WHEN} was skipped (Kite not connected).`);
check("token_rejected → reconnect", reconcileEmptyText(skipped("token_rejected")), `Not checked: the last daily run on ${WHEN} was skipped (Kite rejected the saved login, reconnect).`);
check("kite_unavailable → generic", reconcileEmptyText(skipped("kite_unavailable")), `Not checked: the last daily run on ${WHEN} was skipped (Kite was unavailable).`);
check("unknown future code → generic, never 'no deltas'", reconcileEmptyText(skipped("something_new")), `Not checked: the last daily run on ${WHEN} was skipped (Kite was unavailable).`);
check("run_failed → the run failed", reconcileEmptyText(skipped("run_failed")), `Not checked: the last daily run on ${WHEN} failed.`);
check("never_run → has not run yet", reconcileEmptyText(skipped("never_run", null)), "Not checked: daily reconcile has not run yet.");
check("skipped without a stamp still says not checked", reconcileEmptyText(skipped("token_expired", null)), "Not checked: the last daily run was skipped (Kite not connected).");
const REASONS = ["never_run", "no_kite_user", "token_expired", "token_rejected", "kite_unavailable", "run_failed", null];
check("no not-checked state ever claims 'found no deltas'",
    REASONS.flatMap((r) => [AT, null].map((at) => reconcileEmptyText(skipped(r, at)))).filter((t) => t.includes("no deltas")), []);

// 4. Rail status line + tag.
check("rail line: unknown → nothing (today's rail)", reconcileStatusText(null), null);
check("rail line: checked → last checked time", reconcileStatusText(parseLastReconcile({at: AT, checked: true, reason: null})), `Last checked ${WHEN}.`);
check("rail tag: not checked only when known unchecked", [reconcileNotChecked(null), reconcileNotChecked(skipped("token_expired")), reconcileNotChecked(parseLastReconcile({at: AT, checked: true, reason: null}))], [false, true, false]);

// 5. Wiring (source pins).
const rail = readFileSync("src/components/MSNHome/StocksRail.tsx", "utf8");
const dialog = readFileSync("src/components/ReconciliationDialog/ReconciliationDialog.tsx", "utf8");
check("rail reads the field null-safely and clears it on a failed load",
    rail.includes("setLastReconcile(parseLastReconcile(res?.last_reconcile));") && /setIssueCount\(null\);\s*setLastReconcile\(null\);/.test(rail), true);
check("rail tag: 'All matched' only when not known-unchecked",
    rail.includes('{issueCount > 0 ? `${issueCount} open` : reconcileNotChecked(lastReconcile) ? "Not checked" : "All matched"}'), true);
check("rail shows the status line", rail.includes("<span className={style.muted}>{reconcileStatusText(lastReconcile)}</span>"), true);
check("dialog reads the field and the open empty state uses it",
    dialog.includes("setLastReconcile(parseLastReconcile(res?.last_reconcile));") && dialog.includes("? reconcileEmptyText(lastReconcile)"), true);
check("dialog has no hard-coded 'found no deltas' left", dialog.includes("found no deltas"), false);

if (failures > 0) {
    console.log(`\n${failures} lastReconcile check(s) FAILED`);
    process.exit(1);
}
console.log("\nAll lastReconcile checks passed");
