import {useCallback, useEffect, useMemo, useRef, useState} from "react";
import {useNavigate} from "react-router-dom";
import {useInvestmentSummaries} from "../../hooks/useInvestmentSummaries.ts";
import {partialNote, staleNote} from "../../utils/portfolioTotals.ts";
import {buildAttentionItems, digestStaleSinceLabel as formatDigestStaleSince, HOME_ATTENTION_ID} from "../../utils/attentionItems.ts";
import {useDataFreshness} from "../../services/freshnessStore.ts";
import {useKite} from "../../contexts/KiteContext.tsx";
import {useWealthDigest} from "../../contexts/WealthDigestContext.tsx";
import {useMSNContext} from "../../contexts/MSNContext.tsx";
import {DIGEST_AREA_SUB, homeDigestState} from "../../utils/homeDigestState.ts";
import {homeInvoiceBadge} from "../../utils/freelanceDashboardView.ts";
import {useAgentChatBridge} from "../../contexts/AgentChatBridgeContext.tsx";
import {fetchFreelanceDashboard} from "../../services/freelanceService.ts";
import {fetchTransactions} from "../../services/transactionService.ts";
import {useAllAssetTrend} from "../../hooks/useAllAssetTrend.ts";
import {useMainAssistantMutations} from "../../hooks/useMainAssistantMutations.ts";
import {useAppResume} from "../../hooks/useAppResume.ts";
import {refreshReconIssuesCount, setReconIssuesCount, useReconIssuesCount} from "../../services/reconCountStore.ts";
import {refreshStatementAttention, useStatementAttention} from "../../services/statementAttentionStore.ts";
import {fetchOptedBanks} from "../../services/transactionService.ts";
import {listVaultFiles} from "../../services/fileStorageService.ts";
import {activityDate, activityMemo, bankDisplayName, invoiceAmount, stripInlineMarkdown} from "../../utils/displayFormat.ts";
import {currentFyMonths, homeFyReceived, monthlyAverage, readBeUnpaidTotal, readFyToDateYoy, toMonth, unpaidTotalInINR, unpaidView, yoyText, yoyTitle, yoyTone} from "../../utils/freelanceMetrics.ts";
import {currencyService} from "../../services/currencyService.ts";
import ReconciliationDialog from "../../components/ReconciliationDialog/ReconciliationDialog.tsx";
import {formatCompact, formatCurrency, moneyColor, signedMoney} from "../../components/WealthDigest/formatters.ts";
import {homeDayChange, LoadedLists, MsnListKey} from "../../utils/dayChange.ts";
import {fetchUserSecurities} from "../../services/investmentService.ts";
import type {FreelanceDashboard, FreelanceEarning, Transaction} from "../../utils/interfaces.ts";
import {isOwnTransfer, TXN_NEUTRAL_COLOR, txnAmountText, txnDisplay} from "../../utils/txnDirection.ts";
import {readTransferTotals, TransferTotals, transfersExcludedText} from "../../utils/transferTotals.ts";
import {LedgerTotals, ledgerUnknownNote, readLedgerTotals} from "../../utils/ledgerTotals.ts";
import AccountsCard from "../../components/AccountsCard/AccountsCard.tsx";
// ak-3qom: Hide amounts also covers the Wealth Digest free text.
import {maskAmountsInText} from "../../utils/maskAmounts.ts";
import {useAmountsHidden} from "../../contexts/PrivacyContext.tsx";
import {NetWorthCard, ReviewHub} from "../../components/NetWorth/NetWorthCard.tsx";
import style from "./Home.module.scss";
import {readStatusCounts} from "../../utils/invoiceCounts";
import {recentActivityView, type SourceState} from "../../utils/recentActivity.ts";

/**
 * FE-2 (ak-7mru) Home status dashboard. Replaces the legacy 4-lottie
 * landing with the design/Home.dc.html layout:
 *
 *   [date + 'N things need you today' + Hide toggle]
 *   [omni Ask bar + 4 sample prompt chips]
 *   [alerts strip]
 *   [KPI grid: Portfolio hero (sparkline) · Paid · Owed · Ledger net]
 *   ┌─────────────── main column ───────────────┐  ┌─ right rail ─┐
 *   │ From your Wealth Digest + pulse + cards   │  │ Quick start  │
 *   │ Recent activity feed                      │  │ Jump to …    │
 *   └───────────────────────────────────────────┘  └──────────────┘
 *
 * Data wiring consumes existing BE surfaces only (per bead "no new BE").
 * Every color / space / radius / shadow comes from Nocturne tokens via
 * `var(--...)` in Home.module.scss.
 *
 * Cross-cutting (§23) honored:
 * - Today = the server summaries' day change (utils/dayChange.homeDayChange,
 *   ak-alg5 H8); '—' whenever any of Stocks / MF / NPS is unknown.
 * - Hide toggle masks amount faces with '₹ ••••'; sparkline is kept because
 *   it carries no explicit rupee readout — only shape.
 * - ak-8yzz (Overseer 12-23, ak-oa6g decision 1 = drawer): the omni bar
 *   sends to the main Assistant (agent_type "main", BE ak-ajn2) in the
 *   app-wide drawer, IN PLACE on Home — no navigation, no keyword routing
 *   guess. `setCommand({type: 'send_message', target: 'main', ...})`.
 * - INR formatting uses the shared `formatCurrency` / `formatCompact`
 *   helpers (en-IN locale, tabular-nums via SCSS).
 * - IST dates via Intl.DateTimeFormat('en-IN', {timeZone:'Asia/Kolkata'}).
 *
 * ak-n18d: Home is still where a Google sign-in lands in a tab
 * (?google=…), but App.tsx reads that; the code exchange moved to the server.
 */

// ─────────────────────────────────────────────────────────────── helpers ──
// Signed-money OKLCH triples match the design's gain/loss/warning hues.
const CLR_GAIN = "oklch(0.80 0.13 155)";
const CLR_LOSS = "oklch(0.74 0.15 25)";
const CLR_WARN = "oklch(0.82 0.12 75)";


function todayISTLabel(): string {
    // "Thursday, 12 November · IST" — design kicker shape.
    const parts = new Intl.DateTimeFormat("en-IN", {
        timeZone: "Asia/Kolkata",
        weekday: "long",
        day: "numeric",
        month: "long",
    }).format(new Date());
    return `${parts} · IST`;
}

/**
 * Builds an SVG path for a 200x50 viewBox sparkline over the given series.
 * Returns null when series has fewer than 2 points — the caller then draws
 * no sparkline (the 'Sample trend' chip is gone, ak-woby H3).
 */
