// Checks for utils/accountGroups.ts (ak-ops3). No test runner:
//   npx esbuild src/utils/accountGroups.check.ts --bundle --platform=node --format=esm \
//     --outfile=node_modules/.cache/accountGroups.check.mjs && node node_modules/.cache/accountGroups.check.mjs
import {accountStatusText, amountView, balanceReasonText, groupAccounts, isApproxRow, isConvertedForex, isExcluded, newerUnverifiedText} from "./accountGroups.ts";
import type {AccountBalance} from "./interfaces.ts";

let failures = 0;
const check = (label: string, actual: unknown, expected: unknown): void => {
    if (JSON.stringify(actual) === JSON.stringify(expected)) {
        console.log(`ok   ${label}`);
        return;
    }
    failures += 1;
    console.log(`FAIL ${label}: got ${JSON.stringify(actual)}, want ${JSON.stringify(expected)}`);
};

const acct = (o: Partial<AccountBalance> & {account_id: number}): AccountBalance => ({
    institution: "BOI", kind: "savings", label: null, parent_account_id: null, is_liability: false,
    balance: null, as_of: null, basis: null, check: null, ...o,
});

const sb = acct({account_id: 1, label: "BOI SB", balance: 10000.1, as_of: "2026-10-31", basis: "statement_closing"});
const dep = acct({account_id: 7, kind: "deposit", label: "BOI Sweep Deposits", parent_account_id: 1, as_of: "2026-10-31",
    balance: 250000.2, basis: "derived_sweeps", check: {period_end: "2026-10-31", ok: true, printed_closing: 250000.2}});
const hdfc = acct({account_id: 2, institution: "HDFC_DEBIT", label: "HDFC", balance: 5000, as_of: "2026-11-30"});
const card = acct({account_id: 3, kind: "credit_card", label: "Regalia", is_liability: true, balance: 12000, as_of: "2026-11-15"});

const g = groupAccounts({accounts: [sb, hdfc, card, dep], total_balance: 265000.3, total_liabilities: 12000});
check("deposit nests under its savings parent", g.assets.map((x) => [x.account.account_id, x.children.map((c) => c.account_id)]), [[1, [7]], [2, []]]);
check("BOI subtotal = SB + deposits, exact in paise (10000.10 + 250000.20)", g.assets[0].subtotal, 260000.3);
check("subtotal carries the shared as_of", [g.assets[0].subtotalAsOf, g.assets[0].subtotalIssue], ["2026-10-31", null]);
check("no subtotal for a group without children", g.assets[1].subtotal, null);
check("liabilities apart, never in assets", [g.liabilities.map((a) => a.account_id), g.assets.some((x) => x.account.is_liability)], [[3], false]);
check("complete total is the BE's, verbatim", g.total, {value: 265000.3, complete: true, known: 3, count: 3, asOf: null});
check("complete total owed verbatim", g.owed, {value: 12000, complete: true, known: 1, count: 1, asOf: null});
check("BE as_of shown on a complete total",
    groupAccounts({accounts: [sb, dep], total_balance: 260000.3, total_liabilities: 0, total_complete: true, as_of: "2026-10-31"}).total.asOf, "2026-10-31");
check("no mismatch when the check is ok", g.mismatches.length, 0);

const bad = groupAccounts({accounts: [sb, {...dep, check: {period_end: "2026-10-31", ok: false, printed_closing: 249000}}],
    total_balance: 260000.3, total_liabilities: 0});
check("check.ok=false surfaces as a mismatch", bad.mismatches.map((a) => a.account_id), [7]);

const unknown = groupAccounts({accounts: [{...sb, balance: null}, dep], total_balance: 250000.2, total_liabilities: 0});
check("unknown parent balance → subtotal null, never a partial sum",
    [unknown.assets[0].subtotal, unknown.assets[0].subtotalIssue], [null, "unknown_balance"]);
// Review M1: the BE sums only known balances, so a null row makes its total partial.
check("an unknown asset balance → total incomplete, value withheld (BE without the flag)",
    unknown.total, {value: null, complete: false, known: 1, count: 2, asOf: null});
check("BE total_balance=null → incomplete (2bdc6b5 contract)",
    groupAccounts({accounts: [sb, dep], total_balance: null, total_liabilities: 0}).total, {value: null, complete: false, known: 2, count: 2, asOf: null});
const cardUnknown = groupAccounts({accounts: [sb, dep, {...card, balance: null}], total_balance: 260000.3, total_liabilities: null,
    total_complete: false, as_of: "2026-10-31"});
