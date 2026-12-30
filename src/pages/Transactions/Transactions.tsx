import {bankMonogram, bankName, isStatementRecord} from "../../utils/bankLabels.ts";
import {useCallback, useEffect, useLayoutEffect, useMemo, useState} from "react";
import TransactionFilters from "../../components/TransactionFilterComponent/TransactionFilters.tsx";
import {
    fetchStatementPasswordStatus,
    deleteFile,
    downloadFile,
    fetchFileDetails,
    fetchAccountBalances,
    fetchOptedBanks,
    fetchTransactions,
    fetchTransactionInsights,
    retryStatementEmail,
} from "../../services/transactionService.ts";
import CardLoadState from "../../components/CardLoadState/CardLoadState.tsx";
import {
    categoryAmountText,
    categoryBars,
    insightsFailurePhase,
    readInsights,
    RECURRING_CARD_MAX,
    recurringAmountText,
    recurringMeta,
    rowRecurringTitle,
    rowSeriesId,
    type InsightsPhase,
    type TxnInsights,
} from "../../utils/txnInsights.ts";
import {useSearchParams} from "react-router-dom";
import {NET_FLOW_HINT} from "../../utils/netFlowLabel.ts";
import {balanceText, moneyInAccountsView, type MoneyInAccountsView} from "../../utils/moneyInAccounts.ts";
import {refreshStatementAttention, useStatementAttention} from "../../services/statementAttentionStore.ts";
import {StatementAttentionPanel, StatementRetryActions} from "../../components/StatementAttention/StatementAttention.tsx";
import {
    gmailIdFromFileId,
    isTextRetryable,
    retryableGmailIds,
    retryOutcome,
    statementReasonCode,
    statementReasonLine,
} from "../../utils/statementAttention.ts";
import {getGoogleAuthUrl, getGoogleConnection} from "../../services/googleAuthService.ts";
import {openSignIn, watchForSignIn} from "../../utils/oauthWindow.ts";
import {oauthErrorMessage, serviceLabel} from "../../utils/oauthReturn.ts";
import {useFilterContext} from "../../contexts/FilterContext.tsx";
import CalendarComponent from "../../components/CalendarComponent/Calendar.tsx";
import {useUser} from "../../contexts/GlobalContext.tsx";
import {useFileFilterContext} from "../../contexts/FileFilterContext.tsx";
import FileDetailsCard from "../../components/FileDetailsCardComponent/FileDetailsCard.tsx";
import FileFilterCompact from "../../components/FileFilterComponent/FileFilterCompact.tsx";
import {ariaSortFor, LEDGER_SORT_COLUMNS, nextLedgerSort, sortIconFor, type LedgerSort} from "../../utils/txLedger.ts";
import {StatementPasswordsDialog} from "../../components/StatementsDialogs/StatementsDialogs.tsx";
import FileSummary from "../../components/FileSummaryComponent/FileSummary.tsx";
import AgentChat from "../../components/AgentChat/LazyAgentChat.tsx";
import TransactionDetailDrawer from "../../components/TransactionDetailDrawer/TransactionDetailDrawer.tsx";
import TransferReviewDialog from "../../components/TransferReview/TransferReviewDialog.tsx";
import {fetchPendingTransferPairs} from "../../services/transferPairService.ts";
import {maskAccountIds} from "../../utils/maskAccountIds.ts";
import useModalA11y from "../../hooks/useModalA11y.ts";
import {useAgentChatBridge} from "../../contexts/AgentChatBridgeContext.tsx";
import {useAgentDocked} from "../../hooks/useAgentDocked.ts";
import {useMainAssistantMutations} from "../../hooks/useMainAssistantMutations.ts";
import {useAppResume} from "../../hooks/useAppResume.ts";
import {useMessage} from "../../contexts/MessageContext.tsx";
import {formatCompact, formatCurrency, signedMoney} from "../../components/WealthDigest/formatters.ts";
import {formatLedgerDay, formatLedgerDayShort} from "../../utils/wireDate.ts";
import type {FileDetails, Transaction} from "../../utils/interfaces.ts";
import style from "./Transaction.module.scss";
import {draftCommand} from "../../utils/agentDraft";
import React, {useRef} from "react";
import {isOwnTransfer, TXN_NEUTRAL_COLOR, txnAmountText, txnDisplay, txnTone} from "../../utils/txnDirection.ts";
import {readTransferTotals, transfersExcludedText} from "../../utils/transferTotals.ts";
import AccountsCard from "../../components/AccountsCard/AccountsCard.tsx";
import {useAmountsHidden} from "../../contexts/PrivacyContext.tsx";
import useMenuKeyboard from "../../hooks/useMenuKeyboard.ts";
import {menuAlign, type MenuAlign} from "../../utils/menuAlign.ts";
import {canDeleteStatement, EMAIL_STATEMENT_DELETE_UNAVAILABLE, fileDeletedMessage} from "../../utils/fileDeleteMessage.ts";
import {repickById} from "../../utils/txnDetail.ts";
import {browserSaveEnv, saveBlobAs} from "../../utils/fileCardMeta.ts";
import {ledgerRowsLine, ledgerScope, ledgerView, readFileDetailsPage, readLedgerPage, shownScope, UNKNOWN_FIGURE, type LedgerFetch, type LedgerScope} from "../../utils/ledgerLoad.ts";
import {readEnumParam, withParams} from "../../utils/tabParams.ts";

/**
 * FE-8 (ak-ko52) Transactions page — Nocturne-native shell.
 * FE-14 (ak-4qgd) sidebar overhaul: moved LEFT → RIGHT, mode switcher +
 * GoogleComponent removed from sidebar, three new cards added
 * (Spend-by-category / Recurring / Ingestion connected-status).
 * FE-16 (ak-inli) ledger polish: columns reordered to Bank / Description
 * (+ inline Category chip) / Date / Amount; BankChip monospace component;
 * hide-amounts privacy toggle (ak-glom: now the app-wide switch, text mask);
 * detail-drawer "Links" section (Attach from Files + Link investment)
 * and "Find similar with assistant" CTA. The three new drawer actions
 * dispatch through the AgentChatBridge with pre-filled payloads — the
 * agent handles the actual linking/search behavior, so this is a UI-
 * surface wire with no new BE contract.
 * FE-15 (ak-v1f5) prompt strip + '+ Add' consolidation: on-page agent-
 * prompt strip ("Ask the Transactions assistant") sits at the top of
 * the main content with 3 sample prompt pills; '+ Add' menu in the
 * filter bar consolidates Scan / Import / Sync Email ingestion
 * triggers. All pills + menu options dispatch via AgentChatBridge
 * (same pattern as the ak-inli drawer Links — single bridge contract
 * handles discovery/attach/trigger intents). ModeSelectorComponent's
 * FieldSelector.tsx deleted (orphan after ak-4qgd's ModeToggle).
 *
 * Replaces the pre-FE-8 composition (MUI Drawer + TablePagination + MUI
 * TransactionCard). The row rendering is inlined so FE-8 can hit its
 * density target (brief 05 pain point: 11.5K-row surface needs tight
 * rows) + wire row-click to the new transaction detail drawer + carry a
 * Category/Tag placeholder slot without touching the TransactionCard
 * component (out of scope).
 *
 * Preserved wiring (no regression):
 * - `refreshTransactions` / `refreshFileDetails` / `handleAgentMutation`
 *   logic byte-identical to pre-FE-8 — only the render surface changes.
 * - Mode switching (transaction vs file ingestion) preserved — the toggle
 *   moved from sidebar FieldSelector to a compact Nocturne segment
 *   control at the top of the main content (ak-4qgd requirement: mode
 *   switcher is NOT in the sidebar per design, but file mode must stay
 *   accessible).
 * - CalendarComponent / FileDetailsCard / FileFilterCompact /
 *   FileSummary / TransactionFilters / AgentChat all untouched.
 *   (ak-71dv slice 8: the MUI SortedBy footer is gone; ledger headers sort.)
 *
 * §23 rules honored:
 * - §2 CONSUME-not-recompute: Credit/Debit/Net hero reads `credits`/
 *   `debits` directly from `FilterContext.state.transactions` — no FE
 *   re-derivation. Net = credit - debit (same convention as pre-FE-8
 *   `TransactionSummary.tsx`). The Spend-by-category + Recurring cards
 *   are SAMPLE data per ak-4qgd (BE not yet enriched) — explicitly
 *   labeled with "Sample" chips per the FE-3 stub convention.
 * - §4 PII containment: the detail drawer surfaces amount + bank + date
 *   + details string + reference ID only. **Raw email body / receipt
 *   contents are NOT rendered by default.** Any future "View email"
 *   affordance is reveal-on-explicit-action (not inlined here).
 * - §5 confirm-gate: File-mode delete flows through the same message
 *   payload pattern pre-FE-8 used; destructive-tool confirms are owned
 *   by FE-7's AgentChat variant system.
 * - §6 INR formatting: shared `formatCurrency`/`formatCompact` + SCSS
 *   tabular-nums.
 * - §10 receipts / auto-export: no auto-copy / auto-export of raw
 *   contents. The pre-FE-8 Download flow (file-mode) is preserved
 *   unchanged — it only downloads what the user explicitly clicked.
 */

// ak-5aw4: bank labels + the statements allow-list come from
// utils/bankLabels (shared map incl. the ak-iu8i banks); no local copies.

// ak-9z54: ledger memo masking — memo mode + design "9000••••1111" format.
const MEMO_MASK = {memo: true, keepFirst4: true} as const;

// ak-3qom: shown in place of any amount while "Hide amounts" is on.
const AMOUNT_MASK = "₹ ••••";
/**
 * Up to here the page uses the mobile layout: the rail is an overlay and the
 * transaction detail overlays the page; wider, the rail is a column and the
 * detail docks (ak-fbvd: one breakpoint for both; matches the SCSS 1000px).
 */
const MOBILE_MAX_WIDTH = 1000;
const CLR_GAIN = "oklch(0.80 0.13 155)";
const CLR_LOSS = "oklch(0.74 0.15 25)";

