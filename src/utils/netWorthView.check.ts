// Checks for utils/netWorthView.ts (ak-glom / BE ak-lg69). No test runner:
//   npx esbuild src/utils/netWorthView.check.ts --bundle --platform=node --format=esm \
//     --outfile=node_modules/.cache/netWorthView.check.mjs && node node_modules/.cache/netWorthView.check.mjs
import {BASIS_TEXT, excludedNotes, excludedReasonText, netWorthView, readHeadline, reviewItemsView} from "./netWorthView.ts";
import {NET_FLOW_HINT, netFlowLabel, netFlowPeriod, periodLabel, thisMonthFilter} from "./netFlowLabel.ts";
import {balanceText, moneyInAccountsView} from "./moneyInAccounts.ts";
import {readUserSettings, settingsSaveError} from "./userSettings.ts";
import type {AccountBalance, AccountBalancesResponse} from "./interfaces.ts";
import type {NetWorthResponse} from "./interfaces.ts";

let failures = 0;
const check = (label: string, actual: unknown, expected: unknown): void => {
    if (JSON.stringify(actual) === JSON.stringify(expected)) {
        console.log(`ok   ${label}`);
        return;
    }
    failures += 1;
    console.log(`FAIL ${label}: got ${JSON.stringify(actual)}, want ${JSON.stringify(expected)}`);
};

const full: NetWorthResponse = {
    currency: "INR", net_worth: 1250000.5, complete: true, oldest_as_of: "2026-11-30",
    accounts: {total: 300000.25, complete: true, as_of: "2026-11-30", count: 3, missing: 0},
    liabilities: {total: 50000, complete: true, as_of: "2026-11-15", count: 1, missing: 0},
    investments: {total: 1000000.25, complete: true, as_of: "2026-12-12", unpriced_types: [], fo_pnl_excluded: true, count: 6, missing: 0},
};

const v = netWorthView(full)!;
check("complete → BE net_worth verbatim (no FE arithmetic)", [v.netWorth, v.asOf], [1250000.5, "2026-11-30"]);
check("complete → parts shown", v.parts.map((p) => p.value), [300000.25, 1000000.25, 50000]);
check("complete → nothing missing", v.missing, []);

const unpriced = netWorthView({...full, net_worth: null, complete: false, oldest_as_of: null,
    investments: {...full.investments, total: null, complete: false, unpriced_types: ["Gold", "PF"]}})!;
check("unpriced investments → headline —", unpriced.netWorth, null);
check("…and says which types", unpriced.missing, ["Gold, PPF unpriced"]);
check("…other parts still shown", [unpriced.parts[0].value, unpriced.parts[1].value, unpriced.parts[2].value], [300000.25, null, 50000]);

check("v1.1: unpriced count without names → counted reason",
    netWorthView({...full, net_worth: null, complete: false,
        investments: {...full.investments, total: null, complete: false, unpriced_types: [], missing: 2}})!.missing,
    ["2 asset types unpriced"]);

const noBal = netWorthView({...full, net_worth: null, complete: false, oldest_as_of: null,
    accounts: {...full.accounts, total: null, complete: false, missing: 2},
    liabilities: {...full.liabilities, total: null, complete: false, missing: 1}})!;
check("missing balances counted per part (no reasons → no_balance)",
    noBal.missing, ["2 accounts without a balance", "1 card / loan without a balance"]);

// ── v1.2 ──
check("v1.2 reasons → plain words",
    netWorthView({...full, net_worth: null, complete: false, oldest_as_of: null,
        liabilities: {...full.liabilities, total: null, complete: false, missing: 1, reasons: ["no_statement"]},
        accounts: {...full.accounts, total: null, complete: false, missing: 1, reasons: ["no_balance", "non_inr"]}})!.missing,
    ["1 account without a balance", "1 account not in INR", "1 card / loan without a statement yet"]);
check("ak-kcfd: unverified_statement → plain words",
    netWorthView({...full, net_worth: null, complete: false, oldest_as_of: null,
        accounts: {...full.accounts, total: null, complete: false, missing: 1, reasons: ["unverified_statement"]}})!.missing,
    ["1 account with only unverified statements"]);
const credit = netWorthView({...full, net_worth: 1300000.5, liabilities: {total: -50000, complete: true, as_of: "2026-11-15", count: 1, missing: 0}})!;
check("negative owed → 'In credit ₹X', a magnitude, never 'Owed −₹X'", [credit.parts[2].label, credit.parts[2].value], ["In credit (cards)", 50000]);
check("card statement date shown next to Owed (m3: ledger format)", v.parts[2].note, "1 account · statement Sun, Nov 15, 2026");
check("m2: hidden → neutral label, no Owed / In credit",
    [netWorthView(full, {hidden: true})!.parts[2].label, netWorthView({...full, liabilities: {...full.liabilities, total: -5}}, {hidden: true})!.parts[2].label],
    ["Cards & loans", "Cards & loans"]);
