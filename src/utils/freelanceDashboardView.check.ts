// Checks for utils/freelanceDashboardView.ts (ak-35q5). No test runner; run:
//   npx esbuild src/utils/freelanceDashboardView.check.ts --bundle --platform=node \
//     --format=esm --outfile=node_modules/.cache/freelanceDashboardView.check.mjs \
//     && node node_modules/.cache/freelanceDashboardView.check.mjs
// Names/amounts are synthetic.
import {
    clientShares,
    dayLabel,
    fyBounds,
    initials,
    invoiceStatusPill,
    invoicesInRange,
    longMonthYearLabel,
    monthBars,
    monthYearLabel,
    pctLabel,
    rangeExceedsData,
    rangeForPreset,
    rangeLabel,
    shareOfPaid,
    statusPill,
    homeInvoiceBadge,
} from "./freelanceDashboardView.ts";

let failures = 0;
const check = (label: string, actual: unknown, expected: unknown): void => {
    if (JSON.stringify(actual) === JSON.stringify(expected)) {
        console.log(`ok   ${label}`);
        return;
    }
    failures += 1;
    console.log(`FAIL ${label}: got ${JSON.stringify(actual)}, want ${JSON.stringify(expected)}`);
};

const nov24 = new Date(2026, 10, 24, 12, 0);
const feb10 = new Date(2027, 1, 10, 12, 0);
// ── presets (Indian FY, never past today) ──
check("This FY → 1 Apr → today", rangeForPreset("currentFY", nov24), {start: "2026-04-01", end: "2026-11-24"});
check("This FY in Feb → previous calendar year's Apr", rangeForPreset("currentFY", feb10), {start: "2026-04-01", end: "2027-02-10"});
check("Prev FY → full year", rangeForPreset("previousFY", nov24), {start: "2025-04-01", end: "2026-03-31"});
check("This month", rangeForPreset("thisMonth", nov24), {start: "2026-11-01", end: "2026-11-24"});
check("3 months", rangeForPreset("last3Months", nov24), {start: "2026-08-01", end: "2026-11-24"});
check("All time → no bounds", rangeForPreset("allTime", nov24), null);
check("Custom → caller keeps its dates", rangeForPreset("custom", nov24), null);
check("FY bounds in March belong to the previous FY", fyBounds(new Date(2027, 2, 31)).start.getFullYear(), 2026);

// ── labels (no TZ shift on YYYY-MM-DD) ──
check("day label", dayLabel("2026-04-01"), "1 Apr 2026");
check("range label", rangeLabel("2026-04-01", "2026-11-24"), "1 Apr 2026 – 24 Nov 2026");
check("range label, missing end → ''", rangeLabel("2026-04-01", ""), "");
check("table date", monthYearLabel("2026-09-15"), "Sep 2026");
check("table date, bad → raw", monthYearLabel("soon"), "soon");
check("table date, empty → —", monthYearLabel(""), "—");
check("issued label", longMonthYearLabel("2026-09-03"), "September 2026");
check("issued label, bad → null", longMonthYearLabel("2026-13-01"), null);

// ── bars: one per month across the range; missing month = gap, never 0 ──
const pts = [{month: "2026-04", earnings: 100}, {month: "2026-06", earnings: 400}, {month: "2026-07", earnings: 0}];
const b = monthBars(pts, "2026-04-01", "2026-08-31");
check("bar months span the range", b.map((x) => x.month), ["2026-04", "2026-05", "2026-06", "2026-07", "2026-08"]);
check("missing months are null (gap), zero stays 0", b.map((x) => x.value), [100, null, 400, 0, null]);
check("heights relative to the tallest", b.map((x) => x.heightPct), [25, 0, 100, 0, 0]);
check("short labels within a year", b.map((x) => x.label), ["Apr", "May", "Jun", "Jul", "Aug"]);
check("all-time span = first..last data month", monthBars(pts).map((x) => x.month), ["2026-04", "2026-05", "2026-06", "2026-07"]);
check("no data, no range → no bars", monthBars([]), []);
check("bad bounds (end < start) → no bars", monthBars(pts, "2026-08-01", "2026-04-30"), []);
const long = monthBars([{month: "2024-01", earnings: 1}, {month: "2025-12", earnings: 2}]);
check("24 months crossing years: year-suffixed labels", long[0].label, "Jan '24");
check("24 months: every other label shown", long.filter((x) => x.showLabel).length, 12);
check("all-negative/zero data → heights 0 (no NaN)", monthBars([{month: "2026-04", earnings: 0}]).map((x) => x.heightPct), [0]);

