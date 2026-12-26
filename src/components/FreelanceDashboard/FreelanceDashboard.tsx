import {useState, useEffect, useMemo, useCallback} from "react";
// ak-hpd3: recharts dropped entirely from this file.
// - AreaChart/Area was already dropped in ak-wnrr (replaced by a hand-
//   drawn gap-aware SVG, `buildEarningsTrendPaths`).
// - PieChart (Client Distribution) → Nocturne CSS-bar list.
// - BarChart "Monthly Paid Earnings (Bar)" removed — duplicate.
// - BarChart "Unpaid by Currency" → CSS-bar list.
// ak-h8ab (FE-17 redesign) piles on:
// - Overdue hero card at page-top with 3 agent-chat-dispatched actions
//   (Draft follow-up email / Mark paid / View invoice).
// - 4-KPI grid promoted — Paid-this-FY gradient hero / Monthly-avg /
//   Avg-invoice / Collection-rate.
// - Recurring card (sample until BE recurring-detector lands).
// - FY-for-CA card with "Prepare PDF" FE-side generation via pdf-lib
//   (ak-cw3d pattern; already a project dep).
// - Recent invoices compact footer "All invoices →".
// ak-35q5 (design pass, Freelance.dc.html › Freelance dashboard): range
// segment without Apply/Clear; red overdue card + "Unpaid Value" card with
// the status bar inside; 5 KPI tiles; bar/line chart toggle; Recent
// invoices + "Manage all"; Client Distribution (%) and Unpaid by Currency
// side cards. The sample "Recurring" card (not in the design, fake data)
// is gone; the FY-for-CA PDF stays as a side card.
import {
    fetchFreelanceDashboard,
    fetchInvoiceById,
} from "../../services/freelanceService";
import {FreelanceDashboard as DashboardData, FreelanceEarning, InvoiceData} from "../../utils/interfaces";
import {useMessage} from "../../contexts/MessageContext";
import {useAgentChatBridge} from "../../contexts/AgentChatBridgeContext";
import {Dialog, DialogTitle, DialogContent, IconButton, CircularProgress, useMediaQuery} from "@mui/material";
import CloseIcon from "@mui/icons-material/Close";
import InvoicePDFPreview from "../InvoiceCreator/InvoicePDFPreview";
import ErrorBoundary from "../ErrorBoundary";
import RecordPaymentDialog, {PaymentTarget} from "../RecordPayment/RecordPaymentDialog";
import {prefillAmount} from "../../utils/recordPayment";
import {currencyService} from "../../services/currencyService";
import {dashboardEarningsTile, monthlyAverage, readBeUnpaidTotal, readFyToDateYoy, unpaidTotalInINR, unpaidView} from "../../utils/freelanceMetrics";
import {
    clientShares,
    fyBounds,
    longMonthYearLabel,
    monthBars,
    monthYearLabel,
    pctLabel,
    RANGE_PRESETS,
    type RangePreset,
    rangeForPreset,
    rangeLabel,
    rangeExceedsData,
    DASHBOARD_MONTHS,
    statusPill,
} from "../../utils/freelanceDashboardView";
import {fyLabelFrom, pendingCount, readFySummary, readStatusCounts} from "../../utils/invoiceCounts";
import styles from "../../pages/Freelance/Freelance.module.scss";
import ownStyles from "./FreelanceDashboard.module.scss";
import {draftCommand} from "../../utils/agentDraft";
import ReceivablesAgeing from "./ReceivablesAgeing";
import FyIncomeCard from "./FyIncomeCard";
import {formatPdfMoney} from "../../utils/currencySymbol";
import {isMoneyMasked, MONEY_DIGITS_MASK} from "../WealthDigest/formatters.ts";
import {useAmountsHidden} from "../../contexts/PrivacyContext";
import {onReconnect} from "../../utils/connectivity.ts";
import {useLoadWhenActive} from "../../hooks/useLoadWhenActive";

interface FreelanceDashboardProps {
    refreshTrigger?: number;
    isActive?: boolean;
    onNavigateToManage?: () => void;
    /** ak-35q5: reports each load (null on failure) for the shell's tab badge. */
    onData?: (data: DashboardData | null) => void;
}

const formatMonthLabel = (month: string) => {
    const [y, m] = month.split("-");
    const labels = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
    return `${labels[parseInt(m, 10) - 1]} '${y.slice(2)}`;
};

/**
 * Convert a "YYYY-MM" month key to an absolute month-index (year*12 + month).
 * Lets us detect month gaps > 1 between adjacent emitted points with simple
 * arithmetic — no Date math, no DST / timezone concerns.
 */
const monthIndex = (yyyyMm: string): number => {
    const [y, m] = yyyyMm.split("-").map(Number);
    if (!Number.isFinite(y) || !Number.isFinite(m)) return 0;
    return y * 12 + (m - 1);
};

interface MonthlyPoint {
    month: string;
    earnings: number;
}

/**
 * ak-wnrr priority fix (brief 06 §8 + reviewer-flagged phantom-dip risk):
 *
 * Pre-ak-wnrr the dashboard used recharts `<AreaChart>` with
 * `<Area type="monotone">`. That draws a smooth line through whatever
 * points are in `data`, which silently fabricates two kinds of fiction:
 *
 * 1. If BE emits only non-zero months, recharts compresses the x-axis
 *    and draws a straight line through consecutive x-positions — the
 *    chart visually implies every month had activity, erasing the zero
 *    months entirely.
 * 2. If BE emits zero-filled months, `type="monotone"` smooths the line
 *    through (month, 0) → (month+1, large) with no visual "gap" marker
 *    to indicate the zero was a BE-gap, not a real-zero.
 *
 * Both failure modes are an accounting-visualization-honesty violation —
 * same class as InvestmentsLanding's constant-composition rule (§8). Fix
 * here mirrors the `buildTrendPaths` discipline landed on ak-ff9r and
 * ak-jhy8: segment the line at month gaps > 1, render those spans as
 * dashed connectors, never interpolate.
 *
 * Returns SVG path strings for the solid line segments, the dashed gap
 * connectors, and the filled area under solid segments only. Returns
 * null when fewer than 2 points — caller renders a placeholder.
 */