/**
 * Nocturne-native pagination — replaces MUI `<TablePagination>`. Same
 * contract (page/count/rowsPerPage/onPageChange/onRowsPerPageChange).
 */
interface NocturnePagerProps {
    page: number;
    count: number;
    rowsPerPage: number;
    onPageChange: (page: number) => void;
    onRowsPerPageChange: (rows: number) => void;
    /** ak-71dv: the design says "Rows per page" on the ledger, "Rows" on Statements. */
    rowsLabel?: string;
}

const NocturnePager: React.FC<NocturnePagerProps> = ({
    page,
    count,
    rowsPerPage,
    onPageChange,
    onRowsPerPageChange,
    rowsLabel = 'Rows',
}) => {
    const totalPages = Math.max(1, Math.ceil(count / Math.max(rowsPerPage, 1)));
    const curPage = Math.min(page, totalPages - 1);
    const fromRow = count === 0 ? 0 : curPage * rowsPerPage + 1;
    const toRow = Math.min(count, (curPage + 1) * rowsPerPage);
    return (
        <div className={style.pager}>
            <label className={style.pagerSize}>
                <span>{rowsLabel}</span>
                <select
                    value={rowsPerPage}
                    onChange={(e) => onRowsPerPageChange(Number(e.target.value) || 100)}
                    className={style.pagerSelect}
                >
                    {/* The BE clamps the list limit to 200 (ak-d06w); a 500
                        option would label "1 – 500" over 200 rows. */}
                    {[25, 50, 100, 200].map((n) => (
                        <option key={n} value={n}>{n}</option>
                    ))}
                </select>
            </label>
            <span className={style.pagerRange}>
                {fromRow.toLocaleString("en-IN")} – {toRow.toLocaleString("en-IN")} of {count.toLocaleString("en-IN")}
            </span>
            <div className={style.pagerNav}>
                <button
                    type="button"
                    className={`btn btn-icon ${style.pagerBtn}`}
                    onClick={() => onPageChange(Math.max(0, curPage - 1))}
                    disabled={curPage <= 0}
                    aria-label="Previous page"
                >
                    <i className="ph ph-caret-left"/>
                </button>
                <span className={style.pagerPos}>
                    Page {curPage + 1} / {totalPages}
                </span>
                <button
                    type="button"
                    className={`btn btn-icon ${style.pagerBtn}`}
                    onClick={() => onPageChange(Math.min(totalPages - 1, curPage + 1))}
                    disabled={curPage >= totalPages - 1}
                    aria-label="Next page"
                >
                    <i className="ph ph-caret-right"/>
                </button>
            </div>
        </div>
    );
};

/**
 * ak-4qgd → ak-xf9o: Spend by category + Recurring now read GET
 * /transactions/insights (ak-2jsl): the user's own categories over the same
 * rows as Out, and the BE's recurring-debit detector. Only an older BE
 * without the endpoint (404) still shows the labelled Sample cards below.
 */
const SAMPLE_CATEGORIES: {label: string; share: number; color: string}[] = [
    {label: "Food & dining",   share: 28, color: "var(--color-accent-500)"},
    {label: "Transport",       share: 18, color: "var(--color-accent-700)"},
    {label: "Bills & rent",    share: 24, color: "var(--color-accent-300)"},
    {label: "Shopping",        share: 12, color: "var(--color-accent-2-500)"},
    {label: "Other",           share: 18, color: "var(--color-neutral-500)"},
];

const SAMPLE_RECURRING: {vendor: string; cadence: string; nextAt: string; amount: number}[] = [
    {vendor: "Netflix",          cadence: "Monthly", nextAt: "5 Dec",   amount: 649},
    {vendor: "Rent · landlord",  cadence: "Monthly", nextAt: "1 Dec",   amount: 42000},
    {vendor: "AWS",              cadence: "Monthly", nextAt: "12 Dec",  amount: 1820},
];

interface InsightsCardProps {
    phase: InsightsPhase;
    data: TxnInsights | null;
    hidden: boolean;
    onRetry: () => void;
}

const SpendByCategoryCard: React.FC<InsightsCardProps> = ({phase, data, hidden, onRetry}) => {
    if (phase === "unsupported") {
        return (
            <div className={style.sideCard}>
                <div className={style.sideCardHeader}>
                    <h5 className={style.sideCardTitle}>Spend by category</h5>
                    <span className={style.sampleChip}>Sample</span>
                </div>
                <div className={style.catChart} role="list" aria-label="Spend breakdown by category">
                    {SAMPLE_CATEGORIES.map((c) => (
                        <div key={c.label} className={style.catRow} role="listitem">
                            <div className={style.catLabel}>
                                <span className={style.catSwatch} style={{background: c.color}}/>
                                <span className={style.catLabelText}>{c.label}</span>
                                <span className={style.catPct}>{c.share}%</span>
                            </div>
                            <div className={style.catBar}>
                                <div className={style.catBarFill} style={{width: `${c.share}%`, background: c.color}}/>
                            </div>
                        </div>
                    ))}
                </div>
                <span className={style.sideCardHint}>Last 30 days · categories are estimates</span>
            </div>
        );
    }
    const bars = data ? categoryBars(data.spend) : [];
    return (
        <section className={style.sideCard} aria-label="Spend by category" aria-busy={phase === "loading" || undefined}>
            <div className={style.sideCardHeader}>
                <h5 className={style.sideCardTitle}>Spend by category</h5>
            </div>
            {phase !== "ready" || !data ? (
                <CardLoadState phase={phase === "loading" ? "loading" : "error"} what="spend by category" onRetry={onRetry}/>
            ) : bars.length === 0 ? (
                <span className={style.sideCardHint}>No spending in the last 30 days.</span>
            ) : (
                <div className={style.catChart} role="list" aria-label="Spend breakdown by category">
                    {bars.map((c) => (
                        <div key={c.key} className={style.catRow} role="listitem" title={`${c.sharePct}% of spend`}>
                            <div className={style.catLabel}>
                                <span className={style.catLabelText}>{c.label}</span>
                                <span className={style.catPct}>{categoryAmountText(c.amount, hidden, AMOUNT_MASK, formatCurrency)}</span>
                            </div>
                            <div className={style.catBar}>
                                <div className={style.catBarFill} style={{width: c.width, background: "var(--color-accent-600)"}}/>
                            </div>
                        </div>
                    ))}
                </div>
            )}
            {phase === "ready" && data && (
                <span className={style.sideCardHint}>Last 30 days · your categories · own transfers excluded</span>
            )}
        </section>
    );
};

const RecurringCard: React.FC<InsightsCardProps> = ({phase, data, hidden, onRetry}) => {
    if (phase === "unsupported") {
        return (
            <div className={style.sideCard}>
                <div className={style.sideCardHeader}>
                    <h5 className={style.sideCardTitle}>Recurring</h5>
                    <span className={style.sampleChip}>Sample</span>
                </div>
                <ul className={style.recurList}>
                    {SAMPLE_RECURRING.map((r) => (
                        <li key={r.vendor} className={style.recurItem}>
                            <div className={style.recurLeft}>
                                <span className={style.recurVendor}>{r.vendor}</span>
                                <span className={style.recurMeta}>{r.cadence} · next {r.nextAt}</span>
                            </div>
                            <span className={style.recurAmount}>{hidden ? AMOUNT_MASK : `₹${formatCurrency(r.amount)}`}</span>
                        </li>
                    ))}
                </ul>
                <span className={style.sideCardHint}>Candidate recurring debits · BE detector pending</span>
            </div>
        );
    }
    const series = data?.recurring ?? [];
    const shown = series.slice(0, RECURRING_CARD_MAX);
    const more = series.length - shown.length;
    return (
        <section className={style.sideCard} aria-label="Recurring" aria-busy={phase === "loading" || undefined}>
            <div className={style.sideCardHeader}>
                <i className={`ph ph-repeat ${style.recurHeadIcon}`} aria-hidden="true"/>
                <h5 className={style.sideCardTitle}>Recurring</h5>
            </div>
            {phase !== "ready" || !data ? (
                <CardLoadState phase={phase === "loading" ? "loading" : "error"} what="recurring payments" onRetry={onRetry}/>
            ) : shown.length === 0 ? (
                <span className={style.sideCardHint}>No recurring debits found yet.</span>
            ) : (
                <ul className={style.recurList}>
                    {shown.map((r) => (
                        <li key={r.id} className={style.recurItem}>
                            <div className={style.recurLeft}>
                                <span className={style.recurVendor}>{r.label}</span>
                                <span className={style.recurMeta}>{recurringMeta(r)}</span>
                            </div>
                            <span className={style.recurAmount} title={!hidden && r.amountVaries ? "Typical amount; it varies" : undefined}>
                                {recurringAmountText(r, hidden, AMOUNT_MASK, formatCurrency)}
                            </span>
                        </li>
                    ))}
                </ul>
            )}
            {phase === "ready" && data && (
                <span className={style.sideCardHint}>
                    {more > 0 ? `+${more} more · ` : ""}Active recurring debits
                </span>
            )}
        </section>
    );
};

/**
 * ak-4qgd → ak-wfur: Ingestion-sources card per the 2026-11-24 design.
 * ak-n18d: status from GET /google/status?purpose=gmail|gdrive and sign-in
 * through the server (GET /google/auth-url; the server holds the client
 * secret and does the code exchange). In a tab the page redirects and comes
 * back to /home?google=… (App.tsx); in the installed app the sign-in opens in
 * its own window and this card watches for it to land. The Google app is in
 * Testing mode, so Google asks for a reconnect every 7 days. The "Statement
 * PDF passwords" row opens the passwords dialog (saving stubbed, ak-3rwh).
 */
type IngestionStatus = "success" | "error" | "reconnect" | "loading";

