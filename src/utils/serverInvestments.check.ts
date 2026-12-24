// Checks for utils/serverInvestments.ts (ak-52lq, BE contract ak-54l6). No test runner:
//   npx esbuild src/utils/serverInvestments.check.ts --bundle --platform=node --format=esm \
//     --outfile=/tmp/serverInvestments.check.mjs && node /tmp/serverInvestments.check.mjs
// Synthetic values only.
import {
    kiteAppliedText,
    kiteApplyError,
    notUpdatingText,
    portfolioDayChange,
    readDayChange,
    readFreshness,
    readKitePlan,
    readXirr,
    staleSources,
    xirrTitle,
    epgReturnMetric,
} from "./serverInvestments.ts";

let failures = 0;
const check = (label: string, actual: unknown, expected: unknown): void => {
    if (JSON.stringify(actual) === JSON.stringify(expected)) {
        console.log(`ok   ${label}`);
        return;
    }
    failures += 1;
    console.log(`FAIL ${label}: got ${JSON.stringify(actual)}, want ${JSON.stringify(expected)}`);
};

// ── day change ──
check("old BE (no fields) → not present", readDayChange({totalValue: 1, currentValue: 2}).present, false);
check("known", readDayChange({dayChangeAmount: "120.50", dayChangePercent: 1.2, dayChangeKnown: true, dayChangeUnknownCount: 0}),
    {present: true, amount: 120.5, percent: 1.2, known: true, unknownCount: 0});
check("unknown → null, never 0", readDayChange({dayChangeAmount: null, dayChangePercent: null, dayChangeKnown: false, dayChangeUnknownCount: 2}),
    {present: true, amount: null, percent: null, known: false, unknownCount: 2});
check("known:true but null amount → unknown", readDayChange({dayChangeAmount: null, dayChangeKnown: true}).known, false);
check("negative move kept negative", readDayChange({dayChangeAmount: -40, dayChangePercent: -0.4, dayChangeKnown: true}).amount, -40);

const st = {totalValue: 900, currentValue: 1000, dayChangeAmount: 10, dayChangePercent: 1.01, dayChangeKnown: true, dayChangeUnknownCount: 0};
const mf = {totalValue: 450, currentValue: 500, dayChangeAmount: -5, dayChangePercent: -0.99, dayChangeKnown: true, dayChangeUnknownCount: 0};
const nps = {totalValue: 0, currentValue: 0, dayChangeAmount: 0, dayChangePercent: 0, dayChangeKnown: true, dayChangeUnknownCount: 0};
const p = portfolioDayChange([st, mf, nps]);
check("portfolio Σ amount", p.amount, 5);
check("portfolio % = Σ amt / Σ(cv − amt)", p.percent, Math.round((5 / (990 + 505 + 0)) * 10000) / 100);
check("portfolio known", [p.present, p.known, p.unknownAssets], [true, true, 0]);
const pu = portfolioDayChange([st, {...mf, dayChangeAmount: null, dayChangeKnown: false, dayChangeUnknownCount: 1}, nps]);
check("one asset unknown → portfolio unknown (no partial sum)", [pu.amount, pu.known, pu.unknownAssets, pu.unknownCount], [null, false, 1, 1]);
check("one summary from an old BE → not present (caller falls back)", portfolioDayChange([st, {totalValue: 1}, nps]).present, false);
check("empty → not present", portfolioDayChange([]).present, false);
check("unpriced asset (cv null, invested>0) → % unknown, ₹ still summed",
    portfolioDayChange([st, {...mf, currentValue: null}, nps]).percent, null);

// ── XIRR ──
check("old BE → not present", readXirr({net: 1}).present, false);
check("xirr read", readXirr({xirr: "8.12", xirrAsOf: "2026-12-12", cashflowCount: 45, xirrReason: null}),
    {present: true, xirr: 8.12, asOf: "2026-12-12", cashflowCount: 45, reason: null});
check("xirr null + has_sales", readXirr({xirr: null, xirrReason: "has_sales", cashflowCount: 3}).reason, "has_sales");
check("unknown reason → null", readXirr({xirr: null, xirrReason: "weird"}).reason, null);
check("title (value)", xirrTitle(readXirr({xirr: 8, xirrAsOf: "2026-12-12", cashflowCount: 45})),
    "Money-weighted annual return (XIRR) over 45 cash flows, as of 2026-12-12");