// ── client shares ──
const cs = clientShares([{client: "A", earnings: 300}, {client: "B", earnings: 600}, {client: "C", earnings: 100}, {client: "Z", earnings: 0}]);
check("positive earners only, largest first", cs.map((c) => c.name), ["B", "A", "C"]);
check("pct of total", cs.map((c) => Math.round(c.pct)), [60, 30, 10]);
check("bar width relative to the top client", cs.map((c) => Math.round(c.widthPct)), [100, 50, 17]);
check("null list → []", clientShares(null), []);
check("pct label rounds", pctLabel(29.6), "30%");
check("tiny non-zero share → <1%", pctLabel(0.3), "<1%");

// ── status pill ──
check("paid pill", statusPill("paid"), {tone: "paid", label: "PAID"});
check("overdue pill", statusPill("overdue"), {tone: "overdue", label: "OVERDUE"});
check("anything else → pending", statusPill("sent"), {tone: "pending", label: "PENDING"});

// ── export range (ak-mm8r) ──
const invs = [{issueDate: "2026-03-31"}, {issueDate: "2026-04-01"}, {issueDate: "2026-11-24T10:00:00"}, {issueDate: ""}, {issueDate: "2026-11-25"}];
check("export: inclusive bounds, TZ-immune, blanks dropped",
    invoicesInRange(invs, "2026-04-01", "2026-11-24").map((i) => i.issueDate), ["2026-04-01", "2026-11-24T10:00:00"]);

// ── customers (ak-mm8r) ──
check("share of paid", Math.round(shareOfPaid(300, 1000) ?? -1), 30);
check("share: unknown total → null", shareOfPaid(300, null), null);
check("share: zero total → null (never ÷0)", shareOfPaid(0, 0), null);
check("share: clamps at 100", shareOfPaid(1200, 1000), 100);
check("share: negative earnings → null", shareOfPaid(-5, 1000), null);
check("initials: two words", initials("Movo AI, Inc."), "MA");
check("initials: one word", initials("SoulTalk"), "S");
check("initials: punctuation only → ?", initials("—"), "?");
check("initials: empty → ?", initials(""), "?");

check("invoice pill: partially_paid → PARTIAL", invoiceStatusPill("partially_paid"), {tone: "partial", label: "PARTIAL"});
check("invoice pill: sent", invoiceStatusPill("sent").label, "SENT");
check("invoice pill: missing → DRAFT", invoiceStatusPill(undefined), {tone: "draft", label: "DRAFT"});
check("invoice pill: unknown keeps its name, draft tone", invoiceStatusPill("void"), {tone: "draft", label: "VOID"});

// ── 12-month coverage warning ──
check("This FY (Apr 2026, now Dec 2026) is covered", rangeExceedsData("2026-04-01", new Date(2026, 11, 4)), false);
check("Prev FY (Apr 2025, now Dec 2026) exceeds 12 months", rangeExceedsData("2025-04-01", new Date(2026, 11, 4)), true);
check("exactly 12 months back (Jan 2026) is covered", rangeExceedsData("2026-01-01", new Date(2026, 11, 4)), false);
check("13 months back (Dec 2025) exceeds", rangeExceedsData("2025-12-01", new Date(2026, 11, 4)), true);
check("empty start (All time) → false", rangeExceedsData("", new Date(2026, 11, 4)), false);

// ak-alg5 H11: Home badge per invoice status.
const C = {gain: "G", loss: "L", warn: "W", neutral: "N"};
check("H11 paid", homeInvoiceBadge("paid", C), {label: "PAID", color: "G"});
check("H11 overdue", homeInvoiceBadge("overdue", C), {label: "OVERDUE", color: "L"});
check("H11 draft is DRAFT, not PENDING", homeInvoiceBadge("draft", C), {label: "DRAFT", color: "N"});
check("H11 partially_paid is PARTIAL, not PENDING", homeInvoiceBadge("partially_paid", C), {label: "PARTIAL", color: "W"});
check("H11 sent", homeInvoiceBadge("sent", C), {label: "SENT", color: "W"});
check("H11 legacy pending", homeInvoiceBadge("pending", C), {label: "PENDING", color: "W"});

if (failures > 0) {
    console.log(`\n${failures} freelanceDashboardView check(s) FAILED`);
    process.exit(1);
}
console.log("\nAll freelanceDashboardView checks passed");