const IngestionStatusCard: React.FC<{onOpenPasswords: () => void; pwRev: number}> = ({onOpenPasswords, pwRev}) => {
    const {setPayload} = useMessage();
    const [gmailStatus, setGmailStatus] = useState<IngestionStatus>("loading");
    // ak-3rwh status (never a secret). null = endpoint unavailable → no label.
    const [pwSummary, setPwSummary] = useState<string | null>(null);
    const [pwWarn, setPwWarn] = useState(false);

    useEffect(() => {
        let live = true;
        fetchStatementPasswordStatus()
            .then((rows) => {
                if (!live || !Array.isArray(rows)) return;
                const waiting = rows.filter((r) => r.needsPassword).length;
                const set = rows.filter((r) => r.hasPassword).length;
                setPwWarn(waiting > 0);
                setPwSummary(waiting > 0 ? `${waiting} waiting` : set > 0 ? `${set} set` : "Not set");
            })
            .catch(() => {
                if (live) setPwSummary(null);
            });
        return () => {
            live = false;
        };
    }, [pwRev]);
    const [gdriveStatus, setGdriveStatus] = useState<IngestionStatus>("loading");

    /** Refresh one row; resolves true when connected. */
    const check = useCallback(async (which: "gmail" | "gdrive"): Promise<boolean> => {
        const setter = which === "gmail" ? setGmailStatus : setGdriveStatus;
        try {
            const status = await getGoogleConnection(which);
            setter(status.connected ? "success" : status.reason === "reconnect_required" ? "reconnect" : "error");
            return status.connected;
        } catch {
            setter("error");
            return false;
        }
    }, []);

    useEffect(() => {
        void check("gmail");
        void check("gdrive");
    }, [check]);

    const stopWatch = useRef<Partial<Record<"gmail" | "gdrive", () => void>>>({});
    useEffect(() => {
        const watches = stopWatch.current;
        return () => Object.values(watches).forEach((stop) => stop?.());
    }, []);

    // Called straight from the tap (the installed app opens the window before any await).
    const connect = (which: "gmail" | "gdrive") => {
        const label = serviceLabel("google", which);
        let notConfigured = false;
        void openSignIn(async (mode) => {
            try {
                const res = await getGoogleAuthUrl(which, mode);
                return typeof res?.url === "string" && res.url ? res.url : null;
            } catch (error) {
                const data = (error as {response?: {data?: {reason?: unknown}}})?.response?.data;
                notConfigured = data?.reason === "not_configured";
                return null;
            }
        }).then((result) => {
            if (result === "popup") {
                stopWatch.current[which]?.();
                stopWatch.current[which] = watchForSignIn(() => check(which), (connected) => {
                    stopWatch.current[which] = undefined;
                    if (connected) setPayload({type: "success", message: `${label} connected.`});
                });
            } else if (result === "failed") {
                setPayload({
                    type: "error",
                    message: notConfigured ? oauthErrorMessage(label, "not_configured") : `Couldn't start the ${label} sign-in. Try again.`,
                });
            }
        });
    };

    const row = (
        which: "gmail" | "gdrive",
        label: string,
        icon: string,
        status: IngestionStatus,
    ) => {
        const connected = status === "success";
        const loading = status === "loading";
        const reconnect = status === "reconnect";
        const toneClass = loading ? style.ingestPending : connected ? style.ingestOk : style.ingestOff;
        return (
            <div className={style.ingestRow} key={which}>
                <i className={`ph ${icon} ${style.ingestIcon}`} aria-hidden="true"/>
                <span className={style.ingestName}>{label}</span>
                <span className={`${style.ingestStatus} ${toneClass}`}>
                    <span className={style.ingestDot} aria-hidden="true"/>
                    {loading ? "Checking…" : connected ? "Connected" : reconnect ? "Reconnect needed" : "Not connected"}
                </span>
                {!loading && !connected && (
                    <button
                        type="button"
                        onClick={() => connect(which)}
                        className={`btn btn-secondary ${style.ingestConnectBtn}`}
                    >
                        {reconnect ? "Reconnect" : "Connect"}
                    </button>
                )}
            </div>
        );
    };

    return (
        <div className={style.ingestCard}>
            <span className={style.ingestTitle}>Ingestion sources</span>
            {row("gmail", "Gmail", "ph-envelope-simple", gmailStatus)}
            {row("gdrive", "Google Drive", "ph-google-drive-logo", gdriveStatus)}
            {(gmailStatus === "reconnect" || gdriveStatus === "reconnect") && (
                <span className={style.sideCardHint}>
                    Google needs you to reconnect every 7 days while the Akkountant Google app is in Testing.
                </span>
            )}
            <button type="button" className={style.ingestPwBtn} onClick={onOpenPasswords}>
                <i className="ph ph-key" aria-hidden="true"/>
                <span className={style.ingestPwLabel}>Statement PDF passwords</span>
                {pwSummary && (
                    <span className={pwWarn ? style.ingestPwWarn : style.ingestPwCount}>{pwSummary}</span>
                )}
            </button>
        </div>
    );
};

/**
 * ak-4qgd: compact Nocturne mode-toggle. Replaces the sidebar
 * FieldSelector (MUI IconButton pair) with a native segment control
 * at the top of the main content. Preserves the Transactions ↔ Files
 * switch per SAFE constraint (removing FieldSelector from the sidebar
 * would strand the file-ingestion view otherwise).
 */
/**
 * ak-f5vf: bank monogram tile for the ledger's first column (design:
 * 26px mono tile; full bank name sits under the description).
 */
const BankMono: React.FC<{bank: string | null | undefined}> = ({bank}) => (
    <span className={style.bankMono} title={bankName(bank)}>
        {bankMonogram(bank)}
    </span>
);

/**
 * ak-f5vf / ak-4msw: ledger date per design — "Thu, Oct 1, 2026".
 * Prod rows arrive as Flask HTTP-dates of naive IST datetimes
 * ("Thu, 01 Oct 2026 23:30:00 GMT", where "GMT" is mislabelled IST wall
 * time), so the calendar day is read from the string's fields, never via a
 * timezone conversion (utils/wireDate). Unparseable → "—".
 */
function formatLedgerDate(date: string | null | undefined): string {
    return formatLedgerDay(date) ?? "—";
}

/**
 * ak-v1f5 → ak-f5vf: assistant omni bar (design: one input + prompt
 * chips on a single surface, first on the page). Enter sends the text
 * through the shared AgentChatBridge (same imperative-bridge pattern as
 * the drawer Links) — zero new BE contract. ak-71dv slice 5: a chip only
 * fills the input; the user presses Enter to send.
 */
// ak-0l9f (ak-v7mb inventory): only prompts a Transactions tool can answer.
// The unreconciled-list prompt had no tool; recurring charges have no
// dedicated tool, so that one asks for what fetch_transactions can show.
const SAMPLE_PROMPTS: string[] = [
    "What did I spend on groceries last month?",
    "Show my largest debits this week.",
    "List charges that repeat in my last 90 days of transactions.",
];

const AgentOmniBar: React.FC<{onSend: (payload: string) => void}> = ({onSend}) => {
    const [q, setQ] = useState("");
    const inputRef = useRef<HTMLInputElement | null>(null);
    const fill = (text: string) => {
        setQ(text);
        requestAnimationFrame(() => {
            const el = inputRef.current;
            if (!el) return;
            el.focus();
            el.setSelectionRange(text.length, text.length);
        });
    };
    const send = (text: string) => {
        const t = text.trim();
        if (!t) return;
        onSend(t);
        setQ("");
    };
    return (
        <section className={style.omni}>
            <i className={`ph ph-sparkle ${style.omniIcon}`} aria-hidden="true"/>
            <input
                ref={inputRef}
                value={q}
                onChange={(e) => setQ(e.target.value)}
                onKeyDown={(e) => {
                    // ak-glom a11y: don't send mid IME composition.
                    if (e.key === "Enter" && !e.nativeEvent.isComposing) send(q);
                }}
                placeholder="Ask the Transactions assistant — it searches your whole ledger"
                aria-label="Ask the Transactions assistant"
                className={style.omniInput}
            />
            <div className={style.omniPills} role="group" aria-label="Sample prompts">
                {SAMPLE_PROMPTS.map((p) => (
                    <button
                        key={p}
                        type="button"
                        onClick={() => fill(p)}
                        className={style.promptPill}
                        title={p}
                    >
                        {p.length > 34 ? `${p.slice(0, 32)}…` : p}
                    </button>
                ))}
            </div>
        </section>
    );
};

/**
 * ak-v1f5: '+ Add' consolidation menu.
 *
 * Replaces the FieldSelector + scattered scan/statement/email-sync
 * entrypoints with a single filter-bar button that opens a 3-option
 * menu. Each option dispatches via AgentChatBridge with a
 * pre-filled intent — the agent's tool-use layer handles the actual
 * scanner / upload / email-sync, so no new BE contract.
 *
 * Accessibility:
 * - `aria-haspopup="menu"` + `aria-expanded` on the trigger
 * - `role="menu"` on the panel, `role="menuitem"` on each option
 * - Click-outside close via document-level pointerdown listener while
 *   open, scoped by a ref so the trigger click isn't double-handled
 * - Esc-to-close inline
 */
interface AddMenuOption {
    label: string;
    icon: string;
    payload: string;
}
// ak-0l9f (ak-v7mb inventory): "Scan receipt" is gone (no tool can open a
// scanner). Importing works for a statement PDF attached in the chat
// (ingest_statement_attachment), so the prompt asks for exactly that.
const ADD_MENU_OPTIONS: AddMenuOption[] = [
    {
        label: "Import statement PDF",
        icon: "ph-file-arrow-up",
        payload: "I want to import a bank statement PDF. I'll attach it in this chat.",
    },
    {
        label: "Sync email",
        icon: "ph-envelope-simple",
        payload: "Sync my Gmail inbox for new transactions from the last 30 days.",
    },
];