check("stale prices flagged with their date",
    netWorthView({...full, investments: {...full.investments, stale: true, as_of: "2026-12-10"}})!.parts[1].note,
    "prices as of Thu, Dec 10, 2026 (stale) · F&O P&L not included");

const lying = netWorthView({...full, complete: true, net_worth: 999,
    investments: {...full.investments, total: null, complete: false, unpriced_types: ["Gold"]}})!;
check("BE says complete but a part is unknown → not trusted, headline —", [lying.netWorth, lying.asOf], [null, null]);

check("complete=false with a number → never shown", netWorthView({...full, complete: false})!.netWorth, null);
check("non-finite net worth → —", netWorthView({...full, net_worth: Number.NaN})!.netWorth, null);
check("negative net worth shown as is", netWorthView({...full, net_worth: -4200})!.netWorth, -4200);
check("no liabilities → total 0, note 'none'", netWorthView({...full, liabilities: {total: 0, complete: true, as_of: null, count: 0, missing: 0}})!.parts[2], {key: "liabilities", label: "Owed (cards, loans)", value: 0, note: "none"});
check("malformed / null → null", [netWorthView(null), netWorthView({} as NetWorthResponse)], [null, null]);

const failed = reviewItemsView({items: [
    {key: "transfer_pairs_suggested", count: 2, unit: "pairs"},
    {key: "statements_mismatched", count: null, unit: "statements"},
], total: 2, complete: false})!;
check("v1.2: a failed count shows as '—' and marks the hub incomplete",
    [failed.items.map((i) => i.count), failed.total, failed.complete], [[2, null], 2, false]);
check("m5: links go to the specific screens",
    failed.items.map((i) => i.href), ["/transactions?review=transfers", "/transactions?statements=attention"]);

const r = reviewItemsView({items: [
    {key: "transfer_pairs_suggested", count: 3, unit: "pairs"},
    {key: "statement_emails_needing_attention", count: 1, unit: "emails"},
    {key: "untagged_spends_30d", count: 0, unit: "transactions"},
    {key: "something_new", count: 2, unit: "things"},
], total: 6})!;
check("zero counts hidden; singular/plural labels", r.items.map((i) => `${i.count} ${i.label}`),
    ["3 transfer pairs to confirm", "1 statement email needs attention", "2 something new"]);
check("hub total = sum shown", r.total, 6);
check("malformed review response → null", reviewItemsView({} as never), null);
check("non-integer counts dropped", reviewItemsView({items: [{key: "x", count: 1.5, unit: "u"}], total: 1})!.items.length, 0);

// ── ak-r4p7 (BE ak-lbze2): excluded forex accounts ──────────────────────────
const withEx = netWorthView({...full, accounts: {...full.accounts, excluded: [{account_id: 9, label: "HDFC Regalia (forex)", reason: "no_statement"}]}} as NetWorthResponse)!;
check("excluded account: net worth still shown (part complete)", withEx.netWorth, 1250000.5);
check("excluded account named in the accounts note", withEx.parts[0].note, "3 accounts · HDFC Regalia (forex) excluded: no statement");
check("excluded reasons", ["no_statement", "no_balance", "non_inr_no_rate", "other"].map(excludedReasonText), ["no statement", "no balance", "no exchange rate", "not counted"]);
check("empty / missing excluded → no note", [excludedNotes([]), excludedNotes(undefined)], [[], []]);
check("no label → 'An account'", excludedNotes([{account_id: 1, label: null, reason: "no_balance"}]), ["An account excluded: no balance"]);

// ── ak-r4p7 / ak-phvh: Transactions net tile is cash flow, not a balance ──
check("period: all time", netFlowPeriod("", ""), "all time");
check("period: range", netFlowPeriod("2026-04-01", "2027-03-31"), "1 Apr 2026 – 31 Mar 2027");
check("period: open ends", [netFlowPeriod("2026-04-01", ""), netFlowPeriod(null, "2026-12-31")], ["since 1 Apr 2026", "until 31 Dec 2026"]);
check("label", netFlowLabel(undefined, undefined), "Net cash flow · all time");
check("hint says it is not a balance or net worth", /not a balance/i.test(NET_FLOW_HINT) && /net worth/i.test(NET_FLOW_HINT), true);