function buildEarningsTrendPaths(points: MonthlyPoint[], w = 600, h = 220): {
    line: string;
    gaps: string;
    area: string;
    yTicks: {y: number; label: string}[];
    xLabels: {x: number; label: string}[];
    // ak-oswh: one tap target per month (percent of the drawing box).
    points: {month: string; value: number; xPct: number; yPct: number}[];
} | null {
    if (points.length < 2) return null;
    const values = points.map((p) => p.earnings);
    const mx = Math.max(...values, 0);
    const mn = Math.min(0, Math.min(...values));
    const spread = mx - mn || 1;
    const padTop = 14;
    const padBot = 28;
    const innerH = h - padTop - padBot;
    const stepX = w / Math.max(1, points.length - 1);
    const coords = points.map((p, i) => {
        const x = i * stepX;
        const y = padTop + innerH - ((p.earnings - mn) / spread) * innerH;
        return {x, y, month: p.month};
    });

    // Segment at month gaps > 1. Solid segments from contiguous month
    // blocks; dashed connectors across gap spans. Each segment gets its
    // own area fill path so the gradient fill doesn't bleed across gaps.
    const lineSegments: string[] = [];
    const gapSegments: string[] = [];
    const areaSegments: string[] = [];
    let curSeg: {x: number; y: number}[] = [coords[0]];
    const flushSeg = () => {
        if (curSeg.length < 2) return;
        lineSegments.push("M" + curSeg.map((c) => `${c.x.toFixed(1)},${c.y.toFixed(1)}`).join("L"));
        const first = curSeg[0];
        const last = curSeg[curSeg.length - 1];
        areaSegments.push(
            `M${first.x.toFixed(1)},${(padTop + innerH).toFixed(1)}L` +
            curSeg.map((c) => `${c.x.toFixed(1)},${c.y.toFixed(1)}`).join("L") +
            `L${last.x.toFixed(1)},${(padTop + innerH).toFixed(1)}Z`,
        );
    };

    for (let i = 1; i < coords.length; i++) {
        const prev = coords[i - 1];
        const cur = coords[i];
        const gap = monthIndex(cur.month) - monthIndex(prev.month);
        if (gap > 1) {
            flushSeg();
            gapSegments.push(`M${prev.x.toFixed(1)},${prev.y.toFixed(1)}L${cur.x.toFixed(1)},${cur.y.toFixed(1)}`);
            curSeg = [cur];
        } else {
            curSeg.push(cur);
        }
    }
    flushSeg();

    // Y axis: 4 ticks (0, 1/3, 2/3, max). Compact ₹ formatting.
    const fmtCompact = (v: number): string => {
        if (isMoneyMasked()) return `₹${MONEY_DIGITS_MASK}`; // ak-glom
        if (v >= 1_00_00_000) return `₹${(v / 1_00_00_000).toFixed(1)}Cr`;
        if (v >= 1_00_000) return `₹${(v / 1_00_000).toFixed(1)}L`;
        if (v >= 1_000) return `₹${(v / 1_000).toFixed(0)}K`;
        return `₹${v.toFixed(0)}`;
    };
    const yTicks = [0, 1, 2, 3].map((i) => {
        const value = mn + spread * (i / 3);
        return {y: padTop + innerH - (i / 3) * innerH, label: fmtCompact(value)};
    });

    // X axis: label every point when < 12, else every other.
    const xStride = points.length > 12 ? 2 : 1;
    const xLabels = coords
        .filter((_, i) => i % xStride === 0)
        .map((c) => ({x: c.x, label: formatMonthLabel(c.month)}));

    return {
        line: lineSegments.join(" "),
        gaps: gapSegments.join(" "),
        area: areaSegments.join(" "),
        yTicks,
        xLabels,
        points: coords.map((c, i) => ({month: c.month, value: points[i].earnings, xPct: (c.x / w) * 100, yPct: (c.y / h) * 100})),
    };
}

const PRESET_SUFFIX: Record<RangePreset, string> = {
    currentFY: "this FY",
    previousFY: "prev FY",
    thisMonth: "this month",
    last3Months: "3 months",
    allTime: "all time",
    custom: "selected range",
};