const AddMenu: React.FC<{onPick: (payload: string) => void}> = ({onPick}) => {
    const [open, setOpen] = useState<boolean>(false);
    const wrapRef = useRef<HTMLDivElement | null>(null);
    // ak-glom a11y: focus into the menu, arrow keys, Esc returns to the button.
    const triggerRef = useRef<HTMLButtonElement | null>(null);
    const panelRef = useRef<HTMLDivElement | null>(null);
    const closeMenu = useCallback(() => setOpen(false), []);
    useMenuKeyboard(open, panelRef, triggerRef, closeMenu);
    // ak-7fre: anchor by available space (the bottom sheet under 600px
    // ignores it). Measured before paint so it never flashes off-screen.
    const [align, setAlign] = useState<MenuAlign>("end");
    useLayoutEffect(() => {
        if (!open || !triggerRef.current || !panelRef.current) return;
        const t = triggerRef.current.getBoundingClientRect();
        setAlign(menuAlign(t.left, t.right, panelRef.current.offsetWidth, window.innerWidth));
    }, [open]);

    // Click-outside + Esc close. Only wired while open to keep idle
    // document listeners at zero — matches the detail-drawer pattern.
    useEffect(() => {
        if (!open) return;
        const onDoc = (e: Event) => {
            const target = e.target as Node | null;
            if (wrapRef.current && target && !wrapRef.current.contains(target)) {
                setOpen(false);
            }
        };
        // Esc while focus is still on the trigger (the menu handles its own keys).
        const onKey = (e: KeyboardEvent) => {
            if (e.key === "Escape") setOpen(false);
        };
        document.addEventListener("pointerdown", onDoc);
        document.addEventListener("keydown", onKey);
        return () => {
            document.removeEventListener("pointerdown", onDoc);
            document.removeEventListener("keydown", onKey);
        };
    }, [open]);

    return (
        <div className={style.addMenuWrap} ref={wrapRef}>
            <button
                ref={triggerRef}
                type="button"
                onClick={() => setOpen((v) => !v)}
                onKeyDown={(e) => {
                    if (e.key === "ArrowDown" && !open) {
                        e.preventDefault();
                        setOpen(true);
                    }
                }}
                className={`btn btn-primary ${style.addMenuBtn}`}
                aria-haspopup="menu"
                aria-expanded={open}
            >
                <i className="ph ph-plus" aria-hidden="true"/>
                <span>Add</span>
            </button>
            {/* Phone: the panel is a bottom sheet, so it gets a scrim (CSS
                hides it above 600px). Inside wrapRef, so it closes itself. */}
            {open && <div className={style.addMenuBackdrop} aria-hidden="true" onClick={() => setOpen(false)}/>}
            {open && (
                <div className={style.addMenuPanel} data-align={align} role="menu" aria-label="Add" ref={panelRef}>
                    {ADD_MENU_OPTIONS.map((opt) => (
                        <button
                            key={opt.label}
                            type="button"
                            role="menuitem"
                            tabIndex={-1}
                            onClick={() => {
                                setOpen(false);
                                onPick(opt.payload);
                            }}
                            className={style.addMenuItem}
                        >
                            <i className={`ph ${opt.icon}`} aria-hidden="true"/>
                            <span>{opt.label}</span>
                        </button>
                    ))}
                </div>
            )}
        </div>
    );
};

interface ModeToggleProps {
    transactionMode: boolean;
    onSet: (next: boolean) => void;
    sub: string;
}
// ak-wfur: Transactions / Statements segmented toggle + mode subtitle
// (design: "Ledger or statements" tablist, Files renamed to Statements).
const ModeToggle: React.FC<ModeToggleProps> = ({transactionMode, onSet, sub}) => (
    <div className={style.modeRow}>
        {/* ak-glom a11y: roving tabindex + Left/Right/Home/End switch tabs (WAI-ARIA tabs). */}
        <div
            className={style.modeToggle}
            role="tablist"
            aria-label="Ledger or statements"
            onKeyDown={(e) => {
                const toLedger = e.key === "ArrowLeft" || e.key === "Home";
                const toStatements = e.key === "ArrowRight" || e.key === "End";
                if (!toLedger && !toStatements) return;
                e.preventDefault();
                onSet(toLedger);
                const tabs = e.currentTarget.querySelectorAll<HTMLElement>('[role="tab"]');
                tabs[toLedger ? 0 : 1]?.focus();
            }}
        >
            <button
                type="button"
                role="tab"
                aria-selected={transactionMode}
                tabIndex={transactionMode ? 0 : -1}
                onClick={() => onSet(true)}
                className={`${style.modeToggleBtn} ${transactionMode ? style.modeToggleBtnActive : ""}`}
            >
                <i className="ph ph-receipt" aria-hidden="true"/>
                <span>Transactions</span>
            </button>
            <button
                type="button"
                role="tab"
                aria-selected={!transactionMode}
                tabIndex={transactionMode ? -1 : 0}
                onClick={() => onSet(false)}
                className={`${style.modeToggleBtn} ${!transactionMode ? style.modeToggleBtnActive : ""}`}
            >
                <i className="ph ph-file-arrow-down" aria-hidden="true"/>
                <span>Statements</span>
            </button>
        </div>
        <span className={style.modeSub}>{sub}</span>
    </div>
);