// ── ak-0ziu (BE ak-bfc3): headline + basis ──
const assetsHead = {...full, net_worth_assets: 1300000.5, complete_assets: true, oldest_as_of_assets: "2026-11-30",
    include_liabilities: false, headline: {value: 1300000.5, complete: true, oldest_as_of: "2026-11-30", basis: "assets" as const}};
const hv = netWorthView(assetsHead)!;
check("assets basis: headline value verbatim (not net_worth, no FE sum)", [hv.netWorth, hv.basis, hv.asOf], [1300000.5, "assets", "2026-11-30"]);
check("assets basis: says loans/card dues not subtracted", hv.basisText, "Bank + investments · loans and card dues not subtracted");
check("assets basis: liabilities part marked not subtracted", hv.parts[2].note, "1 account · statement Sun, Nov 15, 2026 · not subtracted");
const afterHead = {...assetsHead, include_liabilities: true, headline: {value: 1250000.5, complete: true, oldest_as_of: "2026-11-15", basis: "after_liabilities" as const}};
const av = netWorthView(afterHead)!;
check("after_liabilities basis: headline + its date", [av.netWorth, av.basis, av.asOf, av.basisText], [1250000.5, "after_liabilities", "2026-11-15", BASIS_TEXT.after_liabilities]);
check("after_liabilities: liabilities note has no 'not subtracted'", av.parts[2].note, "1 account · statement Sun, Nov 15, 2026");
check("older BE (no headline) → net_worth, after liabilities", [v.netWorth, v.basis, v.basisText], [1250000.5, "after_liabilities", "Bank + investments − loans and card dues"]);
// Liabilities never block the assets figure.
const liaUnknown = netWorthView({...assetsHead, net_worth: null, complete: false,
    liabilities: {...full.liabilities, total: null, complete: false, missing: 1, reasons: ["no_total_due"]}})!;
check("assets basis: unknown card due doesn't blank it", [liaUnknown.netWorth, liaUnknown.missing], [1300000.5, []]);
check("…and the card part still says why", liaUnknown.parts[2].note, "1 card / loan without a total due · not subtracted");
const incomplete = netWorthView({...assetsHead, headline: {value: 999, complete: false, oldest_as_of: null, basis: "assets" as const},
    investments: {...full.investments, total: null, complete: false, unpriced_types: ["Gold"]}})!;
check("headline incomplete → — even if a value slipped in (never partial)", incomplete.netWorth, null);
check("assets basis missing lists only accounts/investments", incomplete.missing, ["Gold unpriced"]);
check("defensive: headline complete but a needed part unknown → —",
    netWorthView({...assetsHead, accounts: {...full.accounts, total: null, complete: false, missing: 1}})!.netWorth, null);
check("after_liabilities needs liabilities known",
    netWorthView({...afterHead, liabilities: {...full.liabilities, total: null, complete: false, missing: 1}})!.netWorth, null);
check("readHeadline: bad basis / bad complete → null (older-BE path)",
    [readHeadline({basis: "net", complete: true, value: 1}), readHeadline({basis: "assets", value: 1}), readHeadline(null)], [null, null, null]);
check("readHeadline: non-finite value → null", readHeadline({basis: "assets", complete: true, value: "12", oldest_as_of: ""}),
    {basis: "assets", complete: true, value: null, oldest_as_of: null});

// ── ak-0ziu: user settings ──
check("settings: boolean read", [readUserSettings({include_liabilities: true}), readUserSettings({include_liabilities: false, other: 1})],
    [{include_liabilities: true}, {include_liabilities: false}]);
check("settings: malformed → null (no guessed default)", [readUserSettings({include_liabilities: "true"}), readUserSettings([]), readUserSettings(null), readUserSettings({})], [null, null, null, null]);
check("settings: 400 message shown", settingsSaveError({message: "unknown key: foo"}), "Couldn't save the setting: unknown key: foo");
// BE 42547cf answers {"error": "..."}: 400 fixed text, 503 before the migration.
check("settings: BE 503 'error' text shown", settingsSaveError({error: "Settings can't be saved yet. Please try again later."}),
    "Couldn't save the setting: Settings can't be saved yet. Please try again later.");
check("settings: no message → generic", [settingsSaveError(undefined), settingsSaveError({message: ""})],
    ["Couldn't save the setting. Nothing was changed.", "Couldn't save the setting. Nothing was changed."]);