function sparklinePath(values: number[]): string | null {
    const clean = values.filter((v): v is number => Number.isFinite(v));
    if (clean.length < 2) return null;
    const mn = Math.min(...clean);
    const mx = Math.max(...clean);
    const spread = mx - mn || 1;
    const stepX = 200 / (clean.length - 1);
    const coords = clean.map((p, i) => {
        const x = (i * stepX).toFixed(1);
        const y = (46 - ((p - mn) / spread) * 42).toFixed(1);
        return `${x},${y}`;
    });
    return `M${coords.join("L")}`;
}

/** ak-woby (yr1w H6): a zero-length segment at the last point; with a round cap and a
 *  non-scaling stroke it draws a round end dot that preserveAspectRatio="none" can't squash. */
function sparklineEnd(path: string | null): string | null {
    if (!path) return null;
    const last = path.slice(path.lastIndexOf(path.includes("L") ? "L" : "M") + 1);
    return `M${last}l0,0`;
}

// ak-3qom: the MSN holdings lists behind the "Today" day change.
const DAY_CHANGE_SERVICES: Record<MsnListKey, string> = {mf: "Mutual_Funds", stocks: "Stocks", nps: "NPS"};

const MASK = "₹ ••••";
const HIDE_AMOUNTS_NOTE = "Hides rupee amounts on every page and is remembered. Percentages and charts stay visible; exports and PDFs are not masked.";

const money = (v: number, hide: boolean, compact = false): string => {
    if (hide) return MASK;
    if (compact) return `₹${formatCompact(v)}`;
    return `₹${formatCurrency(v)}`;
};