check("title (has_sales)", xirrTitle(readXirr({xirr: null, xirrReason: "has_sales"})),
    "XIRR isn't shown: sales are recorded, so the deposit history alone can't give it");

check("epg metric: BE xirr", epgReturnMetric("epf", {xirr: 8.1, cashflowCount: 2, xirrAsOf: "2026-12-12"}, 3).percent, 8.1);
check("epg metric: label XIRR for gold too", epgReturnMetric("gold", {xirr: null, xirrReason: "undefined"}, 3).label, "XIRR");
check("epg metric: BE xirr null → null (—), not the fallback", epgReturnMetric("ppf", {xirr: null, xirrReason: "has_sales"}, 3).percent, null);
check("epg metric: old BE → CAGR fallback", epgReturnMetric("epf", {net: 1}, 3), {label: "CAGR", percent: 3,
    title: "Annualised from the first deposit (treats every deposit as made on day one)"});
check("epg metric: old BE gold → Return", epgReturnMetric("gold", {}, 4).label, "Return");

// Gold reasons (ak-z5md "unpriced"; "valuation_pending" until it deploys).
check("reason unpriced → read", readXirr({xirr: null, xirrReason: "unpriced"}).reason, "unpriced");
check("title (unpriced)", xirrTitle(readXirr({xirr: null, xirrReason: "unpriced"})), "Gold rate unavailable");
check("title (valuation_pending)", xirrTitle(readXirr({xirr: null, xirrReason: "valuation_pending"})),
    "Gold return available after the valuation fix");
check("gold metric with valuation_pending → — + readable tooltip",
    epgReturnMetric("gold", {xirr: null, xirrReason: "valuation_pending"}, 3),
    {label: "XIRR", percent: null, title: "Gold return available after the valuation fix"});

// ── freshness ──
const fresh = readFreshness({asOf: "2026-12-12T08:00:00Z", sources: [
    {key: "GoldRate", label: "Gold rates", asset: "Gold", updatedAt: "2026-12-03T05:00:00Z", stale: true,
        notUpdatingSince: "2026-12-03T05:00:00Z", job: {stopped: false}},
    {key: "WealthDigest", label: "Wealth Digest", asset: null, updatedAt: "2026-11-23T02:00:00Z", stale: true,
        notUpdatingSince: "2026-11-23T02:00:00Z", job: {stopped: true}},
    {key: "MFRate", label: "Mutual fund NAVs", asset: "Mutual_Funds", updatedAt: "2026-12-12T01:00:00Z", stale: false, notUpdatingSince: null},
    {label: "no key"},
]});
check("freshness: bad entries dropped", fresh.length, 3);
check("stale only", staleSources(fresh).map((s) => s.key), ["GoldRate", "WealthDigest"]);
check("stale for one asset", staleSources(fresh, "Gold").map((s) => s.key), ["GoldRate"]);
check("nothing stale for MF", staleSources(fresh, "Mutual_Funds"), []);
check("text (IST date)", notUpdatingText(fresh[0]), "Gold rates: not updating since 3 Dec 2026");
check("text (job stopped)", notUpdatingText(fresh[1]),
    "Wealth Digest: not updating since 23 Nov 2026 (the job has stopped after repeated failures)");
check("garbage → []", [readFreshness(null), readFreshness({sources: "x"})], [[], []]);

// ── Kite preview / apply ──
const SHA = "a".repeat(64);
const plan = readKitePlan({
    changes: [
        {symbol: "ABC", action: "add", before: null, after: {qty: 10, avg: 101.5}},
        {symbol: "XYZ", action: "review", before: {qty: 10, avg: null}, after: {qty: 12, avg: null},
            lotNote: "Kite and your lots differ; nothing is changed automatically."},
        {symbol: "BAD", action: "update"},
    ],
    token: SHA, planSha256: SHA, totalHoldings: 18, expiresInS: null,
});
check("plan: unknown actions dropped", plan.changes.map((c) => c.action), ["add", "review"]);
check("plan: counts", [plan.addCount, plan.reviewCount, plan.totalHoldings], [1, 1, 18]);
check("plan: token", plan.token, SHA);
check("plan: review row keeps qty, avg null", plan.changes[1].before, {qty: 10, avg: null});
check("plan: planSha256 fallback", readKitePlan({planSha256: SHA}).token, SHA);
check("apply 409 plan_changed → fresh plan",
    kiteApplyError({response: {status: 409, data: {error: "plan_changed", preview: {changes: [], token: SHA}}}}).kind, "plan_changed");