// ── ak-0ziu: Transactions period + money in accounts ──
check("period: month filter reads as the month", periodLabel("December, 2026", "2026-12-01", "2026-12-31"), "December 2026");
check("period: no month → range / all time", [periodLabel("", "2026-04-01", "2027-03-31"), periodLabel("", "", "")], ["1 Apr 2026 – 31 Mar 2027", "all time"]);
const tm = thisMonthFilter(new Date(2026, 11, 15, 10, 0));
check("this month default (Dec)", [tm.startDate, tm.endDate, tm.month.endsWith(", 2026")], ["2026-12-01", "2026-12-31", true]);
check("this month default (Feb, leap year)", [thisMonthFilter(new Date(2028, 1, 3)).startDate, thisMonthFilter(new Date(2028, 1, 3)).endDate], ["2028-02-01", "2028-02-29"]);
check("this month at 00:30 on the 1st stays that month", thisMonthFilter(new Date(2027, 0, 1, 0, 30)).startDate, "2027-01-01");

const row = (o: Partial<AccountBalance> & {account_id: number}): AccountBalance => ({
    label: `A${o.account_id}`, kind: "savings", is_liability: false, balance: 0, as_of: "2026-12-10", basis: "statement_closing",
    parent_account_id: null, ...o} as AccountBalance);
const fmtDay = (iso: string | null) => iso;
const bal = (o: Partial<AccountBalancesResponse>): AccountBalancesResponse => ({accounts: [], total_balance: null, total_liabilities: null, ...o});
check("money in accounts: BE total verbatim + as of", moneyInAccountsView(bal({
    accounts: [row({account_id: 1, balance: 1000.5}), row({account_id: 2, balance: 2000}), row({account_id: 3, is_liability: true, kind: "credit_card", balance: 900})],
    total_balance: 3000.5, total_liabilities: 900, as_of: "2026-12-10"}), fmtDay),
    {value: 3000.5, note: "as of 2026-12-10", excluded: []});
check("money in accounts: an unknown balance → — with reason, never a partial sum", moneyInAccountsView(bal({
    accounts: [row({account_id: 1, balance: 1000}), row({account_id: 2, balance: null, reason: "no_statement"})],
    total_balance: 1000}), fmtDay),
    {value: null, note: "1 of 2 accounts known · No statement yet", excluded: []});
check("money in accounts: dates differ → total with that note", moneyInAccountsView(bal({
    accounts: [row({account_id: 1, balance: 10}), row({account_id: 2, balance: 20, as_of: "2026-12-01"})], total_balance: 30, as_of: null}), fmtDay)!.note,
    "latest statement of each account (dates differ)");
check("money in accounts: excluded forex named, not counted", moneyInAccountsView(bal({
    accounts: [row({account_id: 1, balance: 10}), row({account_id: 9, balance: null, excluded_reason: "no_statement"})],
    total_balance: 10, as_of: "2026-12-10", excluded: [{account_id: 9, label: "HDFC Regalia (forex)", reason: "no_statement"}]}), fmtDay),
    {value: 10, note: "as of 2026-12-10", excluded: ["HDFC Regalia (forex) excluded: no statement"]});
check("money in accounts: no accounts", moneyInAccountsView(bal({}), fmtDay)!.value, null);
check("money in accounts: malformed → null (tile hidden)", [moneyInAccountsView(null), moneyInAccountsView({} as AccountBalancesResponse)], [null, null]);
check("balance text: no '+', overdrawn '−', unknown '—'",
    [balanceText(1500, (n) => n.toFixed(2)), balanceText(-20, (n) => n.toFixed(2)), balanceText(null, String)], ["₹1500.00", "−₹20.00", "—"]);

// ── ak-1bkb (BE ak-syjw): server AI sign-in expired ──
const ai = reviewItemsView({items: [{key: "ai_sign_in_needed", count: 1, unit: "sign-ins", basis: "new"}], total: 1})!;
check("ai_sign_in_needed: proper label, no link", [ai.items[0].label, ai.items[0].href, ai.total],
    ["AI assistant sign-in expired on the server", null, 1]);
check("ai_sign_in_needed count 0 → hidden", reviewItemsView({items: [{key: "ai_sign_in_needed", count: 0, unit: "sign-ins"}], total: 0})!.items.length, 0);
check("unknown keys still generic with /home", reviewItemsView({items: [{key: "new_thing", count: 2, unit: "u"}], total: 2})!.items[0],
    {key: "new_thing", count: 2, label: "new thing", href: "/home"});

if (failures > 0) {
    console.log(`\n${failures} netWorthView check(s) FAILED`);
    process.exit(1);
}
console.log("\nAll netWorthView checks passed");