check("unknown card → total owed incomplete (total_liabilities null)",
    cardUnknown.owed, {value: null, complete: false, known: 0, count: 1, asOf: null});
check("…but the bank total stays complete: total_complete (both sets) is not applied per total",
    [cardUnknown.total.complete, cardUnknown.total.value], [true, 260000.3]);
check("no accounts → complete zero-count total when the BE says 0",
    groupAccounts({accounts: [], total_balance: 0, total_liabilities: 0}).total, {value: 0, complete: true, known: 0, count: 0, asOf: null});
// Review m1: never add two different days.
const stale = groupAccounts({accounts: [sb, {...dep, as_of: "2026-12-11"}], total_balance: 260000.3, total_liabilities: 0});
check("members' as_of differ → subtotal null, issue dates_differ",
    [stale.assets[0].subtotal, stale.assets[0].subtotalAsOf, stale.assets[0].subtotalIssue], [null, null, "dates_differ"]);
check("a member without as_of → dates_differ (can't confirm the same day)",
    groupAccounts({accounts: [sb, {...dep, as_of: null}], total_balance: 1, total_liabilities: 0}).assets[0].subtotalIssue, "dates_differ");

const orphan = groupAccounts({accounts: [dep], total_balance: 250000.2, total_liabilities: 0});
check("child whose parent isn't listed stays top-level", orphan.assets.map((x) => x.account.account_id), [7]);

const selfParent = groupAccounts({accounts: [{...sb, parent_account_id: 1}], total_balance: 1, total_liabilities: 0});
check("self-parented account is not dropped", selfParent.assets.length, 1);

const grandchild = acct({account_id: 9, kind: "deposit", label: "Nested", parent_account_id: 7, balance: 1});
const gc = groupAccounts({accounts: [sb, dep, grandchild], total_balance: 1, total_liabilities: 0});
check("grandchild is never hidden (shown top-level)",
    [gc.assets.map((x) => x.account.account_id), gc.assets.flatMap((x) => x.children.map((c) => c.account_id))], [[1, 9], [7]]);
check("every asset appears exactly once",
    gc.assets.length + gc.assets.reduce((n, x) => n + x.children.length, 0), 3);

check("null / malformed response → empty, totals null",
    [groupAccounts(null).assets.length, groupAccounts(null).total.value, groupAccounts({accounts: null as unknown as AccountBalance[], total_balance: null, total_liabilities: null}).liabilities.length],
    [0, null, 0]);

// ── ak-r4p7 (BE ak-lbze2) ───────────────────────────────────────────────────
const fmtDay = (iso: string | null) => (iso ? iso : null);
// (1) never_used: 0, no date; doesn't break a group's shared date.
const nu = acct({account_id: 31, parent_account_id: 30, label: "Sweep (never used)", balance: 0, as_of: null, basis: "never_used"});
const sb2 = acct({account_id: 30, label: "SB", balance: 5000, as_of: "2026-11-30", basis: "statement_closing"});
const g2 = groupAccounts({accounts: [sb2, nu], total_balance: 5000, total_liabilities: 0, as_of: "2026-11-30"});
check("never_used child keeps the group subtotal + its date", [g2.assets[0].subtotal, g2.assets[0].subtotalAsOf, g2.assets[0].subtotalIssue], [5000, "2026-11-30", null]);
check("never_used row text", accountStatusText(nu, fmtDay), "never used");
check("never_used counts as known in the total", [g2.total.complete, g2.total.known, g2.total.count], [true, 2, 2]);

// (2) liabilities are amounts owed; below zero = in credit.
check("loan owed (positive) shows as-is", amountView(48000, true), {value: 48000, suffix: "", unknown: false, prefix: ""});
check("card in credit → magnitude + ' in credit'", amountView(-1200.5, true), {value: 1200.5, suffix: " in credit", unknown: false, prefix: ""});
check("an overdrawn ASSET stays signed", amountView(-50, false).value, -50);
check("unknown → unknown", amountView(null, true).unknown, true);

// (3) null balance → the BE reason.
check("reasons", ["no_statement", "no_total_due", "no_balance", "unexpected_sign", "no_convention", "non_inr", undefined].map(balanceReasonText),
    ["No statement yet", "Statement has no total due", "No balance on the statement", "Balance sign looks wrong", "Sign convention unknown", "Not in INR", "Balance unknown"]);