check("apply reconnect", kiteApplyError({response: {status: 401, data: {reconnect_required: true}}}).kind, "reconnect");
check("apply 400", kiteApplyError({response: {status: 400, data: {error: "x"}}}),
    {kind: "error", message: "The sync plan was missing. Preview again."});
check("apply network", kiteApplyError(new Error("net")).kind, "error");
// ak-z3w8: review rows split by the BE lists (discrepancies / missingInKite / notInsertable).
const full = readKitePlan({
    changes: [
        {symbol: "ADD1", action: "add", before: null, after: {qty: 5, avg: 10}},
        {symbol: "DIFF1", action: "review", before: {qty: 10, avg: null}, after: {qty: 12, avg: null}},
        {symbol: "GONE1", action: "review", before: {qty: 7, avg: null}, after: {qty: 0, avg: null}},
        {symbol: "NOPX1", action: "review", before: null, after: {qty: 3, avg: null}},
    ],
    discrepancies: [{symbol: "DIFF1", local_quantity: 10, kite_quantity: 12}],
    missingInKite: [{symbol: "GONE1", local_quantity: 7}],
    notInsertable: [{symbol: "NOPX1", quantity: 3, isin: null}],
    token: SHA,
});
check("z3w8: kinds from the BE lists", full.changes.map((c) => c.kind), ["add", "differs", "missing", "unpriced"]);
check("z3w8: counts", [full.addCount, full.reviewCount, full.differsCount, full.missingCount, full.unpricedCount], [1, 3, 1, 1, 1]);
check("z3w8: older BE (no lists) → kinds from row shape",
    readKitePlan({changes: [
        {symbol: "A", action: "review", before: {qty: 1, avg: null}, after: {qty: 2, avg: null}},
        {symbol: "B", action: "review", before: {qty: 4, avg: null}, after: {qty: 0, avg: null}},
        {symbol: "C", action: "review", before: null, after: {qty: 3, avg: null}},
    ]}).changes.map((c) => c.kind), ["differs", "missing", "unpriced"]);
check("z3w8: a BE list wins over the shape (Kite qty 0 but listed as a discrepancy)",
    readKitePlan({changes: [{symbol: "Z", action: "review", before: {qty: 4, avg: null}, after: {qty: 0, avg: null}}],
        discrepancies: [{symbol: "Z"}]}).changes[0].kind, "differs");
check("z3w8: existing plan reader output unchanged for 'add'", plan.changes[0].kind, "add");
check("z3w8: applied text adds what's left (counts only)", [
    kiteAppliedText({inserted: 2, discrepancies: [{symbol: "X", local_quantity: 1, kite_quantity: 2}], missing_in_kite: [{symbol: "Y"}, {symbol: "Z"}]}),
    kiteAppliedText({inserted: 0, discrepancies: [{symbol: "X"}, {symbol: "W"}], missing_in_kite: []}),
    kiteAppliedText({inserted: 1, discrepancies: [], missing_in_kite: [{symbol: "Y"}]}),
], [
    "Added 2 holdings from Kite. 1 differs from Kite and 2 aren't in Kite; review in Stocks.",
    "Nothing new to add from Kite. 2 differ from Kite; review in Stocks.",
    "Added 1 holding from Kite. 1 isn't in Kite; review in Stocks.",
]);
const toast = kiteAppliedText({inserted: 1, discrepancies: [{symbol: "SECRETSYM", local_quantity: 123.5, kite_quantity: 99}], missing_in_kite: []});
check("z3w8: toast carries no symbol or quantity", /SECRETSYM|123|99/.test(toast), false);
check("applied text", [kiteAppliedText({inserted: 2}), kiteAppliedText({inserted: 1}), kiteAppliedText({inserted: 0}), kiteAppliedText({})],
    ["Added 2 holdings from Kite.", "Added 1 holding from Kite.", "Nothing new to add from Kite.", "Kite sync applied."]);

if (failures > 0) {
    console.log(`\n${failures} serverInvestments check(s) FAILED`);
    process.exit(1);
}
console.log("\nAll serverInvestments checks passed");