const FreelanceDashboard = ({refreshTrigger, isActive = true, onNavigateToManage, onData}: FreelanceDashboardProps = {}) => {
    const [dashboardData, setDashboardData] = useState<DashboardData | null>(null);
    const [loading, setLoading] = useState(true);
    // ak-eivx (cgxj b3 P1-3): a failed load is NOT "No dashboard data".
    const [loadError, setLoadError] = useState(false);
    // ak-xdak: the "This FY" preset is highlighted by default, so the range
    // must BE the FY from the very first render (seeded, not applied later).
    // ak-35q5: one applied range; no Apply/Clear. A preset applies at once;
    // "Custom…" applies as soon as both dates form a valid range.
    const [preset, setPreset] = useState<RangePreset>("currentFY");
    const [range, setRange] = useState<{start: string; end: string}>(
        () => rangeForPreset("currentFY", new Date()) ?? {start: "", end: ""},
    );
    const [customDraft, setCustomDraft] = useState<{start: string; end: string}>({start: "", end: ""});
    const startDate = range.start;
    const endDate = range.end;
    const [chartMode, setChartMode] = useState<"bar" | "line">("bar");
    // ak-adlq (5pas): touch has no hover, so a tapped / focused bar shows its value.
    const [pickedMonth, setPickedMonth] = useState<string | null>(null);
    // ak-0und F35: the overdue card's "Record payment…" (BE ak-dxh0).
    const [paymentTarget, setPaymentTarget] = useState<PaymentTarget | null>(null);
    const [previewInvoice, setPreviewInvoice] = useState<InvoiceData | null>(null);
    const [previewLoading, setPreviewLoading] = useState(false);
    const [previewOpen, setPreviewOpen] = useState(false);
    const previewFullScreen = useMediaQuery("(max-width: 600px)");
    const {setPayload} = useMessage();
    // ak-h8ab: AgentChatBridge handle — the overdue card's "Draft follow-up
    // email" and "Record payment…" pre-fill the freelance agent.
    const {setCommand: setAgentCommand} = useAgentChatBridge();

    const handleInvoiceClick = async (invoiceNumber: string) => {
        setPreviewOpen(true);
        setPreviewLoading(true);
        setPreviewInvoice(null);
        try {
            const data = await fetchInvoiceById(invoiceNumber);
            setPreviewInvoice(data);
        } catch {
            setPayload({type: "error", message: "Failed to load invoice preview."});
            setPreviewOpen(false);
        } finally {
            setPreviewLoading(false);
        }
    };

    const loadDashboardData = useCallback(async () => {
        try {
            setLoading(true);
            const data = await fetchFreelanceDashboard();
            setDashboardData(data);
            setLoadError(false);
            onData?.(data);
            currencyService.updateExchangeRates()
                .catch(console.warn)
                .finally(() => setFxVersion((v) => v + 1));
        } catch (error) {
            setLoadError(true);
            setPayload({type: "error", message: "Failed to load dashboard data. Backend connection required."});
            console.error("Dashboard loading error:", error);
            onData?.(null);
        } finally {
            setLoading(false);
        }
    }, [setPayload, onData]);

    // ak-t2ps: one load per change (was two effects: double fetch + double error toast).
    useLoadWhenActive(loadDashboardData, isActive, refreshTrigger);

    // ak-eivx: a load that failed while offline re-runs when the server is back.
    useEffect(() => {
        if (!loadError || !isActive) return;
        return onReconnect(() => loadDashboardData());
    }, [loadError, isActive, loadDashboardData]);

    const choosePreset = (next: RangePreset) => {
        setPreset(next);
        if (next === "custom") {
            // Start the picker from the range on screen.
            setCustomDraft({start: startDate, end: endDate});
            return;
        }
        setRange(rangeForPreset(next, new Date()) ?? {start: "", end: ""});
    };

    const customValid = !!customDraft.start && !!customDraft.end && customDraft.start <= customDraft.end;
    const editCustom = (patch: Partial<{start: string; end: string}>) => {
        const next = {...customDraft, ...patch};
        setCustomDraft(next);
        if (next.start && next.end && next.start <= next.end) setRange(next);
    };

    // ak-glom (review M4): formatMoney is the REAL figure, for payloads (the
    // assistant's follow-up email must carry the amount); formatCurrency is
    // the displayed one, masked while Hide amounts is on.
    const formatCurrency = (amount: number, currency: string = "INR") =>
        isMoneyMasked() ? `${currency === "INR" ? "₹" : `${currency} `}${MONEY_DIGITS_MASK}` : formatMoney(amount, currency);
    const formatMoney = (amount: number, currency: string = "INR") => {
        const locale = currency === "INR" ? "en-IN" : "en-US";
        try {
            return new Intl.NumberFormat(locale, {style: "currency", currency}).format(amount);
        } catch {
            // A malformed currency code must not take the dashboard down.
            return `${currency} ${amount.toLocaleString("en-US", {minimumFractionDigits: 2, maximumFractionDigits: 2})}`;
        }
    };

    const formatBaseCurrency = (amount: number) => formatCurrency(amount, "INR");

    // ak-f9kg: STRICT conversion. A currency with no known rate is null
    // (rendered "—"), never the old silent 1:1 that showed $X as ₹X.
    const getINRConversion = (amount: number, currency: string): number | null => {
        const info = currencyService.getRateToINR(currency || "INR");
        return info === null ? null : amount * info.rate;
    };
    // Re-read the strict rates once a live fetch lands (they live in the
    // service, not React state).
    const [fxVersion, setFxVersion] = useState(0);
    // ak-glom (M2): memos that build money text re-run when the switch flips.
    const {amountsHidden} = useAmountsHidden();

    // ak-f9kg: shared with Home's "Owed to you" (utils/freelanceMetrics).
    // ak-0wny: the BE's unpaidTotalInr is authoritative when sent; the FE
    // conversion is only the fallback for an older payload.
    const unpaidTotalInfo = useMemo(
        () => unpaidView(
            readBeUnpaidTotal(dashboardData?.unpaidTotalInr),
            unpaidTotalInINR(dashboardData?.unpaidByCurrency, (c) => currencyService.getRateToINR(c)),
        ),
        // eslint-disable-next-line react-hooks/exhaustive-deps
        [dashboardData, fxVersion, amountsHidden],
    );
    const unpaidTotal = unpaidTotalInfo.total;

    // ak-t2ps (ak-yr1w #15): no completed projects means no average, so a dash, not ₹0.00.
    const avgInvoiceValue = useMemo((): number | null => {
        if (!dashboardData) return 0;
        const totalProjects = dashboardData.completedProjects;
        if (!totalProjects) return null;
        return dashboardData.totalEarnings / totalProjects;
    }, [dashboardData]);

    // null = unknown (an unpaid currency has no rate) → rendered "—".
    const collectionRate = useMemo((): number | null => {
        if (!dashboardData || unpaidTotal === null) return null;
        const total = dashboardData.totalEarnings + unpaidTotal;
        if (total === 0) return 0;
        return (dashboardData.totalEarnings / total) * 100;
    }, [dashboardData, unpaidTotal]);

    // Filter earningsByMonth to date range (for charts)
    const filteredMonthlyData = useMemo(() => {
        if (!dashboardData?.earningsByMonth) return [];
        if (!startDate || !endDate) return dashboardData.earningsByMonth;
        const sMonth = startDate.slice(0, 7); // "YYYY-MM"
        const eMonth = endDate.slice(0, 7);
        return dashboardData.earningsByMonth.filter(m => m.month >= sMonth && m.month <= eMonth);
    }, [dashboardData, startDate, endDate]);

    const filteredTotalEarnings = useMemo(() => {
        return filteredMonthlyData.reduce((sum, m) => sum + m.earnings, 0);
    }, [filteredMonthlyData]);

    // Trend: compare current range's monthly avg to previous equivalent period's avg
    const monthlyTrend = useMemo(() => {
        if (!dashboardData?.earningsByMonth || filteredMonthlyData.length === 0) return null;
        if (!startDate || !endDate) return null;

        const rangeMonths = filteredMonthlyData.length;
        const currentAvg = filteredTotalEarnings / rangeMonths;

        // Shift start/end back by rangeMonths to get previous equivalent period
        const sDate = new Date(startDate);
        sDate.setMonth(sDate.getMonth() - rangeMonths);
        const eDate = new Date(endDate);
        eDate.setMonth(eDate.getMonth() - rangeMonths);
        const prevStart = `${sDate.getFullYear()}-${String(sDate.getMonth() + 1).padStart(2, "0")}`;
        const prevEnd = `${eDate.getFullYear()}-${String(eDate.getMonth() + 1).padStart(2, "0")}`;

        const prevData = dashboardData.earningsByMonth.filter(m => m.month >= prevStart && m.month <= prevEnd);
        if (prevData.length === 0) return null;

        const prevAvg = prevData.reduce((sum, m) => sum + m.earnings, 0) / prevData.length;
        if (prevAvg === 0) return currentAvg > 0 ? 100 : 0;
        return ((currentAvg - prevAvg) / prevAvg) * 100;
    }, [dashboardData, filteredMonthlyData, filteredTotalEarnings, startDate, endDate]);

    // Filter recent invoices to date range
    const filteredInvoices = useMemo(() => {
        if (!dashboardData?.recentInvoices?.length) return [];
        if (!startDate || !endDate) return dashboardData.recentInvoices;
        return dashboardData.recentInvoices.filter(inv => {
            const d = inv.date;
            return d >= startDate && d <= endDate;
        });
    }, [dashboardData, startDate, endDate]);

    // ak-eke8 (BE ak-iicj): status distribution from the server's counts over
    // EVERY invoice (all time). It used to count the 5 recent invoices, so it
    // was not the real distribution. null when the BE doesn't send them.
    const serverCounts = useMemo(
        () => readStatusCounts(dashboardData?.invoiceStatusCounts),
        [dashboardData],
    );
    const statusDistribution = useMemo(() => {
        if (!serverCounts) return null;
        const pending = pendingCount(serverCounts);
        return {total: serverCounts.paid + pending + serverCounts.overdue, paid: serverCounts.paid, pending, overdue: serverCounts.overdue};
    }, [serverCounts]);

    // ak-h8ab: the overdue card shows the oldest overdue invoice, tie-broken
    // by the larger INR amount (billed `amount`; overdue rows carry
    // paidAmount 0, so `paidAmount ?? amount` would no-op the tie-break).
    const topOverdueInvoice: FreelanceEarning | null = useMemo(() => {
        if (!dashboardData?.recentInvoices?.length) return null;
        const overdues = dashboardData.recentInvoices.filter(
            (inv) => inv.status === "overdue",
        );
        if (!overdues.length) return null;
        const sorted = [...overdues].sort((a, b) => {
            const dateDiff = a.date.localeCompare(b.date); // ISO strings
            if (dateDiff !== 0) return dateDiff;
            // Ordering tie-break only (not displayed): unknown rate sorts last.
            const aAmt = getINRConversion(a.amount, a.currency ?? "INR") ?? -Infinity;
            const bAmt = getINRConversion(b.amount, b.currency ?? "INR") ?? -Infinity;
            return bAmt - aAmt;
        });
        return sorted[0];
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [dashboardData, fxVersion]);

    // ak-71dv slice 5: the prompt fills the Assistant input; the user sends.
    const dispatchAgent = useCallback((payload: string) => {
        setAgentCommand(draftCommand(payload));
    }, [setAgentCommand]);

    // ak-h8ab (FE-17): build the FY summary PDF for the CA. FE-side
    // pdf-lib generation per lead's ruling (no new BE endpoint); same
    // pattern as ak-cw3d's identity-doc watermarker. Save-to-download.
    // The FY window is the CURRENT Indian FY (April 1 — March 31) —
    // filters the dashboard's `earningsByMonth` + `recentInvoices` to
    // that window so the CA sees the correct year even if the viewer's
    // current Range filter is something else.
    const [preparingFyPdf, setPreparingFyPdf] = useState<boolean>(false);
    // ak-eke8: reload the ageing card after a payment is recorded here.
    const [ageingRefresh, setAgeingRefresh] = useState(0);
    const prepareFyCaPdf = useCallback(async () => {
        if (!dashboardData) return;
        setPreparingFyPdf(true);
        try {
            const {PDFDocument, rgb, StandardFonts} = await import("pdf-lib");
            // ak-eke8 (BE ak-iicj): counts over EVERY invoice in the current
            // IST FY (fyInvoiceSummary), not the 5 recent ones. Without it
            // the PDF says the counts are unavailable rather than understate.
            const fySummary = readFySummary(dashboardData.fyInvoiceSummary);
            const fy = fyBounds(new Date(), 0);
            const fyStart = fySummary ? new Date(Number(fySummary.fyStart.slice(0, 4)), 3, 1) : fy.start;
            const fyEnd = fySummary ? new Date(Number(fySummary.fyEnd.slice(0, 4)), 2, 31) : fy.end;
            const fyLabel = fySummary ? fyLabelFrom(fySummary) : `FY ${fyStart.getFullYear()}-${String(fyEnd.getFullYear()).slice(2)}`;
            // Rendered-date is IST per §23 #7 (matches PortfolioTrendChart /
            // Home / InvestmentsLanding / WealthDigest).
            const istDate = new Intl.DateTimeFormat("en-CA", {
                timeZone: "Asia/Kolkata",
            }).format(new Date());

            const fyMonthKeys = (dashboardData.earningsByMonth ?? []).filter((m) => {
                const [y, mm] = m.month.split("-").map(Number);
                if (!Number.isFinite(y) || !Number.isFinite(mm)) return false;
                const dt = new Date(y, mm - 1, 1);
                return dt >= fyStart && dt <= fyEnd;
            });
            // ak-eke8: the BE's FY paid total when sent (consume, don't re-sum).
            const beFyEarnings = dashboardData.fyEarnings;
            const fyEarnings = typeof beFyEarnings === "number" && Number.isFinite(beFyEarnings)
                ? beFyEarnings
                : fyMonthKeys.reduce((s, m) => s + m.earnings, 0);

            const fyCounts = fySummary?.byStatus ?? null;
            const paidCount = fyCounts ? fyCounts.paid : null;
            const pendingN = fyCounts ? pendingCount(fyCounts) : null;
            const overdueCount = fyCounts ? fyCounts.overdue : null;
            const draftCount = fyCounts ? fyCounts.draft : null;
            const n = (v: number | null) => (v === null ? "unavailable" : String(v));

            const doc = await PDFDocument.create();
            const page = doc.addPage([595.28, 841.89]); // A4
            const regular = await doc.embedFont(StandardFonts.Helvetica);
            const bold = await doc.embedFont(StandardFonts.HelveticaBold);

            let y = 800;
            const left = 50;
            const text = (s: string, size: number, isBold = false, color = rgb(0.1, 0.1, 0.15)) => {
                page.drawText(s, {
                    x: left, y, size,
                    font: isBold ? bold : regular,
                    color,
                });
                y -= size * 1.5;
            };
            const line = () => {
                page.drawLine({
                    start: {x: left, y: y + 6},
                    end: {x: 545, y: y + 6},
                    thickness: 0.5,
                    color: rgb(0.85, 0.85, 0.9),
                });
                y -= 10;
            };

            text("Freelance FY Summary for CA", 18, true);
            text(`${fyLabel}  ·  Prepared ${istDate} IST`, 10, false, rgb(0.4, 0.4, 0.5));
            y -= 6;
            line();

            text("Earnings", 13, true);
            // ak-38wg: fyEarnings sums the payments on invoices ISSUED this FY
            // (BE get_earnings_in_inr filters on issue date); say exactly that.
            text(`Total received on invoices issued this FY (INR): ${formatPdfMoney(fyEarnings, "INR")}`, 11);
            text(`Invoices (paid): ${n(paidCount)}`, 11);
            // Review m3: no "average invoice value" line. The total includes
            // part-payments, so dividing it by the paid count isn't a real
            // average, and the BE gives no receipt count to divide by.
            y -= 4;
            line();

            text("Invoice breakdown", 13, true);
            text(`Paid: ${n(paidCount)}`, 11);
            text(`Pending (sent or part-paid): ${n(pendingN)}`, 11);
            text(`Overdue: ${n(overdueCount)}`, 11);
            text(`Draft (not issued): ${n(draftCount)}`, 11);
            text(`Total invoices in FY (by issue date): ${n(fySummary ? fySummary.count : null)}`, 11);
            if (!fySummary) {
                text("Invoice counts need the latest server; they are not estimated from recent invoices.", 9, false, rgb(0.5, 0.5, 0.55));
            }
            y -= 4;
            line();

            text("Monthly breakdown", 13, true);
            if (fyMonthKeys.length === 0) {
                text("No month entries emitted for this FY.", 10, false, rgb(0.5, 0.5, 0.55));
            } else {
                page.drawText("Month", {
                    x: left, y, size: 10, font: bold, color: rgb(0.3, 0.3, 0.4),
                });
                page.drawText("Earnings (INR)", {
                    x: left + 220, y, size: 10, font: bold, color: rgb(0.3, 0.3, 0.4),
                });
                y -= 16;
                for (const m of fyMonthKeys) {
                    page.drawText(formatMonthLabel(m.month), {
                        x: left, y, size: 10, font: regular,
                    });
                    page.drawText(formatPdfMoney(m.earnings, "INR"), {
                        x: left + 220, y, size: 10, font: regular,
                    });
                    y -= 14;
                    if (y < 60) break;
                }
            }

            const bytes = await doc.save();
            const copy = new Uint8Array(bytes).buffer;
            const blob = new Blob([copy], {type: "application/pdf"});
            const url = URL.createObjectURL(blob);
            const a = document.createElement("a");
            a.href = url;
            a.download = `freelance-fy-${fyStart.getFullYear()}-${String(fyEnd.getFullYear()).slice(2)}-${istDate}.pdf`;
            document.body.appendChild(a);
            a.click();
            document.body.removeChild(a);
            URL.revokeObjectURL(url);
            setPayload({type: "success", message: "FY summary PDF prepared"});
        } catch {
            setPayload({type: "error", message: "Failed to prepare FY summary PDF"});
        } finally {
            setPreparingFyPdf(false);
        }
    }, [dashboardData, setPayload]);

    if (loading && !dashboardData) {
        return <div className={styles.loadingSpinner}><div>Loading dashboard...</div></div>;
    }

    if (!dashboardData && loadError) {
        return (
            <div className={`${styles.emptyState} ${styles.loadError}`} role="alert">
                <span>Couldn't load the dashboard. Check your connection and try again.</span>
                <button type="button" className="btn btn-secondary" onClick={() => loadDashboardData()}>
                    <i className="ph ph-arrow-clockwise" aria-hidden="true"/> Retry
                </button>
            </div>
        );
    }

    if (!dashboardData) {
        return <div className={styles.emptyState}>No dashboard data available</div>;
    }

    const allTime = preset === "allTime" || (!startDate && !endDate);
    const monthlyAvg = monthlyAverage(filteredMonthlyData);
    const shownRangeLabel = allTime ? "All time" : rangeLabel(startDate, endDate);
    // ak-jd7i (review MAJOR): the BE sends only the last 12 months of paid
    // earnings, so an older range (e.g. Prev FY) would be silently short.
    const partialRange = !allTime && rangeExceedsData(startDate, new Date());
    // ak-38wg: this FY = the same received figure as Home; other ranges are
    // labelled by invoice month (see dashboardEarningsTile).
    const tile = dashboardEarningsTile({
        preset,
        suffix: PRESET_SUFFIX[allTime ? "allTime" : preset],
        allTime,
        yoy: readFyToDateYoy(dashboardData.fyToDateYoy),
        fyEarnings: dashboardData.fyEarnings,
        totalEarnings: dashboardData.totalEarnings,
        rangeSum: filteredTotalEarnings,
        rangeMonthlyAvg: monthlyAvg,
        rangePartial: partialRange,
    });
    const bars = monthBars(filteredMonthlyData, allTime ? undefined : startDate, allTime ? undefined : endDate);
    const linePaths = chartMode === "line" ? buildEarningsTrendPaths(filteredMonthlyData, 600, 200) : null;
    const clients = clientShares(dashboardData.earningsByClient);
    // ak-0wny: keep rows whose native amount is null (unknown, still owed).
    const unpaidRows = (dashboardData.unpaidByCurrency ?? []).filter((r) => r.amount === null || r.amount > 0);
    const statusSegments: {key: "paid" | "pending" | "overdue"; label: string; n: number | null}[] = [
        {key: "paid", label: "Paid", n: statusDistribution?.paid ?? null},
        {key: "pending", label: "Pending", n: statusDistribution?.pending ?? null},
        {key: "overdue", label: "Overdue", n: statusDistribution?.overdue ?? null},
    ];
    const overdue = topOverdueInvoice;
    // ak-eke8: overdue invoices the server counts that the 5-recent list can't show.
    const overdueTotal = serverCounts?.overdue ?? null;
    const moreOverdue = overdueTotal !== null ? Math.max(0, overdueTotal - (overdue ? 1 : 0)) : 0;
    const overdueCur = overdue?.currency || "INR";
    const overdueIssued = overdue ? longMonthYearLabel(overdue.date) : null;

    const trendChip = (value: number | null) => {
        if (value === null) return null;
        const cls = value > 0 ? ownStyles.trendUp : value < 0 ? ownStyles.trendDown : ownStyles.trendFlat;
        const arrow = value > 0 ? "▲" : value < 0 ? "▼" : "—";
        return <span className={cls} title="Monthly average vs the previous period of the same length">{arrow} {Math.abs(value).toFixed(0)}%</span>;
    };

    return (
        <div className={ownStyles.dash} data-screen-label="Freelance dashboard">
            {/* ak-35q5 range control (design): segmented presets + "Range"
                label + the dates on screen. No Apply/Clear; Custom… shows
                two date fields that apply once they form a valid range. */}
            <div className={ownStyles.rangeRow}>
                <span className={ownStyles.rangeLabel}>Range</span>
                <div className={`${ownStyles.segment} ${ownStyles.rangeSegment}`} role="group" aria-label="Date range">
                    {RANGE_PRESETS.map((r) => (
                        <button
                            key={r.key}
                            type="button"
                            className={`${ownStyles.segBtn} ${preset === r.key ? ownStyles.segBtnActive : ""}`}
                            aria-pressed={preset === r.key}
                            onClick={() => choosePreset(r.key)}
                        >
                            {r.label}
                        </button>
                    ))}
                </div>
                {preset === "custom" && (
                    <div className={ownStyles.customRange}>
                        <input
                            className={`input ${ownStyles.dateInput}`}
                            type="date"
                            aria-label="Start date"
                            value={customDraft.start}
                            max={customDraft.end || undefined}
                            onChange={(e) => editCustom({start: e.target.value})}
                        />
                        <span className={ownStyles.rangeText}>to</span>
                        <input
                            className={`input ${ownStyles.dateInput}`}
                            type="date"
                            aria-label="End date"
                            value={customDraft.end}
                            min={customDraft.start || undefined}
                            onChange={(e) => editCustom({end: e.target.value})}
                        />
                        <button type="button" className={`btn btn-ghost ${ownStyles.clearBtn}`} onClick={() => choosePreset("currentFY")}>
                            Clear
                        </button>
                        {!customValid && (customDraft.start || customDraft.end) && (
                            <span className={ownStyles.rangeHint}>Pick a start on or before the end</span>
                        )}
                    </div>
                )}
                <span className={ownStyles.rangeText}>{shownRangeLabel}</span>
                {partialRange && (
                    <span className={ownStyles.rangeHint} role="note">
                        <i className="ph ph-warning" aria-hidden="true"/> Only the last {DASHBOARD_MONTHS} months of earnings are available, so figures for this range are incomplete.
                    </span>
                )}
            </div>

            {/* Overdue follow-up + Unpaid Value (status distribution inside). */}
            <section className={ownStyles.topRow}>
                {!overdue && overdueTotal !== null && overdueTotal > 0 && (
                    <div className={ownStyles.overdueCard}>
                        <div className={ownStyles.overdueKicker}>
                            <i className={`ph-fill ph-warning-circle ${ownStyles.overdueIcon}`} aria-hidden="true"/>
                            Overdue · follow up
                        </div>
                        <div className={ownStyles.overdueMain}>
                            <span className={ownStyles.overdueClient}>
                                {overdueTotal} overdue invoice{overdueTotal === 1 ? "" : "s"}
                            </span>
                        </div>
                        {onNavigateToManage && (
                            <div className={ownStyles.overdueActions}>
                                <button type="button" className={`btn btn-secondary ${ownStyles.btn13}`} onClick={onNavigateToManage}>
                                    Open in Manage
                                </button>
                            </div>
                        )}
                    </div>
                )}
                {overdue && (
                    <div className={ownStyles.overdueCard}>
                        <div className={ownStyles.overdueKicker}>
                            <i className={`ph-fill ph-warning-circle ${ownStyles.overdueIcon}`} aria-hidden="true"/>
                            Overdue · follow up
                        </div>
                        <div className={ownStyles.overdueMain}>
                            <div className={ownStyles.overdueWho}>
                                <span className={ownStyles.overdueClient}>{overdue.clientName}</span>
                                <span className={ownStyles.overdueMeta}>
                                    {overdue.invoiceNumber}
                                    {overdueIssued ? ` · issued ${overdueIssued}` : ""}
                                    {moreOverdue > 0 ? ` · ${moreOverdue} more overdue` : ""}
                                </span>
                            </div>
                            <div className={ownStyles.overdueAmountCol}>
                                <span className={ownStyles.bigNumber}>{formatCurrency(overdue.amount, overdueCur)}</span>
                                <span className={ownStyles.overdueCur}>
                                    {overdueCur === "INR" ? "INR" : `${overdueCur} · original currency kept`}
                                </span>
                            </div>
                        </div>
                        <div className={ownStyles.overdueActions}>
                            <button
                                type="button"
                                className={`btn btn-primary ${ownStyles.btn13}`}
                                onClick={() => dispatchAgent(
                                    `Draft a polite follow-up email to ${overdue.clientName} about overdue invoice ${overdue.invoiceNumber} (issued ${overdueIssued ?? overdue.date}, amount ${formatMoney(overdue.amount, overdueCur)}). I will review and send it from my email client.`,
                                )}
                            >
                                <i className="ph ph-sparkle" aria-hidden="true"/>
                                Draft follow-up email
                            </button>
                            <button
                                type="button"
                                className={`btn btn-secondary ${ownStyles.btn13}`}
                                onClick={() => setPaymentTarget({
                                    invoiceNumber: overdue.invoiceNumber,
                                    currency: overdueCur,
                                    // ak-jd7i: outstanding only; empty if part-paid.
                                    amount: prefillAmount({currency: overdueCur, total: overdue.amount, totalPaidINR: overdue.paidAmount}),
                                })}
                            >
                                <i className="ph ph-check-circle" aria-hidden="true"/>
                                Record payment…
                            </button>
                            {onNavigateToManage && (
                                <button type="button" className={`btn btn-ghost ${ownStyles.btn13} ${ownStyles.mutedBtn}`} onClick={onNavigateToManage}>
                                    Open in Manage
                                </button>
                            )}
                        </div>
                    </div>
                )}
                <div className={ownStyles.unpaidCard}>
                    <span className={ownStyles.cardLabel}>Unpaid Value</span>
                    <span
                        className={ownStyles.bigNumber}
                        title={unpaidTotalInfo.note ?? undefined}
                    >
                        {unpaidTotal === null ? "—" : `${unpaidTotalInfo.approx ? "≈ " : ""}${formatBaseCurrency(unpaidTotal)}`}
                    </span>
                    <div className={ownStyles.distBlock}>
                        {/* ak-eke8: server counts over every invoice, all time (not the range). */}
                        <span className={ownStyles.distCaption}>Invoice Status Distribution · all invoices</span>
                        {statusDistribution && statusDistribution.total > 0 ? (
                            <div className={ownStyles.statusBar} aria-hidden="true">
                                {statusSegments.filter((sg) => (sg.n ?? 0) > 0).map((sg) => (
                                    <div key={sg.key} className={ownStyles[`seg_${sg.key}`]} style={{flex: sg.n ?? 0}}/>
                                ))}
                            </div>
                        ) : (
                            <div className={ownStyles.statusBarEmpty} aria-hidden="true"/>
                        )}
                        <div className={ownStyles.statusLegend}>
                            {statusSegments.map((sg) => (
                                <span key={sg.key} className={ownStyles.legendItem}>
                                    <span className={`${ownStyles.legendDot} ${ownStyles[`seg_${sg.key}`]}`}/>
                                    {sg.label} {sg.n ?? "—"}
                                </span>
                            ))}
                        </div>
                    </div>
                </div>
            </section>

            {/* 5 KPI tiles (design). */}
            <section className={ownStyles.kpiRow}>
                <div className={`${ownStyles.kpi} ${ownStyles.kpiHero}`}>
                    <span className={ownStyles.cardLabel}>{tile.label}</span>
                    <span
                        className={ownStyles.heroValue}
                        title={tile.partial ? `At least this much: only the last ${DASHBOARD_MONTHS} months are available` : undefined}
                    >
                        {tile.partial ? "≥ " : ""}{tile.value === null ? "—" : formatBaseCurrency(tile.value)}
                    </span>
                    <span className={ownStyles.kpiSub}>
                        {/* ak-f9kg: shared selector (same as Home); "—" when no months. */}
                        Monthly avg {tile.monthlyAvg === null ? "—" : formatBaseCurrency(tile.monthlyAvg)}{tile.avgNote}
                        {tile.showTrend && monthlyTrend !== null && <> · {trendChip(monthlyTrend)}</>}
                    </span>
                </div>
                <div className={ownStyles.kpi}>
                    <span className={ownStyles.cardLabel}>Completed Projects</span>
                    <span className={ownStyles.kpiValue}>{dashboardData.completedProjects}</span>
                </div>
                <div className={ownStyles.kpi}>
                    <span className={ownStyles.cardLabel}>Active Clients</span>
                    <span className={ownStyles.kpiValue}>{dashboardData.activeClients}</span>
                </div>
                <div className={ownStyles.kpi}>
                    <span className={ownStyles.cardLabel}>Avg Invoice Value</span>
                    <span className={ownStyles.kpiValue}>{avgInvoiceValue === null ? "—" : formatBaseCurrency(avgInvoiceValue)}</span>
                </div>
                <div className={ownStyles.kpi}>
                    <span className={ownStyles.cardLabel}>Collection Rate</span>
                    <span
                        className={ownStyles.kpiValue}
                        title={unpaidTotalInfo.note ?? "Paid vs billed"}
                    >
                        {collectionRate === null ? "—" : `${unpaidTotalInfo.approx ? "≈ " : ""}${collectionRate.toFixed(0)}%`}
                    </span>
                </div>
            </section>

            <ErrorBoundary>
            <div className={ownStyles.lower}>
                <section className={ownStyles.mainCol}>
                    <div className={ownStyles.sectionHead}>
                        <h4 className={ownStyles.sectionTitle}>Monthly Paid Earnings by invoice month (INR)</h4>
                        <span className={ownStyles.spacer}/>
                        <div className={ownStyles.segment} role="group" aria-label="Chart type">
                            {([["bar", "Bar", "ph-chart-bar"], ["line", "Line", "ph-chart-line"]] as const).map(([k, label, icon]) => (
                                <button
                                    key={k}
                                    type="button"
                                    title={label}
                                    aria-label={`${label} chart`}
                                    aria-pressed={chartMode === k}
                                    className={`${ownStyles.segBtn} ${ownStyles.segIcon} ${chartMode === k ? ownStyles.segBtnActive : ""}`}
                                    onClick={() => setChartMode(k)}
                                >
                                    <i className={`ph ${icon}`} aria-hidden="true"/>
                                </button>
                            ))}
                        </div>
                    </div>
                    {/* ak-adlq / ak-oswh: touch has no hover, so a tap (or focus)
                        on a bar or a line point shows its month and amount here.
                        A tap only ever picks: it focuses first, so a toggling
                        click would clear the month it just picked. */}
                    {(chartMode === "bar" ? bars.length > 0 : !!linePaths) && (() => {
                        const picked = chartMode === "bar"
                            ? bars.find((b) => b.month === pickedMonth)
                            : linePaths?.points.find((pt) => pt.month === pickedMonth);
                        return (
                            <span className={ownStyles.barReadout} aria-live="polite">
                                {picked
                                    ? `${monthYearLabel(`${picked.month}-01`)} · ${picked.value === null ? "no paid earnings recorded" : formatBaseCurrency(picked.value)}`
                                    : chartMode === "bar" ? "Tap a bar to see its amount." : "Tap a point to see its amount."}
                            </span>
                        );
                    })()}
                    {chartMode === "bar" ? (
                        // ak-t2ps: months with nothing paid still make bars, so an
                        // empty range showed a blank chart; say so instead.
                        !bars.some((b) => b.value !== null && b.value > 0) ? (
                            <div className={ownStyles.chartEmpty}>No paid earnings in this range.</div>
                        ) : (
                            <>
                            <div className={ownStyles.bars} role="group" aria-label="Monthly paid earnings, bar chart">
                                {bars.map((b) => {
                                    const text = `${monthYearLabel(`${b.month}-01`)} · ${b.value === null ? "no paid earnings recorded" : formatBaseCurrency(b.value)}`;
                                    return (
                                        <button
                                            type="button"
                                            key={b.month}
                                            className={`${ownStyles.barCol} ${pickedMonth === b.month ? ownStyles.barColPicked : ""}`}
                                            title={text}
                                            aria-label={text}
                                            aria-pressed={pickedMonth === b.month}
                                            onClick={() => setPickedMonth(b.month)}
                                            onFocus={() => setPickedMonth(b.month)}
                                        >
                                            {b.value !== null && b.value > 0 && (
                                                <span className={ownStyles.bar} style={{height: `${b.heightPct.toFixed(2)}%`}}/>
                                            )}
                                            <span className={ownStyles.barLabel}>{b.showLabel ? b.label : " "}</span>
                                        </button>
                                    );
                                })}
                            </div>
                            </>
                        )
                    ) : !linePaths ? (
                        <div className={ownStyles.chartEmpty}>Not enough data to draw a trend — need at least 2 months.</div>
                    ) : (
                        // ak-wnrr: gap-aware line (never interpolates across missing months).
                        <div className={ownStyles.lineWrap}>
                            <div className={ownStyles.lineBox}>
                            <svg
                                viewBox="0 0 600 200"
                                preserveAspectRatio="none"
                                className={ownStyles.lineSvg}
                                role="img"
                                aria-label="Monthly paid earnings, line chart"
                            >
                                <path d={linePaths.area} className={ownStyles.lineArea}/>
                                {linePaths.gaps && (
                                    <path d={linePaths.gaps} className={ownStyles.lineGap} vectorEffect="non-scaling-stroke"/>
                                )}
                                <path d={linePaths.line} className={ownStyles.linePath} vectorEffect="non-scaling-stroke"/>
                            </svg>
                            {/* ak-oswh: a full-height column per month, so each point is
                                tappable on a phone; the dot marks the picked one. */}
                            <div className={ownStyles.linePoints} role="group" aria-label="Monthly paid earnings, line chart points">
                                {linePaths.points.map((pt) => {
                                    const text = `${monthYearLabel(`${pt.month}-01`)} · ${formatBaseCurrency(pt.value)}`;
                                    return (
                                        <button
                                            type="button"
                                            key={pt.month}
                                            data-line-point
                                            className={`${ownStyles.linePoint} ${pickedMonth === pt.month ? ownStyles.linePointPicked : ""}`}
                                            style={{left: `${pt.xPct.toFixed(2)}%`, width: `${(100 / linePaths.points.length).toFixed(2)}%`}}
                                            title={text}
                                            aria-label={text}
                                            aria-pressed={pickedMonth === pt.month}
                                            onClick={() => setPickedMonth(pt.month)}
                                            onFocus={() => setPickedMonth(pt.month)}
                                        >
                                            <span className={ownStyles.lineDot} style={{top: `${pt.yPct.toFixed(2)}%`}}/>
                                        </button>
                                    );
                                })}
                            </div>
                            </div>
                            <div className={ownStyles.lineLabels}>
                                {linePaths.xLabels.map((l, i) => <span key={`xl-${i}`}>{l.label}</span>)}
                            </div>
                            {linePaths.gaps && (
                                <span className={ownStyles.chartNote}>
                                    Dashed breaks = months with no paid earnings, left as gaps (never interpolated).
                                </span>
                            )}
                        </div>
                    )}

                    <div className={`${ownStyles.sectionHead} ${ownStyles.recentHead}`}>
                        <h4 className={ownStyles.sectionTitle}>Recent invoices</h4>
                        <span className={ownStyles.spacer}/>
                        {onNavigateToManage && (
                            <button type="button" className={`btn btn-ghost ${ownStyles.manageAll}`} onClick={onNavigateToManage}>
                                Manage all
                                <i className="ph ph-arrow-right" aria-hidden="true"/>
                            </button>
                        )}
                    </div>
                    <div className={ownStyles.tableWrap}>
                        <table className={`table ${ownStyles.table}`}>
                            <thead>
                                <tr>
                                    <th>Invoice #</th>
                                    <th>Client</th>
                                    <th className={ownStyles.right}>Amount</th>
                                    <th className={ownStyles.center}>Status</th>
                                    <th>Date</th>
                                </tr>
                            </thead>
                            <tbody>
                                {filteredInvoices.length === 0 ? (
                                    <tr>
                                        <td colSpan={5} className={ownStyles.emptyCell}>No invoices in this range.</td>
                                    </tr>
                                ) : filteredInvoices.slice(0, 10).map((invoice) => {
                                    const pill = statusPill(invoice.status);
                                    return (
                                        <tr
                                            key={invoice.invoiceNumber}
                                            className={ownStyles.row}
                                            tabIndex={0}
                                            onClick={() => handleInvoiceClick(invoice.invoiceNumber)}
                                            onKeyDown={(e) => {
                                                if (e.key === "Enter" || e.key === " ") {
                                                    e.preventDefault();
                                                    void handleInvoiceClick(invoice.invoiceNumber);
                                                }
                                            }}
                                        >
                                            <td>{invoice.invoiceNumber}</td>
                                            <td>{invoice.clientName}</td>
                                            <td className={ownStyles.right}>
                                                {/* ak-71dv slice 3 (#8, Overseer 12-23): every row shows the
                                                    invoice total in its own currency; a paid invoice's INR
                                                    received stays in the invoice detail (was shown here,
                                                    so one column mixed totals and receipts). */}
                                                {formatCurrency(invoice.amount, invoice.currency || "INR")}
                                            </td>
                                            <td className={ownStyles.center}>
                                                <span className={`${ownStyles.pill} ${ownStyles[`pill_${pill.tone}`]}`}>{pill.label}</span>
                                            </td>
                                            <td className={ownStyles.muted}>{monthYearLabel(invoice.date)}</td>
                                        </tr>
                                    );
                                })}
                            </tbody>
                        </table>
                    </div>
                </section>

                <aside className={ownStyles.aside}>
                    {/* ak-eke8 (BE ak-metr): unpaid invoices by days past due. */}
                    <ReceivablesAgeing refreshKey={ageingRefresh}/>
                    <FyIncomeCard refreshKey={ageingRefresh}/>
                    <div className={ownStyles.sideCard}>
                        <span className={ownStyles.sideTitle}>Client Distribution (INR)</span>
                        {clients.length === 0 ? (
                            <span className={ownStyles.sideEmpty}>No paid earnings yet.</span>
                        ) : clients.map((c, i) => (
                            <div key={`${c.name}-${i}`} className={ownStyles.clientRow} title={`${c.name} · ${formatBaseCurrency(c.earnings)}`}>
                                <div className={ownStyles.clientLine}>
                                    <span className={ownStyles.clientName}>{c.name}</span>
                                    <span className={ownStyles.clientPct}>{pctLabel(c.pct)}</span>
                                </div>
                                <div className={ownStyles.clientTrack}>
                                    <div
                                        className={i < 2 ? ownStyles.clientFillTop : ownStyles.clientFill}
                                        style={{width: `${c.widthPct.toFixed(2)}%`}}
                                    />
                                </div>
                            </div>
                        ))}
                    </div>

                    <div className={ownStyles.sideCard}>
                        <span className={ownStyles.sideTitle}>Unpaid by Currency</span>
                        {unpaidRows.length === 0 ? (
                            <span className={ownStyles.sideEmpty}>Nothing outstanding.</span>
                        ) : unpaidRows.map((u) => (
                            <div key={u.currency} className={ownStyles.curRow}>
                                <span className={ownStyles.curCode}>{u.currency}</span>
                                <span className={ownStyles.curAmt} title={u.amount === null ? "Amount in this currency can't be netted (payments were in another currency)" : undefined}>
                                    {u.amount === null ? "—" : formatCurrency(u.amount, u.currency)}
                                </span>
                                {typeof u.count === "number" && u.count > 0 && (
                                    <span className={ownStyles.curCount}>{u.count} invoice{u.count === 1 ? "" : "s"}</span>
                                )}
                            </div>
                        ))}
                    </div>

                    {/* ak-h8ab FY-for-CA PDF (not in the design; kept, restyled
                        as a side card). Generated locally; nothing uploaded. */}
                    <div className={ownStyles.sideCard}>
                        <span className={ownStyles.sideTitle}>
                            {(() => {
                                const fy = fyBounds(new Date(), 0);
                                return `FY ${fy.start.getFullYear()}-${String(fy.end.getFullYear()).slice(2)} summary for your CA`;
                            })()}
                        </span>
                        <span className={ownStyles.sideEmpty}>
                            This FY's earnings, invoice breakdown and monthly roll-up as a PDF. Generated on this device; nothing is uploaded.
                        </span>
                        <button
                            type="button"
                            className={`btn btn-secondary ${ownStyles.btn13} ${ownStyles.fyBtn}`}
                            onClick={prepareFyCaPdf}
                            disabled={preparingFyPdf}
                        >
                            <i className={`ph ${preparingFyPdf ? "ph-circle-notch" : "ph-file-pdf"}`} aria-hidden="true"/>
                            {preparingFyPdf ? "Preparing…" : "Prepare PDF"}
                        </button>
                    </div>
                </aside>
            </div>
            </ErrorBoundary>

            <RecordPaymentDialog
                target={paymentTarget}
                onClose={() => setPaymentTarget(null)}
                onRecorded={() => {
                    void loadDashboardData();
                    setAgeingRefresh((n) => n + 1);
                }}
            />

            {/* Invoice Preview Dialog. ak-adlq: full screen on phones (it was
                a 296px panel holding a 420px pane), clear of the notch. */}
            <Dialog
                open={previewOpen}
                onClose={() => setPreviewOpen(false)}
                maxWidth="md"
                fullWidth
                fullScreen={previewFullScreen}
                PaperProps={{
                    sx: {
                        backgroundColor: "var(--color-surface)",
                        color: "var(--color-text)",
                        minHeight: previewFullScreen ? "100dvh" : "70vh",
                        ...(previewFullScreen ? {
                            paddingTop: "env(safe-area-inset-top)",
                            paddingBottom: "env(safe-area-inset-bottom)",
                        } : {}),
                    },
                }}
            >
                <DialogTitle sx={{display: "flex", justifyContent: "space-between", alignItems: "center", pb: 0}}>
                    Invoice Preview
                    <IconButton onClick={() => setPreviewOpen(false)} sx={{color: "var(--color-text)"}} aria-label="Close">
                        <CloseIcon />
                    </IconButton>
                </DialogTitle>
                <DialogContent sx={{display: "flex", flexDirection: "column", flex: 1, minHeight: 0}}>
                    {previewLoading ? (
                        <div style={{display: "flex", justifyContent: "center", alignItems: "center", flex: 1, minHeight: "300px"}}>
                            <CircularProgress sx={{color: "var(--color-accent)"}} />
                        </div>
                    ) : (
                        <InvoicePDFPreview invoiceData={previewInvoice} />
                    )}
                </DialogContent>
            </Dialog>
        </div>
    );
};

export default FreelanceDashboard;