// ─────────────────────────────────────────────────────────────── page ──
const Home = () => {
    const navigate = useNavigate();
    const {state: kiteState} = useKite();
    const {state: msnState} = useMSNContext();
    const {digest, loading: digestLoading, error: digestError, refresh: refreshDigest} = useWealthDigest();
    // ak-alg5 H6: loading and a failed load are not "no digest yet".
    const digestView = homeDigestState(!!digest, digestLoading, digestError?.code ?? null);
    const {setCommand} = useAgentChatBridge();

    // ak-glom: app-wide, persistent (contexts/PrivacyContext); was page-local.
    const {amountsHidden: hide, toggleAmountsHidden} = useAmountsHidden();
    const [omni, setOmni] = useState<string>("");
    const omniInputRef = useRef<HTMLInputElement | null>(null);

    // ── async wiring (mounts once; services cached via AxiosQueueManager) ──
    const [freelance, setFreelance] = useState<FreelanceDashboard | null>(null);
    const [recentTx, setRecentTx] = useState<Transaction[]>([]);
    // ak-alg5 H5: per-source load state, so "Recent activity" can tell
    // loading / failed apart from a genuinely empty list.
    const [txLoad, setTxLoad] = useState<SourceState>("loading");
    const [invLoad, setInvLoad] = useState<SourceState>("loading");
    // ak-5rg0 (ak-p3id companion): rebound to the new canonical BE
    // fields `in_sum` (≥ 0) + `out_sum` (≥ 0) + signed `net`
    // (in_sum − out_sum). Pre-ak-p3id the Home ledger tile read raw
    // `credit_sum` / `debit_sum` where `credit_sum` was signed-
    // negative magnitude of inflows, so the FE-side subtraction
    // flipped the sign — "+In > Out" rendered as negative. Now
    // CONSUMEd verbatim from BE.
    // ak-beju (ak-alg5 H1): null = not loaded / unreadable, never a fake ₹0.
    const [ledger, setLedger] = useState<LedgerTotals | null>(null);
    const [ledgerFailed, setLedgerFailed] = useState<boolean>(false);
    // ak-ops3: own-account transfers the BE left out of In/Out (null = not reported).
    const [ledgerTransfers, setLedgerTransfers] = useState<TransferTotals | null>(null);
    // ak-52lq: all-asset trend (was stocks-only beside an all-asset hero);
    // "held" from the live summaries (hooks/useAllAssetTrend, review M1).
    const trend: {date: string; value: number}[] | null = useAllAssetTrend(90);
    // ak-j8tc (FE companion to ak-cipj BE): open-reconciliation-issues
    // count powers the alerts-strip 4th slot (replacing the pre-
    // ak-j8tc `sample: true` placeholder). CONSUMEd verbatim from
    // BE's `response.count` — never re-derived from `issues.length`.
    // Null until the first fetch resolves so we can distinguish
    // "haven't checked yet" from "checked, count = 0" (suppress
    // the card entirely in the 0 case per bead design).
    // ak-h5jk: shared with the header bell (services/reconCountStore) so the
    // badge and this strip always show the same count.
    const reconIssuesCount = useReconIssuesCount();
    // ak-az5r: statements the mail run stopped retrying (shared store).
    const statementAttention = useStatementAttention();
    useEffect(() => {
        void refreshStatementAttention();
    }, []);
    // Jump-to counts (design: "11,582 rows · 7 accounts", "24 documents · 5 folders").
    const [txTotal, setTxTotal] = useState<number | null>(null);
    const [accountCount, setAccountCount] = useState<number | null>(null);
    const [vaultCounts, setVaultCounts] = useState<{files: number; folders: number} | null>(null);
    const [reconDialogOpen, setReconDialogOpen] = useState<boolean>(false);
    // ak-sd3k m1: bumped when the app-wide main Assistant reports a write, so
    // the KPIs, net worth and activity re-read the server (cache bypassed
    // after the first load).
    const [reloadTick, setReloadTick] = useState<number>(0);

    useEffect(() => {
        let cancelled = false;
        const fresh = reloadTick > 0;
        setTxLoad("loading");
        setInvLoad("loading");
        fetchFreelanceDashboard()
            .then((d) => {
                if (cancelled) return;
                setFreelance(d);
                setInvLoad("ok");
            })
            .catch(() => {
                if (cancelled) return;
                setFreelance(null);
                setInvLoad("failed");
            });
        // ak-f9kg: ask for NEWEST first. Without `sorted` the BE returned page
        // 1 in its default order, so "Recent activity" showed months-old rows.
        fetchTransactions({Page: 1, Filter: {sorted: {column: "date", order: "desc"}, limit: 10}}, fresh)
            .then((res) => {
                if (cancelled) return;
                setRecentTx(res.results || []);
                setTxLoad(Array.isArray(res.results) ? "ok" : "failed");
                setTxTotal(Number.isFinite(Number(res.total_count)) ? Number(res.total_count) : null);
                // ak-5rg0: CONSUME ak-p3id canonical fields verbatim.
                // No FE-side subtraction / sign-flip; the BE's `net`
                // is already `in_sum - out_sum` with the correct sign.
                const totals = readLedgerTotals(res);
                setLedger(totals);
                setLedgerFailed(totals === null);
                setLedgerTransfers(readTransferTotals(res));
            })
            .catch(() => {
                if (!cancelled) {
                    setRecentTx([]);
                    setTxLoad("failed");
                    setLedger(null);
                    setLedgerFailed(true);
                    setLedgerTransfers(null);
                }
            });
        // ak-j8tc: fetch open-reconciliation-issue count. CONSUMEd
        // verbatim from BE's `response.count` — never recomputed from
        // the list length. Transport failure leaves count at null so
        // the alerts strip stays empty rather than flashing a false
        // "0 issues" state.
        void refreshReconIssuesCount();
        // ak-h5jk: jump-to counts. Read-only, axios-cached; failures just
        // fall back to the generic sublabel.
        fetchOptedBanks(fresh)
            .then((banks) => {
                if (!cancelled) setAccountCount(Array.isArray(banks) ? banks.length : null);
            })
            .catch(() => undefined);
        listVaultFiles(null, fresh)
            .then((v) => {
                if (!cancelled) setVaultCounts({files: v.files?.length ?? 0, folders: v.folders?.length ?? 0});
            })
            .catch(() => undefined);
        return () => {
            cancelled = true;
        };
    }, [reloadTick]);

    // ── derived state ──────────────────────────────────────────────────
    // ak-s74k: Home never loaded the summaries, so a cold /home summed the
    // zero initial state and showed ₹0. The hook loads them and only yields
    // totals once all six have resolved; until then the tile shows "—".
    const {
        readiness: portfolioReadiness,
        totals: portfolioTotals,
        stale: portfolioStale,
        retry: retryPortfolio,
        reload: reloadPortfolio,
    } = useInvestmentSummaries();
    // ak-3qom (audit P0-4): "Today" needs ALL three MSN holdings lists. The
    // MSN context only holds the list of the asset page last visited, so Home
    // fetches mf / stocks / nps itself (plain cached GETs: a list Investments
    // already loaded is a cache hit). Until every list has loaded, or if any
    // fails, the day change is unknown and renders "—" (utils/dayChange).
    const [dayLists, setDayLists] = useState<LoadedLists>({});
    useEffect(() => {
        let live = true;
        (Object.entries(DAY_CHANGE_SERVICES) as [MsnListKey, string][]).forEach(([key, serviceType]) => {
            fetchUserSecurities(serviceType, reloadTick > 0)
                .then((res) => {
                    if (live) setDayLists((prev) => ({...prev, [key]: Array.isArray(res.data) ? res.data : []}));
                })
                .catch(() => {
                    if (live) setDayLists((prev) => ({...prev, [key]: null}));
                });
        });
        return () => {
            live = false;
        };
    }, [reloadTick]);
    // ak-sd3k m1: a write from the main Assistant (the one on Home) refreshes
    // net worth + every KPI, as the domain pages do for their own drawers.
    const handleMainMutation = useCallback(() => {
        reloadPortfolio();
        void refreshStatementAttention();
        setReloadTick((t) => t + 1);
    }, [reloadPortfolio]);
    useMainAssistantMutations(handleMainMutation);
    // ak-84mp: back from a long hide → the same fresh refetch.
    useAppResume(handleMainMutation);
    // ak-alg5 H8: the BE summaries' day change; the list sum is the old-BE fallback.
    const {dayChange, dayChangeKnown} = useMemo(
        () => homeDayChange(msnState.summaryStatus, msnState.summaries, dayLists),
        [msnState.summaryStatus, msnState.summaries, dayLists],
    );
    const spark = useMemo(() => sparklinePath((trend || []).map((p) => p.value)), [trend]);
    // ak-woby (ak-yr1w H3): the "Sample trend" chip is gone; no sample line is
    // ever drawn, so it labelled a real ₹0 / "Couldn't load" card as sample.

    // Overdue among the 5 recent invoices: only for the first one's details.
    const overdueInvoices = useMemo(() => {
        const list: FreelanceEarning[] = freelance?.recentInvoices || [];
        return list.filter((inv) => inv.status === "overdue");
    }, [freelance]);
    // ak-eke8 review M3: the COUNT comes from the server over every invoice
    // (BE invoiceStatusCounts, overdue derived at read time); null = unknown → "—".
    const overdueCount = useMemo(() => readStatusCounts(freelance?.invoiceStatusCounts)?.overdue ?? null, [freelance]);

    // ak-f9kg: SAME selectors as the Freelance dashboard (utils/freelanceMetrics).
    // "Owed to you" converts EVERY currency (the old code summed only the INR
    // row, so a USD-only overdue read ₹0); a missing FX rate is unknown ("—").
    const [fxVersion, setFxVersion] = useState(0);
    useEffect(() => {
        let alive = true;
        currencyService.updateExchangeRates()
            .catch(() => undefined)
            .finally(() => { if (alive) setFxVersion((v) => v + 1); });
        return () => { alive = false; };
    }, []);
    // ak-0wny: BE unpaidTotalInr when sent; FE conversion only as fallback.
    const unpaidTotalINR = useMemo(
        () => (freelance
            ? unpaidView(
                readBeUnpaidTotal(freelance.unpaidTotalInr),
                unpaidTotalInINR(freelance.unpaidByCurrency, (c) => currencyService.getRateToINR(c)),
            )
            : null),
        // fxVersion: re-read once fresh rates land. hide (ak-glom M2): the
        // view carries formatted money text.
        // eslint-disable-next-line react-hooks/exhaustive-deps
        [freelance, fxVersion, hide],
    );
    // FY monthly average — the dashboard's "Monthly avg" formula over the FY
    // months (BE fyStart/fyEnd, else the Indian FY containing today). The
    // old binding used BE `monthlyEarnings`, a different figure (read ₹0).
    const fyMonthlyAvg = useMemo(() => {
        if (!freelance) return null;
        const fy = currentFyMonths();
        return monthlyAverage(
            freelance.earningsByMonth,
            toMonth(freelance.fyStart) ?? fy.start,
            toMonth(freelance.fyEnd) ?? fy.end,
        );
    }, [freelance]);
    // ak-2bns: ▲/▼ % on the "Freelance paid · this FY" tile, verbatim from the
    // BE's fyToDateYoy (received by today vs by the same day last FY). "—" when
    // there's no prior base; hidden on an older BE. Never computed here.
    const fyYoy = useMemo(() => readFyToDateYoy(freelance?.fyToDateYoy), [freelance]);
    // Overseer (ak-2bns): ONE basis on this tile, money received this FY to
    // date (fyToDateYoy.earnings), only with the received_in_window basis;
    // otherwise fyEarnings ("paid") and the earningsByMonth average.
    const fyReceived = useMemo(() => homeFyReceived(fyYoy, freelance?.fyEarnings), [fyYoy, freelance]);
    const moneyOrUnknown = (v: number | null | undefined, compact = true): string =>
        v === null || v === undefined || !Number.isFinite(v) ? "—" : money(v, hide, compact);

    const digestStale = digest?.last_error != null;
    // ak-52lq: "not updating since" feeds; the header bell's store loads it.
    const freshness = useDataFreshness();
    const digestStaleSinceLabel = useMemo(
        () => formatDigestStaleSince(digest?.last_error?.at),
        [digest],
    );

    // ak-rns8: shared with the header inbox via utils/attentionItems so the
    // two surfaces always agree on what needs attention.
    const alerts = useMemo(
        () => buildAttentionItems({
            digestStale,
            digestStaleSinceLabel,
            kiteAuthenticated: kiteState.isAuthenticated,
            kiteChecked: kiteState.reconnect.checked,
            // ak-nann: amount on the overdue card, in the invoice's currency
            // (masked with the page's hide-amounts toggle).
            overdueInvoices: overdueInvoices.map((inv) => ({
                invoiceNumber: inv.invoiceNumber,
                clientName: inv.clientName,
                amountLabel: hide ? MASK : invoiceAmount(inv.amount, inv.currency),
            })),
            overdueCount,
            reconIssuesCount,
            statementAttention,
            freshness,
        }),
        [digestStale, digestStaleSinceLabel, kiteState.isAuthenticated, kiteState.reconnect.checked, overdueInvoices, overdueCount, reconIssuesCount, hide, statementAttention, freshness],
    );

    const attentionCount = alerts.filter((a) => !a.sample).length;
    const attentionLabel = ((): string => {
        if (attentionCount === 0) return "You're caught up";
        if (attentionCount === 1) return "1 thing needs you today";
        const words = ["Zero", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine"];
        const prefix = attentionCount < words.length ? words[attentionCount] : String(attentionCount);
        return `${prefix} things need you today`;
    })();

    // ak-71dv slice 5: a sample prompt fills the Ask bar and waits for Enter.
    const fillOmni = (text: string) => {
        setOmni(text);
        requestAnimationFrame(() => {
            const el = omniInputRef.current;
            if (!el) return;
            el.focus();
            el.setSelectionRange(text.length, text.length);
        });
    };

    const omniSubmit = () => {
        const text = omni.trim();
        if (!text) return;
        // ak-8yzz: the main Assistant opens in its drawer right here.
        setCommand({
            type: "send_message",
            payload: text,
            timestamp: Date.now(),
            target: "main",
        });
        setOmni("");
    };

    const samplePrompts: {label: string; icon: string}[] = [
        {label: "How much did I spend at Agoda in September?", icon: "ph-receipt"},
        {label: "What's my MF allocation right now?", icon: "ph-chart-pie-slice"},
        {label: "Draft a follow-up for my oldest overdue invoice", icon: "ph-briefcase"},
        // ak-0l9f: fetch_realized_pnl has no fiscal-year filter.
        {label: "How much profit have I booked on closed stock trades?", icon: "ph-chart-line-up"},
    ];

    const topAction = digest?.actions?.[0];
    const topWatch = digest?.watch_items?.[0];
    const pulseLede = useMemo(() => {
        if (!digest?.text) return "";
        // First paragraph only — strip leading whitespace, cap at the first
        // double-newline. Markdown emphasis is left intact; renderer is
        // plain text so asterisks show through, which is consistent with
        // the design's "pulse first paragraph only" treatment.
        // ak-f9kg #5: skip a disclaimer-only paragraph (e.g. "[Personal use
        // — not investment advice]"), so the card shows the first real one.
        const paras = digest.text.trim().split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean);
        const isDisclaimer = (p: string) =>
            /^\[?\s*personal use\b.*not investment advice\s*\]?\.?$/i.test(p);
        // ak-nann: the renderer is plain text, so strip markdown markers
        // (raw "**bold**" asterisks showed through).
        return stripInlineMarkdown(paras.find((p) => !isDisclaimer(p)) ?? "");
    }, [digest]);

    // Recent activity: merge last transactions + recent invoices, sorted
    // most-recent first, capped at 7. Ledger rows render +/- with gain/loss
    // colors; invoice rows render amount as-is with a status badge.
    const activity = useMemo(() => {
        type Row = {
            id: string;
            when: number;
            icon: string;
            title: string;
            sub: string;
            amt: string;
            color: string;
            badge?: string;
            badgeFg?: string;
            badgeBg?: string;
            href: string;
        };
        const out: Row[] = [];
        const ingestTx = (t: Transaction, idx: number) => {
            // ak-gou2: amount < 0 is money IN (credit). ak-ops3: own-account
            // transfers (sweeps, transfer pairs) show neutral.
            const own = isOwnTransfer(t);
            const dir = txnDisplay(t.amount, {ownTransfer: own});
            if (!dir) return;
            out.push({
                id: `tx-${idx}-${t.referenceID || t.date}`,
                when: Date.parse(t.date) || 0,
                icon: dir.icon,
                // ak-h5jk: bank memo kept verbatim but whitespace-collapsed
                // and with account/reference numbers masked; friendly bank
                // name + "Thu, Oct 1, 2026" date (design).
                title: activityMemo(t.details),
                sub: [bankDisplayName(t.bank), activityDate(t.date), own ? "Transfer" : ""].filter(Boolean).join(" · "),
                amt: hide
                    ? MASK
                    : txnAmountText(t.amount, formatCurrency, {ownTransfer: own}),
                // ak-glom (M3): no gain/loss colour while amounts are hidden.
                color: hide || dir.direction === "transfer" ? TXN_NEUTRAL_COLOR : dir.direction === "credit" ? CLR_GAIN : CLR_LOSS,
                href: "/transactions",
            });
        };
        const ingestInvoice = (inv: FreelanceEarning, idx: number) => {
            // ak-alg5 H11: one badge per status (draft / partial were PENDING).
            const badge = homeInvoiceBadge(inv.status, {gain: CLR_GAIN, loss: CLR_LOSS, warn: CLR_WARN, neutral: "var(--color-neutral-400)"});
            // ak-h5jk: original currency, locale-formatted ("$757.50", not
            // "USD757.50"); a missing amount is "—", not the privacy mask.
            const amt = hide ? MASK : invoiceAmount(inv.amount, inv.currency);
            out.push({
                id: `inv-${idx}-${inv.invoiceNumber}`,
                when: Date.parse(inv.date) || 0,
                icon: "ph-file-text",
                title: `${inv.invoiceNumber} · ${inv.clientName || inv.projectName || ""}`,
                sub: "Invoice",
                amt,
                color: "var(--color-text)",
                badge: badge.label,
                badgeFg: badge.color,
                badgeBg: `color-mix(in srgb, ${badge.color} 14%, transparent)`,
                href: "/freelance",
            });
        };
        recentTx.slice(0, 7).forEach(ingestTx);
        (freelance?.recentInvoices || []).slice(0, 4).forEach(ingestInvoice);
        return out.sort((a, b) => b.when - a.when).slice(0, 7);
    }, [recentTx, freelance, hide]);
    const activityView = recentActivityView(txLoad, invLoad, activity.length);
    const retryActivity = () => setReloadTick((t) => t + 1);
    const activityRetry = (
        <button type="button" className={style.activityRetry} onClick={retryActivity}>Retry</button>
    );

    // ak-5rg0: `ledgerNet` is now BE-authoritative — the signed
    // `net = in_sum - out_sum` field directly, no FE re-derivation.
    // Keeps CLAUDE.md money-math invariant: "No FE-side math on
    // these fields — CONSUME verbatim from BE."
    const ledgerNet = ledger?.net ?? null;

    const quickStart = [
        {icon: "ph-file-plus", label: "Create invoice", sub: "Freelance", href: "/freelance"},
        // ak-0l9f r2: "Scan a receipt" led to Transactions, which has no
        // scanner (ak-v7mb: no tool). Importing a statement PDF is real there.
        {icon: "ph-file-arrow-up", label: "Import a statement", sub: "Transactions", href: "/transactions"},
        {icon: "ph-plus-circle", label: "Add a purchase", sub: "Investment assistant", href: "/investments"},
        {icon: "ph-upload-simple", label: "Upload a document", sub: "Files", href: "/files"},
    ];

    const areas = [
        {
            icon: "ph-newspaper",
            label: "Wealth Digest",
            sub: digestView !== "ready" ? DIGEST_AREA_SUB[digestView]
                : digestStale ? `Stale — task failing${digestStaleSinceLabel ? ` since ${digestStaleSinceLabel}` : ""}` : "Latest digest ready",
            subColor: (digestView === "ready" && digestStale) || digestView === "error" ? CLR_LOSS : "var(--color-neutral-500)",
            href: "/wealth-digest",
        },
        {
            icon: "ph-chart-line-up",
            label: "Investments",
            sub: hide || !portfolioTotals
                ? "6 asset types"
                : `${portfolioTotals.partial ? "≥ " : ""}₹${formatCompact(portfolioTotals.currentValue)} · 6 asset types`,
            subColor: "var(--color-neutral-500)",
            href: "/investments",
        },
        {
            icon: "ph-receipt",
            label: "Transactions",
            sub: txTotal !== null
                ? `${txTotal.toLocaleString("en-IN")} rows${accountCount ? ` · ${accountCount} account${accountCount === 1 ? "" : "s"}` : ""}`
                : "Browse your ledger",
            subColor: "var(--color-neutral-500)",
            href: "/transactions",
        },
        {
            icon: "ph-briefcase",
            label: "Freelance",
            sub: overdueCount === null ? "Overdue invoices: —" : overdueCount > 0 ? `${overdueCount} overdue invoice${overdueCount === 1 ? "" : "s"}` : "No overdue invoices",
            subColor: overdueCount !== null && overdueCount > 0 ? CLR_WARN : "var(--color-neutral-500)",
            href: "/freelance",
        },
        {
            icon: "ph-vault",
            label: "Files",
            sub: vaultCounts
                // ak-ojuw#4: the vault API lists one folder level, so say so
                // rather than presenting a top-level count as the total.
                ? `${vaultCounts.files} top-level document${vaultCounts.files === 1 ? "" : "s"} · ${vaultCounts.folders} folder${vaultCounts.folders === 1 ? "" : "s"}`
                : "Documents + statements",
            subColor: "var(--color-neutral-500)",
            href: "/files",
        },
    ];

    return (
        <div className={style.page}>
            <div className={style.col}>
                {/* ── date + headline + hide toggle ── */}
                <section className={style.headline}>
                    <div className={style.headlineText}>
                        <span className={style.headlineKicker}>{todayISTLabel()}</span>
                        <h2 className={style.headlineTitle}>{attentionLabel}</h2>
                    </div>
                    <span className={style.spacer}/>
                    <button
                        type="button"
                        onClick={toggleAmountsHidden}
                        className={`btn btn-secondary ${style.hideToggle}`}
                        aria-label={hide ? "Show amounts" : "Hide amounts"}
                        title={HIDE_AMOUNTS_NOTE}
                    >
                        <i className={`ph ${hide ? "ph-eye" : "ph-eye-slash"}`}/>
                        <span>{hide ? "Show amounts" : "Hide amounts"}</span>
                    </button>
                    {/* ak-xhhw (cgxj B1): the toggle's explanation was hover-only; touch gets an info tap. */}
                    <button
                        type="button"
                        className={style.hideInfo}
                        aria-label="About Hide amounts"
                        data-tap-tip={HIDE_AMOUNTS_NOTE}
                    >
                        <i className="ph ph-info" aria-hidden/>
                    </button>
                </section>

                {/* ── omni Ask bar ── */}
                <section className={style.omniSection}>
                    <div className={style.omni}>
                        <i className={`ph ph-sparkle ${style.omniSparkle}`}/>
                        <input
                            ref={omniInputRef}
                            type="text"
                            value={omni}
                            onChange={(e) => setOmni(e.target.value)}
                            onKeyDown={(e) => {
                                // ak-glom a11y: don't send mid IME composition (Hindi / CJK input).
                                if (e.key === "Enter" && !e.nativeEvent.isComposing) omniSubmit();
                            }}
                            placeholder="Ask Akkountant anything — spending, portfolio, invoices…"
                            className={style.omniInput}
                            aria-label="Ask Akkountant"
                        />
                        <span className={style.omniRoute}>
                            <i className="ph ph-sparkle"/>
                            <span>Assistant</span>
                        </span>
                        <button
                            type="button"
                            onClick={omniSubmit}
                            className={`btn btn-primary btn-icon ${style.omniSend}`}
                            title="Ask"
                            aria-label="Submit"
                        >
                            <i className="ph ph-arrow-right"/>
                        </button>
                    </div>
                    <div className={style.omniPrompts}>
                        {samplePrompts.map((p) => (
                            <button
                                key={p.label}
                                type="button"
                                onClick={() => fillOmni(p.label)}
                                className={style.omniPrompt}
                            >
                                <i className={`ph ${p.icon}`}/>
                                <span>{p.label}</span>
                            </button>
                        ))}
                    </div>
                </section>

                {/* ── alerts strip ── */}
                <section id={HOME_ATTENTION_ID} tabIndex={-1} aria-label="Needs attention" className={style.alerts}>
                    {alerts.map((a) => {
                        // ak-j8tc: the reconciliation alert opens the
                        // review drawer in place instead of navigating;
                        // every other alert keeps the legacy href +
                        // navigate(href) behaviour.
                        const isRecon = a.key === "recon-open";
                        return (
                            <a
                                key={a.key}
                                href={isRecon ? "#recon" : a.href}
                                onClick={(e) => {
                                    e.preventDefault();
                                    if (isRecon) {
                                        setReconDialogOpen(true);
                                    } else {
                                        navigate(a.href);
                                    }
                                }}
                                className={style.alertCard}
                                style={{boxShadow: `inset 0 0 0 1px ${a.edge}`}}
                            >
                                <i className={`ph-fill ${a.icon} ${style.alertIcon}`} style={{color: a.color}}/>
                                <span className={style.alertBody}>
                                    <span className={style.alertTitle}>
                                        {a.title}
                                        {a.sample && <span className={style.sampleChip}>Sample</span>}
                                    </span>
                                    <span className={style.alertSub}>{a.sub}</span>
                                </span>
                                <span className={style.alertCta}>{a.cta}</span>
                            </a>
                        );
                    })}
                </section>

                {/* ── KPI grid ── */}
                <section className={style.kpiGrid}>
                    <a
                        href="/investments"
                        onClick={(e) => {
                            e.preventDefault();
                            navigate("/investments");
                        }}
                        className={`${style.kpiTile} ${style.kpiHero}`}
                        title={hide || !portfolioTotals ? "" : portfolioTotals.partial
                            // ak-rrrr: unpriced holdings are unknown → the total is a lower bound.
                            ? `At least ₹${formatCurrency(portfolioTotals.currentValue)} · ${partialNote(portfolioTotals)}`
                            : `₹${formatCurrency(portfolioTotals.currentValue)}`}
                    >
                        <span className={style.kpiKicker}>
                            Portfolio · 6 asset types
                            <span className={style.spacer}/>
                        </span>
                        <div className={style.kpiHeroBody}>
                            <div className={style.kpiHeroMoney}>
                                <span className={style.kpiHeroValue}>
                                    {portfolioTotals ? (
                                        <>
                                            {portfolioTotals.partial && !hide ? "≥ " : ""}
                                            {money(portfolioTotals.currentValue, hide, true)}
                                        </>
                                    ) : (
                                        // ak-s74k: never a partial sum or the ₹0
                                        // placeholder — unknown until all six load.
                                        <span
                                            className={style.kpiUnknown}
                                            data-tap-tip=""
                                            title={portfolioReadiness === "error"
                                                ? "Some holdings failed to load — total unknown"
                                                : "Loading holdings…"}
                                        >
                                            —
                                        </span>
                                    )}
                                </span>
                                <span className={style.kpiHeroSub}>
                                    {portfolioTotals ? (
                                        <>
                                            Invested {portfolioTotals.investedPartial ? "≥ " : ""}{money(portfolioTotals.invested, hide, true)}
                                            {portfolioTotals.invested > 0 && portfolioTotals.profitPct !== null && portfolioTotals.profit !== null && (
                                                <>
                                                    {" · "}
                                                    <span style={{color: moneyColor(portfolioTotals.profit, CLR_GAIN, CLR_LOSS)}}>
                                                        {portfolioTotals.profit >= 0 ? "+" : ""}
                                                        {portfolioTotals.profitPct.toFixed(2)}%
                                                    </span>
                                                </>
                                            )}
                                            {portfolioTotals.partial && (
                                                <span className={style.kpiUnknown} data-tap-tip="" title="P&L and the exact total are unknown until every holding has a price">
                                                    {" · "}{partialNote(portfolioTotals)}
                                                </span>
                                            )}
                                            {!portfolioTotals.partial && portfolioTotals.staleHoldings > 0 && (
                                                <span className={style.kpiUnknown}>
                                                    {" · "}{staleNote(portfolioTotals.priceAsOf)}
                                                </span>
                                            )}
                                            {portfolioStale && (
                                                <span
                                                    className={style.kpiUnknown}
                                                    data-tap-tip=""
                                                    title="The last refresh failed for at least one asset"
                                                >
                                                    {" · "}may be stale
                                                </span>
                                            )}
                                        </>
                                    ) : portfolioReadiness === "error" ? (
                                        <>
                                            Couldn't load all holdings{" · "}
                                            <span
                                                role="button"
                                                tabIndex={0}
                                                className={style.kpiRetry}
                                                onClick={(e) => {
                                                    e.preventDefault();
                                                    e.stopPropagation();
                                                    retryPortfolio();
                                                }}
                                                onKeyDown={(e) => {
                                                    if (e.key === "Enter" || e.key === " ") {
                                                        e.preventDefault();
                                                        e.stopPropagation();
                                                        retryPortfolio();
                                                    }
                                                }}
                                            >
                                                Retry
                                            </span>
                                        </>
                                    ) : (
                                        "Loading holdings…"
                                    )}
                                    {" · "}
                                    Today{" "}
                                    {dayChangeKnown ? (
                                        <span
                                            style={{color: hide ? undefined : dayChange >= 0 ? CLR_GAIN : CLR_LOSS}}
                                        >
                                            {/* ak-3qom: no sign / colour while hidden (direction leaks). */}
                                            {hide ? "" : dayChange >= 0 ? "+" : "−"}
                                            {money(Math.abs(dayChange), hide)}
                                        </span>
                                    ) : (
                                        <span
                                            data-tap-tip=""
                                            title="Unknown until every holdings list (MF, stocks, NPS) has loaded with a day basis — not flat"
                                            className={style.kpiUnknown}
                                        >
                                            —
                                        </span>
                                    )}
                                </span>
                            </div>
                            {spark ? (
                                <svg
                                    viewBox="0 0 200 50"
                                    preserveAspectRatio="none"
                                    className={style.kpiSpark}
                                >
                                    <path
                                        d={spark}
                                        fill="none"
                                        stroke="var(--color-accent)"
                                        strokeWidth="1.6"
                                        vectorEffect="non-scaling-stroke"
                                    />
                                    {sparklineEnd(spark) && (
                                        <path
                                            d={sparklineEnd(spark) ?? undefined}
                                            fill="none"
                                            stroke="var(--color-accent)"
                                            strokeWidth="6"
                                            strokeLinecap="round"
                                            vectorEffect="non-scaling-stroke"
                                        />
                                    )}
                                </svg>
                            ) : null}
                        </div>
                    </a>

                    <a
                        href="/freelance"
                        onClick={(e) => {
                            e.preventDefault();
                            navigate("/freelance");
                        }}
                        className={style.kpiTile}
                    >
                        <span className={style.kpiKicker}>{fyReceived.label}</span>
                        <span className={style.kpiValue}>
                            {/* ak-2bns: received this FY to date, the same
                                basis as the % beside it (fyToDateYoy). An
                                older BE falls back to fyEarnings (ak-5rg0,
                                no totalEarnings fallback), labelled "paid". */}
                            {moneyOrUnknown(fyReceived.value)}
                        </span>
                        <span className={style.kpiSub}>
                            {/* Review m2: on the received basis the average derives from the
                                headline; otherwise it is earningsByMonth (invoice issue month). */}
                            {fyReceived.received
                                ? <>Monthly avg {moneyOrUnknown(fyReceived.monthlyAvg)} (incl. this month)</>
                                : <>Monthly avg {moneyOrUnknown(fyMonthlyAvg)} by invoice month (incl. this month)</>}
                            {fyYoy && (
                                <>
                                    {" · "}
                                    <span
                                        style={yoyTone(fyYoy.pct) === "gain" || yoyTone(fyYoy.pct) === "loss" ? {color: moneyColor(fyYoy.pct as number, CLR_GAIN, CLR_LOSS)} : undefined}
                                        title={yoyTitle(fyYoy, (n) => moneyOrUnknown(n, false))}
                                    >
                                        {yoyText(fyYoy.pct)} vs same days last FY
                                    </span>
                                </>
                            )}
                        </span>
                        {fyYoy?.note && (
                            <span className={style.kpiSub}>{hide ? maskAmountsInText(fyYoy.note, 500) : fyYoy.note}</span>
                        )}
                    </a>

                    <a
                        href="/freelance"
                        onClick={(e) => {
                            e.preventDefault();
                            navigate("/freelance");
                        }}
                        className={style.kpiTile}
                    >
                        <span className={style.kpiKicker}>Owed to you</span>
                        <span
                            className={style.kpiValue}
                            // ak-hpnu: the note can carry an amount; no hover text with Hide amounts on.
                            title={hide ? undefined : unpaidTotalINR?.note ?? undefined}
                        >
                            {unpaidTotalINR?.approx && !hide ? "≈ " : ""}
                            {moneyOrUnknown(unpaidTotalINR?.total ?? null)}
                        </span>
                        <span className={style.kpiSub} style={{color: overdueCount !== null && overdueCount > 0 ? CLR_WARN : "var(--color-neutral-500)"}}>
                            {overdueCount === null
                                ? "Overdue invoices: —"
                                : overdueCount > 0
                                    ? `${overdueCount} invoice${overdueCount === 1 ? "" : "s"} overdue`
                                    : "No overdue invoices"}
                        </span>
                    </a>

                    <a
                        href="/transactions"
                        onClick={(e) => {
                            e.preventDefault();
                            navigate("/transactions");
                        }}
                        className={style.kpiTile}
                    >
                        <span className={style.kpiKicker}>Ledger net · all accounts</span>
                        <span
                            className={style.kpiValue}
                            style={ledgerNet === null ? undefined : {color: moneyColor(ledgerNet, CLR_GAIN, CLR_LOSS)}}
                        >
                            {ledgerNet === null
                                ? "—"
                                : hide
                                    ? MASK
                                    : `${signedMoney(ledgerNet, {compact: true})}`}
                        </span>
                        <span className={style.kpiSub}>
                            {ledger === null
                                ? ledgerUnknownNote(ledgerFailed)
                                : `In ${money(ledger.in, hide, true)} · Out ${money(ledger.out, hide, true)}`}
                        </span>
                        {!hide && transfersExcludedText(ledgerTransfers, formatCompact) && (
                            <span className={style.kpiSub}>
                                {transfersExcludedText(ledgerTransfers, formatCompact)}
                            </span>
                        )}
                    </a>
                </section>

                {/* ── Wealth Digest + Recent activity (main column of split) ── */}
                <div className={style.splitRow}>
                    <section className={style.mainColumn}>
                        <div className={style.sectionHeader}>
                            <h4 className={style.sectionTitle}>From your Wealth Digest</h4>
                            {digestStale && (
                                <span style={{color: CLR_LOSS, fontSize: 12}}>
                                    Most recent successful digest
                                    {digestStaleSinceLabel ? ` · generation failing since ${digestStaleSinceLabel}` : ""}
                                </span>
                            )}
                        </div>
                        <div className={style.digestPanel} aria-busy={digestView === "loading" || undefined}>
                            {digestView === "loading" ? (
                                <div className={style.digestSkeleton} aria-label="Loading your Wealth Digest">
                                    <span/><span/><span/>
                                </div>
                            ) : digestView === "error" ? (
                                <p className={style.digestPulseEmpty} role="alert">
                                    Couldn't load your Wealth Digest.{" "}
                                    <button type="button" className={`btn btn-ghost ${style.digestRetry}`} onClick={() => void refreshDigest()}>
                                        Retry
                                    </button>
                                </p>
                            ) : pulseLede ? (
                                <p className={style.digestPulse}>
                                    <span className={style.digestPulseLabel}>Portfolio pulse.</span>{" "}
                                    {hide ? maskAmountsInText(pulseLede) : pulseLede}
                                </p>
                            ) : (
                                <p className={style.digestPulseEmpty}>
                                    Your Wealth Digest hasn't been generated yet — it runs once per
                                    day when the scheduler is healthy.
                                </p>
                            )}
                            {digestView === "ready" && (
                                <div className={style.digestCardsRow}>
                                    <div className={style.digestCard}>
                                        <span className={style.digestCardKicker}>
                                            Top action
                                            {topAction?.priority && (
                                                <span className="tag tag-outline" style={{fontSize: "max(9.5px, var(--touch-text-floor, 0px))", padding: "0 6px"}}>
                                                    {topAction.priority.replace(/^./, (c) => c.toUpperCase())}
                                                </span>
                                            )}
                                        </span>
                                        <span className={style.digestCardTitle}>
                                            {topAction?.title ? (hide ? maskAmountsInText(topAction.title) : topAction.title) : "No action pending"}
                                        </span>
                                        {topAction?.detail && (
                                            <span className={style.digestCardDetail}>{hide ? maskAmountsInText(topAction.detail) : topAction.detail}</span>
                                        )}
                                    </div>
                                    <div className={style.digestCard}>
                                        <span className={style.digestCardKicker}>
                                            Watch
                                            {topWatch?.severity && (
                                                <span style={{color: topWatch.severity === "critical" ? CLR_LOSS : topWatch.severity === "warning" ? CLR_WARN : "var(--color-neutral-400)", letterSpacing: "0.08em"}}>
                                                    {topWatch.severity.replace(/^./, (c) => c.toUpperCase())}
                                                </span>
                                            )}
                                        </span>
                                        <span className={style.digestCardTitle}>
                                            {topWatch?.title ? (hide ? maskAmountsInText(topWatch.title) : topWatch.title) : "Nothing to watch"}
                                        </span>
                                        {topWatch?.detail && (
                                            <span className={style.digestCardDetail}>{hide ? maskAmountsInText(topWatch.detail) : topWatch.detail}</span>
                                        )}
                                    </div>
                                </div>
                            )}
                            <div className={style.digestCta}>
                                <a
                                    href="/wealth-digest"
                                    onClick={(e) => {
                                        e.preventDefault();
                                        navigate("/wealth-digest");
                                    }}
                                    className="btn btn-primary"
                                    style={{fontSize: 13, textDecoration: "none"}}
                                >
                                    Open full digest
                                    <i className="ph ph-arrow-right"/>
                                </a>
                                {digestView === "ready" && (
                                    <span className={style.digestCtaSummary}>
                                        {(digest?.actions?.length || 0)} actions ·{" "}
                                        {(digest?.watch_items?.length || 0)} watch items
                                    </span>
                                )}
                            </div>
                        </div>

                        <div className={style.sectionHeader}>
                            <h4 className={style.sectionTitle}>Recent activity</h4>
                            <span className={style.sectionSub}>Across your ledger and invoices</span>
                        </div>
                        <div className={style.activityList} aria-busy={activityView.kind === "loading"}>
                            {activityView.kind === "loading" ? (
                                <span className={style.activityEmpty}>Loading recent activity…</span>
                            ) : activityView.kind === "failed" ? (
                                <span className={style.activityEmpty} role="alert">
                                    Couldn't load recent activity.{" "}{activityRetry}
                                </span>
                            ) : activityView.kind === "empty" ? (
                                <span className={style.activityEmpty}>
                                    No recent activity found.
                                </span>
                            ) : (
                                activity.map((r) => (
                                    <a
                                        key={r.id}
                                        href={r.href}
                                        onClick={(e) => {
                                            e.preventDefault();
                                            navigate(r.href);
                                        }}
                                        className={style.activityRow}
                                    >
                                        <span className={style.activityIcon}>
                                            <i className={`ph ${r.icon}`}/>
                                        </span>
                                        <span className={style.activityBody}>
                                            <span className={style.activityTitle}>{r.title}</span>
                                            <span className={style.activitySub}>{r.sub}</span>
                                        </span>
                                        <span className={style.activityMeta}>
                                            <span className={style.activityAmt} style={{color: r.color}}>
                                                {r.amt}
                                            </span>
                                            {r.badge && (
                                                <span
                                                    className={style.activityBadge}
                                                    style={{color: r.badgeFg, background: r.badgeBg}}
                                                >
                                                    {r.badge}
                                                </span>
                                            )}
                                        </span>
                                    </a>
                                ))
                            )}
                            {activityView.kind === "list" && activityView.partial && (
                                <span className={style.activityPartial} role="status">
                                    Some activity couldn't load.{" "}{activityRetry}
                                </span>
                            )}
                        </div>
                    </section>

                    {/* ── right rail ── */}
                    <aside className={style.rightRail}>
                        {/* ak-ops3: real balances (BOI SB + sweep deposits), liabilities apart. */}
                        {/* ak-glom (BE ak-lg69): net worth (complete-only) + review hub. */}
                        <NetWorthCard reloadKey={reloadTick}/>
                        <ReviewHub/>
                        <AccountsCard hidden={hide} reloadKey={reloadTick}/>
                        <span className={style.railKicker}>Quick start</span>
                        <div className={style.quickGrid}>
                            {quickStart.map((q) => (
                                <a
                                    key={q.label}
                                    href={q.href}
                                    onClick={(e) => {
                                        e.preventDefault();
                                        navigate(q.href);
                                    }}
                                    className={style.quickTile}
                                >
                                    <i className={`ph ${q.icon} ${style.quickIcon}`}/>
                                    <span className={style.quickLabel}>{q.label}</span>
                                    <span className={style.quickSub}>{q.sub}</span>
                                </a>
                            ))}
                        </div>
                        <span className={`${style.railKicker} ${style.railKickerSpaced}`}>Jump to</span>
                        <div className={style.areasList}>
                            {areas.map((a) => (
                                <a
                                    key={a.label}
                                    href={a.href}
                                    onClick={(e) => {
                                        e.preventDefault();
                                        navigate(a.href);
                                    }}
                                    className={style.areaRow}
                                >
                                    <i className={`ph ${a.icon} ${style.areaIcon}`}/>
                                    <span className={style.areaBody}>
                                        <span className={style.areaLabel}>{a.label}</span>
                                        <span className={style.areaSub} style={{color: a.subColor}}>{a.sub}</span>
                                    </span>
                                    <i className="ph ph-caret-right"/>
                                </a>
                            ))}
                        </div>
                    </aside>
                </div>
            </div>
            {/* ak-j8tc: reconciliation review drawer. Opened by the
                alerts-strip "Reconciliation · N issues to review"
                card. On successful resolve the dialog fires
                onResolved(id) which decrements the local count so
                the alert strip updates without a round-trip; the
                card auto-disappears when count hits 0 (per bead's
                "honest empty state" design). */}
            <ReconciliationDialog
                open={reconDialogOpen}
                onClose={() => setReconDialogOpen(false)}
                onResolved={() => {
                    setReconIssuesCount((prev) =>
                        prev === null ? null : Math.max(0, prev - 1),
                    );
                }}
            />
        </div>
    );
};

export default Home;
