// Checks for utils/netWorthView.ts (ak-glom / BE ak-lg69). No test runner:
//   npx esbuild src/utils/netWorthView.check.ts --bundle --platform=node --format=esm \
//     --outfile=node_modules/.cache/netWorthView.check.mjs && node node_modules/.cache/netWorthView.check.mjs
import {excludedNotes, excludedReasonText, netWorthView, reviewItemsView} from "./netWorthView.ts";
import {NET_FLOW_HINT, netFlowLabel, netFlowPeriod} from "./netFlowLabel.ts";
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

if (failures > 0) {
    console.log(`\n${failures} netWorthView check(s) FAILED`);
    process.exit(1);
}
console.log("\nAll netWorthView checks passed");