const Transactions = () => {
    const {state, dispatch} = useFilterContext();
    const {state: fileState, dispatch: fileDispatch} = useFileFilterContext();
    const {setTransactionMode, optedBanks, setOptedBanks, user} = useUser();
    const [sidebarOpen, setSidebarOpen] = useState<boolean>(false);
    const [detailTx, setDetailTx] = useState<Transaction | null>(null);
    // ak-wfur: Statement PDF passwords dialog. `openPasswords(bank)` is the
    // single entry point (rail card today; ak-az5r's unlock_failed later).
    const [passwordsFor, setPasswordsFor] = useState<{open: boolean; bank?: string}>({open: false});
    const openPasswords = useCallback((bank?: string) => setPasswordsFor({open: true, bank}), []);
    const [pwRev, setPwRev] = useState(0);
    const {setPayload} = useMessage();

    // ak-az5r: statements the mail run stopped retrying (shared with Home +
    // the header bell). Retry → POST /retryStatementEmail.
    const statementAttention = useStatementAttention();
    const retryable = useMemo(() => retryableGmailIds(statementAttention), [statementAttention]);
    const agedOutIds = useMemo(
        () => new Set((statementAttention?.agedOut ?? []).map((e) => e.gmail_id)),
        [statementAttention],
    );
    const [retrying, setRetrying] = useState<ReadonlySet<string>>(new Set());
    useEffect(() => {
        void refreshStatementAttention();
    }, []);
    // ak-inli: AgentChatBridge handle — used by the three drawer actions
    // (Attach from Files / Link investment / Find similar with assistant)
    // to open the agent drawer with a pre-filled payload instead of
    // adding three bespoke endpoints.
    const {setCommand: setAgentCommand} = useAgentChatBridge();

    // ak-inli: column-level hide-amounts privacy toggle. Starts REVEALED
    // (default-visible) since the Transactions page is already behind the
    // auth gate; the toggle exists for over-the-shoulder / screen-share
    // scenarios. Click the Amount column header → blur all amount cells;
    // click again → reveal.
    // ak-glom: app-wide, persistent (contexts/PrivacyContext); was page-local.
    const {amountsHidden, toggleAmountsHidden} = useAmountsHidden();
    // ak-9z54: account / reference numbers in memos are masked by default
    // (design "Show account numbers"). Component state only — never persisted,
    // resets on unmount. Memo mode never masks amounts (ak-ojuw#2).
    const [revealIds, setRevealIds] = useState<boolean>(false);
    // ak-bgbh: own-account transfer pairs waiting for review (ak-2oln).
    // null = unknown (endpoint missing / failed) → no entry point shown.
    const [pendingTransfers, setPendingTransfers] = useState<number | null>(null);
    const [transferReviewOpen, setTransferReviewOpen] = useState(false);
    const refreshPendingTransfers = useCallback(() => {
        fetchPendingTransferPairs(1, 0)
            .then((r) => setPendingTransfers(r.total))
            .catch(() => setPendingTransfers(null));
    }, []);
    useEffect(() => {
        refreshPendingTransfers();
    }, [refreshPendingTransfers]);
    // ak-xf9o: rail Spend by category + Recurring (one read for both cards and
    // the per-row Recurring icon). Bumped after any write that can move them.
    const [insightsRev, setInsightsRev] = useState(0);
    const [insightsPhase, setInsightsPhase] = useState<InsightsPhase>("loading");
    const [insights, setInsights] = useState<TxnInsights | null>(null);
    useEffect(() => {
        let live = true;
        fetchTransactionInsights(30)
            .then((raw) => {
                if (!live) return;
                const read = readInsights(raw);
                if (read) {
                    setInsights(read);
                    setInsightsPhase("ready");
                } else {
                    // A malformed body is a failed load; figures already shown stay.
                    setInsightsPhase((p) => (p === "ready" ? "ready" : "error"));
                }
            })
            .catch((e) => {
                if (!live) return;
                const failed = insightsFailurePhase(e);
                setInsightsPhase((p) => (p === "ready" && failed === "error" ? "ready" : failed));
                if (failed === "unsupported") setInsights(null);
            });
        return () => {
            live = false;
        };
    }, [insightsRev]);
    const reloadInsights = useCallback(() => setInsightsRev((r) => r + 1), []);
    const retryInsights = useCallback(() => {
        setInsightsPhase("loading");
        reloadInsights();
    }, [reloadInsights]);
    const recurringSeries = insightsPhase === "ready" ? insights?.recurring ?? [] : [];
    const memoText = (details: string | null | undefined): string =>
        revealIds ? (details ?? "") : maskAccountIds(details, MEMO_MASK);
    // ak-gypr: set when the BE capped a bank-filtered statements scan, so
    // the "of N" count is not presented as complete. null = not capped.
    const [fileScanCap, setFileScanCap] = useState<number | null>(null);
    // ak-86w4 (fkqi F8/F15): the file-details load state, as for the ledger.
    // The file context starts at [] / 0, which read as "0 Statements" and
    // "No files found" while loading and after a failure.
    const [filesFetch, setFilesFetch] = useState<LedgerFetch>("loading");
    const [filesEverLoaded, setFilesEverLoaded] = useState(false);
    const filesSeq = useRef(0);

    // Client-side mobile detection via resize — drops MUI's useMediaQuery.
    const [isMobile, setIsMobile] = useState<boolean>(
        typeof window !== "undefined" ? window.innerWidth <= MOBILE_MAX_WIDTH : false,
    );
    useEffect(() => {
        const onResize = () => setIsMobile(window.innerWidth <= MOBILE_MAX_WIDTH);
        window.addEventListener("resize", onResize);
        return () => window.removeEventListener("resize", onResize);
    }, []);
    // ak-fbvd: ONE breakpoint. The detail docks only in the desktop layout;
    // at 900-1000px it used to dock while the rail was the mobile overlay,
    // so both panels could be open at once.
    const isWide = !isMobile;

    // cgxj T9 review m1: the assistant now docks from 1100px on the same right
    // edge. The two never share it: while the assistant is docked the detail
    // opens as the overlay drawer (above it), and a docked detail closes when
    // the assistant docks, so the page never reserves both lanes.
    const agentDocked = useAgentDocked();
    const detailDocks = isWide && !agentDocked;
    // The page reserves the docked panel's width while it is open.
    const detailDocked = detailDocks && detailTx !== null;

    // ak-h28x: the filter context starts at zeros, so totals and the row
    // count are only shown once a load for this mount has landed.
    const [ledgerFetch, setLedgerFetch] = useState<LedgerFetch>("loading");
    const [ledgerEverLoaded, setLedgerEverLoaded] = useState(false);
    // Only the latest request may settle the state (a slow older page or
    // filter response must not overwrite a newer one).
    const ledgerSeq = useRef(0);
    // m2: the filters of the load whose figures are on screen (labels them).
    const [loadedScope, setLoadedScope] = useState<LedgerScope | null>(null);

    const refreshTransactions = useCallback(() => {
        const seq = ++ledgerSeq.current;
        const requestScope = ledgerScope(state);
        setLedgerFetch("loading");
        const requestBody = {
            Page: state.page + 1,
            Filter: {
                bank: state.bank || undefined,
                details: state.searchTerm || undefined,
                // ak-f5vf: "all" → omit the clause (BE applies no source filter).
                source: state.source && state.source !== "all" ? state.source : undefined,
                dateRange: state.startDate || state.endDate
                    ? {
                        dateFrom: state.startDate,
                        dateTo: state.endDate,
                    }
                    : undefined,
                sorted: {
                    column: state.sortBy.sortBy,
                    order: state.sortBy.sortDirection,
                },
                limit: state.limit,
            },
        };

        fetchTransactions(requestBody)
            .then((result) => {
                if (seq !== ledgerSeq.current) return;
                // ak-86w4: a malformed 200 is a failed load, not zeros / NaN / a crash.
                const page = readLedgerPage<Transaction>(result);
                if (!page) {
                    setLedgerFetch("failed");
                    setPayload({type: "error", message: "Failed to load transactions. Try again."});
                    return;
                }
                dispatch({
                    type: "SET_TRANSACTIONS",
                    payload: {
                        transaction: page.rows,
                        // ak-5rg0 (ak-p3id companion): bind to BE's
                        // canonical positive-magnitude fields instead
                        // of the legacy signed credit_sum/debit_sum.
                        // Pre-ak-p3id the Transactions header rendered
                        // "+In > Out" as a NEGATIVE net because
                        // credit_sum was signed-negative; the BE now
                        // emits `in_sum` (≥ 0), `out_sum` (≥ 0), and
                        // a signed `net = in_sum - out_sum`.
                        credits: page.inSum,
                        debits: page.outSum,
                        net: page.net,
                        // ak-ops3: own transfers the BE left out of the three above.
                        transfers: readTransferTotals(result),
                    },
                });
                dispatch({type: "SET_TRANSACTION_COUNT", payload: page.totalCount});
                setLedgerFetch("ready");
                setLedgerEverLoaded(true);
                setLoadedScope(requestScope);
            })
            .catch((error) => {
                if (seq !== ledgerSeq.current) return;
                setLedgerFetch("failed");
                setPayload({
                    type: "error",
                    message: "Failed to load transactions. Try again.",
                });
                console.error("Error fetching transactions:", error);
            });
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [state, dispatch, setPayload]);
    // ak-bgbh: a transfer link changed → In/Out totals and the pending
    // count can both move.
    const onTransfersChanged = useCallback(() => {
        refreshTransactions();
        refreshPendingTransfers();
        reloadInsights();
    }, [refreshTransactions, refreshPendingTransfers, reloadInsights]);

    const refreshFileDetails = useCallback(() => {
        const requestBody = {
            Page: fileState.filePage + 1,
            Filter: {
                bank: fileState.bank || undefined,
                fileName: fileState.fileName || undefined,
                dateRange: fileState.startDate || fileState.endDate
                    ? {
                        dateFrom: fileState.startDate,
                        dateTo: fileState.endDate,
                    }
                    : undefined,
                sorted: {
                    column: fileState.sortBy.sortBy,
                    order: fileState.sortBy.sortDirection,
                },
                limit: fileState.limit,
            },
        };

        // ak-86w4: only the latest request settles the view, and a malformed
        // 200 is a failed load (it used to crash the page on `results`).
        const seq = ++filesSeq.current;
        setFilesFetch("loading");
        fetchFileDetails(requestBody)
            .then((result) => {
                if (seq !== filesSeq.current) return;
                const page = readFileDetailsPage<FileDetails>(result);
                if (!page) {
                    setFilesFetch("failed");
                    setFileScanCap(null);
                    setPayload({type: "error", message: "Failed to fetch file details. Try again."});
                    return;
                }
                fileDispatch({type: "SET_FILE_DETAILS", payload: page.rows});
                fileDispatch({type: "SET_FILE_COUNT", payload: page.totalCount});
                setFileScanCap(page.scanCap);
                setFilesFetch("ready");
                setFilesEverLoaded(true);
            })
            .catch(() => {
                if (seq !== filesSeq.current) return;
                setFilesFetch("failed");
                setFileScanCap(null);
                setPayload({
                    type: "error",
                    message: "Failed to fetch file details. Try again.",
                });
            });
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [fileState, fileDispatch, setPayload]);

    const handleAgentMutation = useCallback(() => {
        refreshTransactions();
        refreshFileDetails();
        reloadInsights();
    }, [refreshTransactions, refreshFileDetails, reloadInsights]);
    // ak-sd3k: a write from the app-wide main Assistant refreshes this page too.
    useMainAssistantMutations(handleAgentMutation);
    // ak-84mp: back from a long hide → refetch the ledger + statements.
    useAppResume(handleAgentMutation);

    // ak-az5r: manual retry of a needs_attention / aged-out statement email.
    const retryStatement = useCallback((gmailId: string) => {
        setRetrying((prev) => new Set(prev).add(gmailId));
        retryStatementEmail(gmailId)
            .then(({status, data}) => {
                const out = retryOutcome(status, data);
                setPayload({type: out.tone, message: out.message});
                if (out.refresh) {
                    void refreshStatementAttention();
                    refreshFileDetails();
                }
            })
            .catch(() => {
                setPayload({type: "error", message: "Couldn't queue the retry. Please try again."});
            })
            .finally(() => {
                setRetrying((prev) => {
                    const next = new Set(prev);
                    next.delete(gmailId);
                    return next;
                });
            });
    }, [setPayload, refreshFileDetails]);

    // ak-az5r: Home / bell deep links. ?statements=attention opens Statements
    // mode; ?statements=passwords also opens the passwords dialog. The param
    // is consumed so a refresh or Back doesn't reopen the dialog.
    const [searchParams, setSearchParams] = useSearchParams();
    // ak-n18d: Ledger vs Statements lives in the URL (?view=statements), so
    // the phone back button returns to the ledger and a reload keeps the view.
    // A switch pushes; the one-shot deep links below replace.
    const transactionModeSelection = readEnumParam(searchParams, "view", ["ledger", "statements"] as const, "ledger") === "ledger";
    useEffect(() => {
        setTransactionMode(transactionModeSelection);
    }, [transactionModeSelection, setTransactionMode]);
    const selectTransactionMode = (ledger: boolean) => {
        if (ledger === transactionModeSelection) return;
        setSearchParams(withParams(searchParams, {view: ledger ? null : "statements"}));
    };
    const statementsLink = searchParams.get("statements");
    // ak-glom (m5): ?review=transfers opens the own-account transfer review
    // (Home review hub deep link); consumed like ?statements.
    const reviewLink = searchParams.get("review");
    useEffect(() => {
        if (reviewLink !== "transfers") return;
        setTransferReviewOpen(true);
        setSearchParams(withParams(searchParams, {review: null, view: null}), {replace: true});
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [reviewLink]);
    useEffect(() => {
        if (statementsLink !== "attention" && statementsLink !== "passwords") return;
        if (statementsLink === "passwords") openPasswords();
        setSearchParams(withParams(searchParams, {statements: null, view: "statements"}), {replace: true});
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [statementsLink]);

    useEffect(() => {
        refreshTransactions();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [state.page, state.sortBy, state.limit, state.source]);

    useEffect(() => {
        refreshFileDetails();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [fileState.filePage, fileState.sortBy, fileState.limit]);

    useEffect(() => {
        fetchOptedBanks()
            .then((response) => {
                if (Array.isArray(response)) setOptedBanks(response);
            })
            .catch(() => {
                setPayload({
                    type: "error",
                    message: "Failed to fetch opted banks. Try again.",
                });
            });
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [user]);

    // Hero numbers — CONSUME directly from context; no FE re-derivation.
    // ak-5rg0 (ak-p3id companion): `net` is now the BE-authoritative
    // signed value (`in_sum - out_sum`) read verbatim from state,
    // NOT re-derived via `credit - debit`. Pre-ak-p3id the FE
    // subtraction flipped the sign because `credits` was itself
    // signed-NEGATIVE (the legacy credit_sum convention). Rendering
    // keeps the +/− prefix glyph but the magnitude comes from BE.
    const credit = state.transactions.credits;
    const debit = state.transactions.debits;
    const net = state.transactions.net;
    // ak-h28x: not loaded yet / failed → "—", never the context's initial zeros.
    const ledger = ledgerView(ledgerFetch, ledgerEverLoaded);
    const known = ledger.totalsKnown;
    // ak-86w4: the Statements view, by the same rules as the ledger.
    const statementsLoad = ledgerView(filesFetch, filesEverLoaded);
    // ak-ops3: "Own transfers excluded · ₹X in / ₹Y out" (null = none / not reported).
    const transfersNote = transfersExcludedText(state.transactions.transfers ?? null, formatCurrency);

    // ak-0ziu (ak-bfc3): the hero leads with the money in the accounts now
    // (/accountBalances, same source as the Accounts card); the in/out tiles
    // are the active period's (this month by default). null = not loaded /
    // unavailable → the tile is left out.
    const [holdings, setHoldings] = useState<MoneyInAccountsView | null>(null);
    useEffect(() => {
        let live = true;
        fetchAccountBalances()
            .then((res) => {
                if (live) setHoldings(moneyInAccountsView(res));
            })
            .catch(() => {
                if (live) setHoldings(null);
            });
        return () => {
            live = false;
        };
    }, []);

    // ak-0dgh: the drawer owns its a11y (focus trap, Esc, backdrop).
    const closeDetail = useCallback(() => setDetailTx(null), []);
    // T9 m1: the assistant docking takes the right edge from a docked detail.
    const detailWasDockedRef = useRef(false);
    useEffect(() => {
        if (agentDocked && detailWasDockedRef.current) setDetailTx(null);
        detailWasDockedRef.current = detailDocked;
    }, [agentDocked, detailDocked]);
    // fkqi F14: after a refresh (transfer confirmed / unlinked, note saved)
    // show the open transaction from the new rows, not the stale object.
    const ledgerTxns = state.transactions.transaction;
    useEffect(() => {
        setDetailTx((cur) => repickById(cur, ledgerTxns));
    }, [ledgerTxns]);

    // ak-glom a11y: ArrowUp / ArrowDown / Home / End move focus between ledger rows.
    // m2: which row holds the grid's single Tab stop (roving tabindex).
    const [ledgerFocus, setLedgerFocus] = useState(0);
    useEffect(() => setLedgerFocus(0), [state.page, state.limit]);
    const onLedgerKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
        if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(e.key)) return;
        const rows = Array.from(e.currentTarget.querySelectorAll<HTMLElement>("[data-ledger-row]"));
        const at = rows.indexOf(document.activeElement as HTMLElement);
        if (at < 0) return;
        e.preventDefault();
        const next = e.key === "Home" ? 0 : e.key === "End" ? rows.length - 1
            : Math.max(0, Math.min(rows.length - 1, at + (e.key === "ArrowDown" ? 1 : -1)));
        rows[next]?.focus();
    };

    // ak-cqfn: mobile-sidebar a11y. Same shared hook (focus-on-open to the
    // close button, focus-restore, tab-trap). The pre-ak-cqfn surface had
    // backdrop click-outside and role/aria presentation but NO focus
    // management and NO Esc handler. This makes the mobile overlay
    // keyboard-usable and matches the FE-7 modal contract.
    const sidebarRef = useRef<HTMLElement | null>(null);
    useModalA11y({
        open: sidebarOpen,
        panelRef: sidebarRef as React.RefObject<HTMLElement>,
        onBack: () => setSidebarOpen(false),
    });
    useEffect(() => {
        if (!sidebarOpen) return;
        const onKey = (e: KeyboardEvent) => {
            if (e.key === "Escape") setSidebarOpen(false);
        };
        document.addEventListener("keydown", onKey);
        return () => document.removeEventListener("keydown", onKey);
    }, [sidebarOpen]);

    // ak-v1f5: dispatch an agent prompt / menu option through the shared
    // AgentChatBridge. Mirrors the ak-inli drawer-Links dispatch shape.
    const dispatchAgent = useCallback((payload: string) => {
        setAgentCommand({
            type: "send_message",
            payload,
            timestamp: Date.now(),
        });
    }, [setAgentCommand]);
    // ak-71dv slice 5: menu options and suggested prompts fill the Assistant
    // input and wait for Send (typed text in the omni bar still sends).
    const draftAgent = useCallback((payload: string) => {
        setAgentCommand(draftCommand(payload));
    }, [setAgentCommand]);

    // ak-f5vf: scope note beside the tiles ("Totals follow the filters
    // above"). Names the active scope so the totals are never ambiguous.
    // ak-61kk: under source "All" a transaction that arrived both by statement
    // and email alert is counted twice; shown as-is (BE-authoritative) but labelled.
    // ak-h28x (m2): figures on screen carry the labels of the load that produced
    // them; filters still being edited / loaded show "Updating…" instead.
    const currentScope = ledgerScope(state);
    const {period, scopeLabel, mayDoubleCount} = shownScope(known, loadedScope, currentScope);
    const scopePending = known && (ledger.busy || (loadedScope !== null && loadedScope.scopeLabel !== currentScope.scopeLabel));
    const doubleCountTitle = "Includes email alerts: a transaction that also appears on a statement is counted twice.";
    const doubleCountTag = mayDoubleCount ? (
        <span className={style.heroCaution} title={doubleCountTitle}>may double-count</span>
    ) : null;

    // ak-71dv slice 8: header sorting (Description / Category / Date /
    // Amount) replaces the MUI Sort By / Order selects under the list.
    const ledgerSort = state.sortBy as LedgerSort;
    const setSort = (column: string) => {
        dispatch({type: "SET_SORT_BY", payload: nextLedgerSort(ledgerSort, column)});
    };
    const sortHeader = (label: string, column: string, extraClass = "") => {
        const icon = sortIconFor(ledgerSort, column);
        return (
            <button type="button" className={`${style.sortBtn} ${extraClass}`} onClick={() => setSort(column)}>
                {label}
                {icon && <i className={`ph ${icon}`} aria-hidden="true"/>}
            </button>
        );
    };

    // ak-f5vf: design order — (omni) → (toggle) → filter row → tiles.
    const renderTransactionTop = () => (
        <>
            <TransactionFilters
                isMobile={isMobile}
                setDrawerState={() => setSidebarOpen(true)}
                apply={refreshTransactions}
                trailing={<AddMenu onPick={draftAgent}/>}
            />

            <section className={style.hero}>
                {/* ak-3qom: "Hide amounts" replaces the totals with a mask (not a
                    blur: the figures must not stay in the DOM / a11y tree), and
                    drops the sign and gain/loss colour so direction doesn't leak. */}
                {holdings && (
                    <div className={`${style.heroTile} ${style.heroTileNet}`}>
                        {/* ak-0ziu (ak-bfc3): what is in the accounts now, not a flow. */}
                        <span
                            className={style.heroLabel}
                            title="Bank and deposit balances from each account's latest statement. Cards and loans are not included."
                        >
                            Money in accounts
                        </span>
                        <span className={`${style.heroValue} ${holdings.value === null ? style.heroUnknown : ""}`}>
                            {amountsHidden ? AMOUNT_MASK : balanceText(holdings.value, formatCompact)}
                        </span>
                        <span className={`${style.heroSub} ${holdings.value === null ? style.heroSubWrap : ""}`} title={amountsHidden || holdings.value === null ? undefined : balanceText(holdings.value, formatCurrency)}>
                            {holdings.note}
                        </span>
                        {holdings.excluded.length > 0 && (
                            <span className={style.heroFlowHint}>{holdings.excluded.join(" · ")}</span>
                        )}
                    </div>
                )}
                <div className={`${style.heroTile} ${ledger.busy ? style.heroBusy : ""}`} aria-busy={ledger.busy}>
                    <span className={style.heroLabel}>Credit · in · {period}{doubleCountTag}</span>
                    {known ? (
                        <>
                            <span className={style.heroValue} style={{color: amountsHidden ? undefined : CLR_GAIN}}>
                                {amountsHidden ? AMOUNT_MASK : `+₹${formatCompact(Math.abs(credit))}`}
                            </span>
                            <span className={style.heroSub} title={amountsHidden ? undefined : `₹${formatCurrency(Math.abs(credit))}`}>
                                {amountsHidden ? AMOUNT_MASK : `₹${formatCurrency(Math.abs(credit))}`}
                            </span>
                        </>
                    ) : (
                        <>
                            <span className={`${style.heroValue} ${style.heroUnknown}`}>{UNKNOWN_FIGURE}</span>
                            <span className={style.heroSub}>{ledgerFetch === "failed" ? "Couldn't load" : "Loading…"}</span>
                        </>
                    )}
                </div>
                <div className={`${style.heroTile} ${ledger.busy ? style.heroBusy : ""}`} aria-busy={ledger.busy}>
                    <span className={style.heroLabel}>Debit · out · {period}{doubleCountTag}</span>
                    {known ? (
                        <>
                            <span className={style.heroValue} style={{color: amountsHidden ? undefined : CLR_LOSS}}>
                                {amountsHidden ? AMOUNT_MASK : `−₹${formatCompact(Math.abs(debit))}`}
                            </span>
                            <span className={style.heroSub} title={amountsHidden ? undefined : `₹${formatCurrency(Math.abs(debit))}`}>
                                {amountsHidden ? AMOUNT_MASK : `₹${formatCurrency(Math.abs(debit))}`}
                            </span>
                        </>
                    ) : (
                        <>
                            <span className={`${style.heroValue} ${style.heroUnknown}`}>{UNKNOWN_FIGURE}</span>
                            <span className={style.heroSub}>{ledgerFetch === "failed" ? "Couldn't load" : "Loading…"}</span>
                        </>
                    )}
                </div>
                <div className={style.heroScope}>
                    <span className={style.heroScopeLabel}>
                        <i className="ph ph-funnel" aria-hidden="true"/>
                        {scopeLabel}
                    </span>
                    <span className={style.heroScopeNote} role="status">
                        {scopePending ? "Updating… totals are for the scope shown" : "Totals follow the filters above"}
                    </span>
                    {/* ak-r4p7 / ak-phvh → ak-0ziu: net cash flow is secondary now (not a balance). */}
                    <span className={style.heroScopeNote} title={NET_FLOW_HINT}>
                        Net cash flow:{" "}
                        {!known ? UNKNOWN_FIGURE : amountsHidden ? AMOUNT_MASK : signedMoney(net)}
                        {" · "}{known ? state.transactionCount.toLocaleString("en-IN") : UNKNOWN_FIGURE} rows
                    </span>
                    {known && transfersNote && (
                        <span
                            className={style.heroScopeNote}
                            title="Money moved between your own accounts (e.g. BOI sweep deposits) is neither spend nor income"
                        >
                            <i className="ph ph-arrows-left-right" aria-hidden="true"/>{" "}
                            {amountsHidden ? "Own transfers excluded · amounts hidden" : transfersNote}
                        </span>
                    )}
                    {mayDoubleCount && (
                        <span className={style.heroScopeWarn} role="note">
                            <i className="ph ph-warning" aria-hidden="true"/>
                            Includes email alerts: totals may double-count transactions that also
                            appear on a statement. Pick Statements for exact totals.
                        </span>
                    )}
                </div>
            </section>
        </>
    );

    const renderLedger = () => (
        <section className={style.ledger}>
            <div className={style.ledgerHead}>
                <h4 className={style.ledgerTitle}>Ledger</h4>
                <span className={style.ledgerSub}>
                    Bank memo is the source of truth · categories are suggestions layered on top
                </span>
                <span className={style.ledgerSpacer}/>
                {pendingTransfers !== null && pendingTransfers > 0 && (
                    <button
                        type="button"
                        onClick={() => setTransferReviewOpen(true)}
                        className={`btn btn-secondary ${style.ledgerHeadBtn}`}
                    >
                        <i className="ph ph-arrows-left-right" aria-hidden="true"/>
                        Review transfers ({pendingTransfers})
                    </button>
                )}
                {/* ak-inli privacy toggle, moved from the Amount header into
                    the ledger head (design's head-right ghost action). */}
                <button
                    type="button"
                    onClick={() => setRevealIds((v) => !v)}
                    className={`btn btn-ghost ${style.ledgerHeadBtn}`}
                >
                    <i className={`ph ${revealIds ? "ph-eye-slash" : "ph-eye"}`} aria-hidden="true"/>
                    {revealIds ? "Mask account numbers" : "Show account numbers"}
                </button>
                <button
                    type="button"
                    onClick={toggleAmountsHidden}
                    className={`btn btn-ghost ${style.ledgerHeadBtn}`}
                    title="Hides rupee amounts on every page and is remembered. Percentages and charts stay visible; exports and PDFs are not masked."
                >
                    <i className={`ph ${amountsHidden ? "ph-eye" : "ph-eye-slash"}`} aria-hidden="true"/>
                    {amountsHidden ? "Show amounts" : "Hide amounts"}
                </button>
            </div>

            {ledger.body === "loading" ? (
                <div className={style.emptyPanel} role="status">
                    <span className={style.emptyPrimary}>Loading transactions…</span>
                </div>
            ) : ledger.body === "failed" ? (
                <div className={style.emptyPanel} role="alert">
                    <span className={style.emptyPrimary}>Couldn't load transactions</span>
                    <span className={style.emptySub}>
                        Totals and rows are hidden until they load. Check your connection and retry.
                    </span>
                    <button type="button" className="btn btn-secondary" onClick={refreshTransactions}>
                        <i className="ph ph-arrow-clockwise" aria-hidden="true"/>
                        Retry
                    </button>
                </div>
            ) : state.transactions.transaction.length === 0 ? (
                <div className={style.emptyPanel}>
                    <span className={style.emptyPrimary}>No transactions found</span>
                    <span className={style.emptySub}>
                        Pull new transactions from + Add, or widen your filters.
                    </span>
                </div>
            ) : (
                <div className={`${style.txnScroll} ${ledger.busy ? style.heroBusy : ""}`} aria-busy={ledger.busy}>
                    <div
                        className={style.txnList}
                        role="grid"
                        aria-label="Transactions"
                        // Header row + every row across all pages (rows are paged).
                        aria-rowcount={state.transactionCount + 1}
                        onKeyDown={onLedgerKeyDown}
                    >
                        <div className={style.txnHeader} role="row" aria-rowindex={1}>
                            <span role="columnheader" aria-label="Bank"/>
                            <span role="columnheader" className={style.txnHeadDesc} aria-sort={ariaSortFor(ledgerSort, LEDGER_SORT_COLUMNS.description)}>
                                {sortHeader("Description", LEDGER_SORT_COLUMNS.description)}
                                {/* Under 480px the Date column hides (the short date rides
                                    on the bank line), so its sort moves here. */}
                                {sortHeader("Date", LEDGER_SORT_COLUMNS.date, style.sortBtnNarrowOnly)}
                            </span>
                            <span role="columnheader" className={style.txnColCategory} aria-sort={ariaSortFor(ledgerSort, LEDGER_SORT_COLUMNS.category)}>
                                {sortHeader("Category", LEDGER_SORT_COLUMNS.category)}
                            </span>
                            <span role="columnheader" className={style.txnHeadDate} aria-sort={ariaSortFor(ledgerSort, LEDGER_SORT_COLUMNS.date)}>
                                {sortHeader("Date", LEDGER_SORT_COLUMNS.date)}
                            </span>
                            <span role="columnheader" className={style.txnColAmount} aria-sort={ariaSortFor(ledgerSort, LEDGER_SORT_COLUMNS.amount)}>
                                {sortHeader("Amount", LEDGER_SORT_COLUMNS.amount)}
                            </span>
                        </div>
                        {state.transactions.transaction.map((txn: Transaction, rowIdx: number) => {
                            // ak-gou2: amount < 0 is money IN (credit).
                            // ak-ops3: own-account transfers are neutral.
                            const own = isOwnTransfer(txn);
                            const dir = txnDisplay(txn.amount, {ownTransfer: own});
                            const tone = txnTone(dir);
                            return (
                                // ak-glom a11y: a focusable grid row (was an invalid <button role="row">).
                                // Enter / Space open the drawer; ArrowUp / ArrowDown move between rows.
                                <div
                                    key={txn.referenceID}
                                    role="row"
                                    // m2: roving tabindex (one Tab stop for the grid) + its
                                    // position among ALL rows (header = 1, then page offset).
                                    tabIndex={rowIdx === Math.min(ledgerFocus, state.transactions.transaction.length - 1) ? 0 : -1}
                                    onFocus={() => setLedgerFocus(rowIdx)}
                                    aria-rowindex={state.page * state.limit + rowIdx + 2}
                                    data-ledger-row
                                    aria-selected={detailTx?.referenceID === txn.referenceID}
                                    className={`${style.txnRow} ${detailTx?.referenceID === txn.referenceID ? style.txnRowSelected : ""}`}
                                    onClick={() => setDetailTx(txn)}
                                    onKeyDown={(e) => {
                                        if (e.key === "Enter" || e.key === " ") {
                                            e.preventDefault();
                                            setDetailTx(txn);
                                        }
                                    }}
                                >
                                    <span role="gridcell" className={style.txnColBank}>
                                        <BankMono bank={txn.bank}/>
                                    </span>
                                    <span role="gridcell" className={style.txnColDesc}>
                                        <span className={style.txnDescLine}>
                                            <span className={style.txnDescText}>
                                                {memoText(txn.details) || "—"}
                                            </span>
                                            {/* ak-xf9o: design per-row Recurring icon (BE series id). */}
                                            {(() => {
                                                const sid = rowSeriesId(txn);
                                                if (!sid) return null;
                                                const title = rowRecurringTitle(sid, recurringSeries);
                                                return <i className={`ph ph-repeat ${style.txnRecurIcon}`} title={title} aria-label={title} role="img"/>;
                                            })()}
                                        </span>
                                        <span className={style.txnDescBank}>
                                            {bankName(txn.bank)}
                                            {/* ak-mpps: on a narrow list the date column hides and a
                                                short date rides on this line instead. */}
                                            <span className={style.txnDescDate}> · {formatLedgerDayShort(txn.date) ?? "—"}</span>
                                        </span>
                                    </span>
                                    <span role="gridcell" className={style.txnColCategory}>
                                        {txn.tag ? (
                                            <span className={style.txnCategoryTag}>{txn.tag}</span>
                                        ) : own ? (
                                            <span className={`${style.txnCategoryTag} ${style.txnCategoryTransfer}`}>
                                                Transfer
                                            </span>
                                        ) : (
                                            <span className={`${style.txnCategoryTag} ${style.txnCategoryNone}`}>
                                                Uncategorised
                                            </span>
                                        )}
                                    </span>
                                    <span role="gridcell" className={style.txnColDate}>
                                        {formatLedgerDate(txn.date)}
                                    </span>
                                    <span
                                        role="gridcell"
                                        className={style.txnColAmount}
                                        style={{color: amountsHidden ? undefined : tone === "gain" ? CLR_GAIN : tone === "loss" ? CLR_LOSS : tone === "neutral" ? TXN_NEUTRAL_COLOR : undefined}}
                                        title={own ? "Own-account transfer · not counted in In/Out" : amountsHidden ? undefined : dir?.label}
                                    >
                                        {own && <i className={`ph ${dir?.icon ?? "ph-arrows-left-right"} ${style.txnTransferIcon}`} aria-hidden="true"/>}
                                        {/* ak-glom: hidden = a text mask with no sign / colour (direction leaks); no blur. */}
                                        {amountsHidden ? AMOUNT_MASK : txnAmountText(txn.amount, formatCurrency, {ownTransfer: own})}
                                    </span>
                                </div>
                            );
                        })}
                    </div>
                </div>
            )}

            {known && <div className={style.paginationContainer}>
                <NocturnePager
                    page={state.page}
                    count={state.transactionCount}
                    rowsPerPage={state.limit}
                    onPageChange={(p) => dispatch({type: "SET_PAGE", payload: p})}
                    onRowsPerPageChange={(r) => dispatch({type: "SET_LIMIT", payload: r})}
                    rowsLabel="Rows per page"
                />
            </div>}
        </section>
    );

    const filteredFiles = useMemo(
        // ak-5aw4: visibility by what the record is (category / extracted
        // rows / known bank), not a bank-id list; the old hardcoded 7-id list
        // hid new banks and "UNKNOWN"-stamped statements with transactions.
        () => fileState.fileDetails.filter((f: FileDetails) => isStatementRecord(f, optedBanks)),
        [fileState.fileDetails, optedBanks],
    );

    // ak-wfur: Statements mode per Transactions.dc.html › Statements —
    // filter row · summary strip · 3-col card grid · Rows/pagination footer.
    const renderFileMode = () => (
        <section className={style.statements} data-screen-label="Statements">
            <FileFilterCompact
                isMobile={isMobile}
                setDrawerState={() => setSidebarOpen(true)}
                apply={refreshFileDetails}
            />
            <FileSummary files={filteredFiles} transactionsKnown={known} statementsKnown={statementsLoad.totalsKnown}/>
            <StatementAttentionPanel
                attention={statementAttention}
                busyIds={retrying}
                onRetry={retryStatement}
                onRequestPassword={() => openPasswords()}
            />
            {statementsLoad.body === "loading" ? (
                <div className={style.emptyPanel} role="status">
                    <span className={style.emptyPrimary}>Loading statements…</span>
                </div>
            ) : statementsLoad.body === "failed" ? (
                <div className={style.emptyPanel} role="alert">
                    <span className={style.emptyPrimary}>Couldn't load statements</span>
                    <span className={style.emptySub}>
                        Counts and cards are hidden until they load. Check your connection and retry.
                    </span>
                    <button type="button" className="btn btn-secondary" onClick={refreshFileDetails}>
                        <i className="ph ph-arrow-clockwise" aria-hidden="true"/>
                        Retry
                    </button>
                </div>
            ) : filteredFiles.length === 0 ? (
                <div className={style.emptyPanel}>
                    <span className={style.emptyPrimary}>No files found</span>
                    <span className={style.emptySub}>
                        Trigger a statement scan from + Add, or widen your filters.
                    </span>
                </div>
            ) : (
                <div className={style.fileGrid}>
                    {filteredFiles.map((file: FileDetails) => {
                        const gmailId = gmailIdFromFileId(file.fileID);
                        const canRetry = !!gmailId
                            && (file.status === "needs_attention" || retryable.has(gmailId) || isTextRetryable(file));
                        const reasonCode = statementReasonCode(file);
                        return (
                            <FileDetailsCard
                                key={file.fileID}
                                reason={statementReasonLine(file, {agedOut: !!gmailId && agedOutIds.has(gmailId)}) ?? undefined}
                                actions={canRetry && gmailId ? (
                                    <StatementRetryActions
                                        gmailId={gmailId}
                                        reasonCode={reasonCode}
                                        busy={retrying.has(gmailId)}
                                        onRetry={retryStatement}
                                        // BE falls back to the category when the
                                        // summary has no bank: pre-tick known banks only.
                                        onRequestPassword={() => openPasswords(
                                            file.bank && optedBanks.includes(file.bank) ? file.bank : undefined,
                                        )}
                                    />
                                ) : undefined}
                                fileID={file.fileID}
                                bank={file.bank}
                                fileName={file.fileName}
                                uploadDate={file.uploadDate}
                                statementCount={file.statementCount}
                                category={file.category}
                                status={file.status}
                                summary_text={file.summary_text}
                                has_pdf={file.has_pdf}
                                email_date={file.email_date}
                                subject={file.subject}
                                sender={file.sender}
                                extraction_summary={file.extraction_summary}
                                period_start={file.period_start}
                                period_end={file.period_end}
                                onDownload={() => {
                                    downloadFile(file.fileID)
                                        .then((res: {data: BlobPart}) => {
                                            // fkqi F41: saveBlobAs revokes the object URL after the click.
                                            saveBlobAs(new Blob([res.data]), file.fileName, browserSaveEnv());
                                            setPayload({message: "Download started", type: "success"});
                                        })
                                        .catch(() => {
                                            setPayload({type: "error", message: "Error downloading file"});
                                        });
                                }}
                                deleteUnavailable={EMAIL_STATEMENT_DELETE_UNAVAILABLE}
                                onDelete={!canDeleteStatement(file.fileID) ? undefined : () => {
                                    deleteFile(file.fileID)
                                        .then((r) => {
                                            if (r.status === 200) {
                                                // ak-nqvt: note any transfer pairings the delete removed.
                                                setPayload({message: fileDeletedMessage(r.data), type: "success"});
                                                refreshFileDetails();
                                                void refreshStatementAttention();
                                                // Non-local deletes also remove the file's
                                                // transactions — keep ledger totals in sync.
                                                refreshTransactions();
                                            }
                                        })
                                        .catch(() => {
                                            setPayload({type: "error", message: "Error deleting file"});
                                        });
                                }}
                            />
                        );
                    })}
                </div>
            )}
            {statementsLoad.totalsKnown && <NocturnePager
                page={fileState.filePage}
                count={fileState.fileCount}
                rowsPerPage={fileState.limit}
                onPageChange={(p) => fileDispatch({type: "SET_FILE_PAGE", payload: p})}
                onRowsPerPageChange={(r) => fileDispatch({type: "SET_LIMIT", payload: r})}
            />}
            {fileScanCap !== null && (
                <p className={style.pagerNote} role="status">
                    <i className="ph ph-info" aria-hidden="true"/>
                    {fileScanCap > 0
                        ? `Showing the most recent ${fileScanCap.toLocaleString("en-IN")}; narrow the date range`
                        : "Showing only the most recent statements; narrow the date range"}
                </p>
            )}
        </section>
    );

    // ak-4qgd: Sidebar block — Calendar + 3 new cards (Spend-by-category,
    // Recurring, Ingestion connected-status). Mode switcher moved OUT of
    // the sidebar to the main content header (ModeToggle below).
    // Rendered as an actual RIGHT column on desktop (DOM-ordered after
    // <main> per grid-template-columns in Transaction.module.scss) or
    // inside a Nocturne-skinned mobile overlay (MUI Drawer dropped).
    const sidebarContent = (
        <div className={style.sidebarInner}>
            <CalendarComponent/>
            {/* ak-ops3: real balances (BOI SB + sweep deposits), liabilities apart. */}
            <AccountsCard hidden={amountsHidden}/>
            <SpendByCategoryCard phase={insightsPhase} data={insights} hidden={amountsHidden} onRetry={retryInsights}/>
            <RecurringCard phase={insightsPhase} data={insights} hidden={amountsHidden} onRetry={retryInsights}/>
            <IngestionStatusCard onOpenPasswords={() => openPasswords()} pwRev={pwRev}/>
        </div>
    );

    return (
        <div className={`${style.page} ${detailDocked ? style.pageDocked : ""}`}>
            {/* ak-f5vf: full-width top stack per design — omni → toggle →
                (ledger mode) filters → tiles; the rail starts beside the
                Ledger, not at the top of the page. */}
            <div className={style.pageTop}>
                <AgentOmniBar onSend={dispatchAgent}/>
                <ModeToggle
                    transactionMode={transactionModeSelection}
                    onSet={selectTransactionMode}
                    sub={transactionModeSelection
                        ? ledgerRowsLine(known ? state.transactionCount : null, optedBanks.length)
                        : "Statement files ingested from Gmail and uploads"}
                />
                {transactionModeSelection && renderTransactionTop()}
            </div>
            <div className={style.pageBody}>
            <main className={style.main}>
                {transactionModeSelection ? renderLedger() : renderFileMode()}
            </main>

            {/* ak-4qgd: sidebar moved RIGHT (DOM-ordered after <main> so
                the grid-template-columns in Transaction.module.scss can
                place it in the right column). Mobile overlay semantics
                unchanged — still slides in with a backdrop + useModalA11y. */}
            {isMobile ? (
                <>
                    {sidebarOpen && (
                        <>
                            <div
                                className={style.sidebarBackdrop}
                                onClick={() => setSidebarOpen(false)}
                                role="presentation"
                            />
                            <aside
                                ref={sidebarRef}
                                className={`${style.sidebar} ${style.sidebarMobile}`}
                                role="dialog"
                                aria-modal="true"
                                aria-label="Filters and ingestion"
                                tabIndex={-1}
                            >
                                <div className={style.sidebarHeader}>
                                    <span className={style.sidebarTitle}>Filters &amp; ingestion</span>
                                    <button
                                        type="button"
                                        onClick={() => setSidebarOpen(false)}
                                        className={`btn btn-icon ${style.sidebarCloseBtn}`}
                                        aria-label="Close sidebar"
                                    >
                                        <i className="ph ph-x"/>
                                    </button>
                                </div>
                                {sidebarContent}
                            </aside>
                        </>
                    )}
                </>
            ) : (
                <aside className={style.sidebar}>{sidebarContent}</aside>
            )}
            </div>

            {/* ak-0dgh: detail drawer extracted to TransactionDetailDrawer
                (design header/memo/meta/category/note; ak-ep4i contract). */}
            {/* fkqi F12: keyed per transaction, so a note / category save
                still in flight for the previous one can't write into this one. */}
            <TransactionDetailDrawer
                key={detailTx?.referenceID ?? "none"}
                txn={detailTx}
                onClose={closeDetail}
                onAgent={draftAgent}
                revealIds={revealIds}
                amountsHidden={amountsHidden}
                onChanged={onTransfersChanged}
                docked={detailDocks}
            />

            <TransferReviewDialog
                open={transferReviewOpen}
                onClose={() => setTransferReviewOpen(false)}
                onChanged={onTransfersChanged}
                revealIds={revealIds}
                amountsHidden={amountsHidden}
            />

            <StatementPasswordsDialog
                open={passwordsFor.open}
                initialBank={passwordsFor.bank}
                banks={optedBanks}
                onClose={() => setPasswordsFor({open: false})}
                onSaved={() => {
                    setPwRev((r) => r + 1);
                    // ak-az5r: a password save requeues unlock_failed statements
                    // on the BE (requeued > 0), so re-read both lists.
                    void refreshStatementAttention();
                    refreshFileDetails();
                }}
            />

            <AgentChat agentType="transaction" onMutation={handleAgentMutation}/>
        </div>
    );
};

export default Transactions;