// ak-kcfd: an account with only unverified statements comes with a null balance and this reason.
check("unverified_statement reason", balanceReasonText("unverified_statement"), "Statement not verified yet");
check("unverified-only row: not known, reason shown", [
    groupAccounts({accounts: [acct({account_id: 60, balance: null, reason: "unverified_statement", verified: false, unverified_balance: -500})], total_balance: null, total_liabilities: 0, total_complete: false}).total.known,
    accountStatusText(acct({account_id: 60, balance: null, reason: "unverified_statement", verified: false}), fmtDay),
], [0, "Statement not verified yet"]);
// ak-kcfd c2: a skipped newer unverified statement → one line with its date only.
check("newer unverified statement line (date only, never the figure)", [
    newerUnverifiedText(acct({account_id: 61, balance: 1000, newer_unverified_as_of: "2026-12-12", unverified_balance: -999, unverified_currency: "INR"}), fmtDay),
    newerUnverifiedText(acct({account_id: 62, balance: 1000}), fmtDay),
    newerUnverifiedText(acct({account_id: 63, balance: 1000, newer_unverified_as_of: null}), fmtDay),
    newerUnverifiedText(acct({account_id: 64, balance: 1000, newer_unverified_as_of: "  "}), fmtDay),
    /999/.test(newerUnverifiedText(acct({account_id: 65, balance: 1000, newer_unverified_as_of: "2026-12-12", unverified_balance: -999}), fmtDay) ?? ""),
], [`Newer statement (to ${fmtDay("2026-12-12")}) not verified yet`, null, null, null, false]);
check("row with a reason shows it", accountStatusText(acct({account_id: 40, is_liability: true, kind: "credit_card", balance: null, reason: "no_total_due"}), fmtDay), "Statement has no total due");
check("card total due wording", accountStatusText(acct({account_id: 41, is_liability: true, kind: "credit_card", balance: 900, as_of: "2026-11-20", basis: "card_total_due"}), fmtDay), "total due · statement 2026-11-20");

// (4) excluded forex card: listed, never counted.
const ex = acct({account_id: 50, kind: "forex_card", label: "Regalia (forex)", balance: null, excluded_reason: "no_statement"});
const g3 = groupAccounts({accounts: [sb2, ex], total_balance: 5000, total_liabilities: 0, as_of: "2026-11-30"});
check("excluded detected", isExcluded(ex), true);
check("excluded row doesn't make the total partial", [g3.total.complete, g3.total.value, g3.total.known, g3.total.count], [true, 5000, 1, 1]);
check("excluded row text", accountStatusText(ex, fmtDay), "excluded: no statement");
const exChild = acct({account_id: 51, parent_account_id: 30, balance: null, excluded_reason: "non_inr_no_rate"});
const g4 = groupAccounts({accounts: [sb2, exChild], total_balance: 5000, total_liabilities: 0, as_of: "2026-11-30"});
check("excluded child is not summed into a group subtotal", [g4.assets[0].subtotal, g4.assets[0].subtotalIssue], [5000, null]);

// Converted forex row: INR at today's rate → "≈", native in the subtitle.
const fx = acct({account_id: 60, kind: "forex_card", label: "Forex", balance: 41250, as_of: "2026-11-30", native_balance: 500, native_currency: "USD", fx_rate: 82.5, fx_rate_source: "exchangerate-api-v6:live"});
check("converted forex detected", [isConvertedForex(fx), isConvertedForex(sb2)], [true, false]);
check("forex subtitle: native at today's rate", accountStatusText(fx, fmtDay), "USD 500.00 at today's rate");
check("forex amount gets ≈", amountView(fx.balance, false, true).prefix, "≈ ");
// Review MJ1: hide amounts must not leak the native amount via the subtitle.
check("forex subtitle hidden: no native number", accountStatusText(fx, fmtDay, true), "USD · at today's rate");
check("hidden subtitle has no digits", /\d/.test(accountStatusText(fx, fmtDay, true)), false);
check("non-forex subtitle unchanged when hidden", accountStatusText(nu, fmtDay, true), "never used");
check("converted forex row is ≈", isApproxRow(fx), true);
check("excluded row WITH a balance is ≈", isApproxRow(acct({account_id: 60, balance: 1000, excluded_reason: "no_statement"})), true);
check("excluded row without a balance: no ≈", isApproxRow(acct({account_id: 61, balance: null, excluded_reason: "no_statement"})), false);
check("plain INR row: no ≈", isApproxRow(acct({account_id: 62, balance: 1000})), false);

if (failures > 0) {
    console.log(`\n${failures} accountGroups check(s) FAILED`);
    process.exit(1);
}
console.log("\nAll accountGroups checks passed");
