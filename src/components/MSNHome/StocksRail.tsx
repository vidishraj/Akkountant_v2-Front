import React, {useEffect, useState} from "react";
import {useKite} from "../../contexts/KiteContext.tsx";
import {useAgentChatBridge} from "../../contexts/AgentChatBridgeContext.tsx";
import {getReconciliationIssues} from "../../services/reconciliationService.ts";
import ReconciliationDialog from "../ReconciliationDialog/ReconciliationDialog.tsx";
import type {KiteGtt, ReconciliationIssue} from "../../utils/interfaces.ts";
import style from "./StocksRail.module.scss";
import {kiteAvailableFunds} from "../../utils/kiteMargins.ts";
import {draftCommand} from "../../utils/agentDraft";
import {discrepancyLabel} from "../../utils/reconcileLabel";
import {parseLastReconcile, reconcileNotChecked, reconcileStatusText, type LastReconcile} from "../../utils/lastReconcile.ts";
import {kiteSliceView} from "../../utils/kiteSlice.ts";
import {alertKey, alertThreshold, gttKey, inr} from "./stocksRailFormat.ts";

/**
 * ak-v6xr: Stocks right rail per Akkountant Redesign.dc.html (L467-499):
 * Kite card · Monitoring (GTT triggers + price alerts, read-only) ·
 * Reconciliation. REAL data (the design's rows are samples):
 * - Kite: /kite/margins equity — Available funds = kiteAvailableFunds (cash /
 *   live balance, as on the landing), Used margin =
 *   `utilised.debits`; "—" until connected + fetched.
 * - Monitoring: /kite/gtts (active only, BE-enriched `monitor.distance_pct`)
 *   and /kite/alerts — the same data KiteMonitoring shows on the landing.
 * - Reconciliation: GET /reconciliation/issues?status=open.
 * No money is computed here; values are rendered as the BE sends them.
 */

const MAX_GTT = 4;
const MAX_ALERTS = 3;
const MAX_ISSUES = 3;

const titleCase = (s?: string): string => (s ? s.charAt(0).toUpperCase() + s.slice(1).toLowerCase() : "");

/** First usable distance % (single-leg scalar, or first non-null OCO leg). */
function gttDistance(g: KiteGtt): number | null {
    const m = g.monitor as {distance_pct?: number | Array<number | null> | null} | null | undefined;
    const d = m?.distance_pct;
    if (typeof d === "number" && Number.isFinite(d)) return d;
    if (Array.isArray(d)) {
        const first = d.find((x) => typeof x === "number" && Number.isFinite(x));
        return typeof first === "number" ? first : null;
    }
    return null;
}

/** ak-woby S5: every leg's trigger ("₹a / ₹b" for a two-leg OCO GTT). */
function gttTriggers(g: KiteGtt): string {
    const vals = (g.condition?.trigger_values ?? []).filter((v): v is number => typeof v === "number" && Number.isFinite(v));
    return vals.length === 0 ? "—" : vals.map((v) => inr(v)).join(" / ");
}

/** ak-woby S5: ">=" → "≥" for the alert tag. */
const prettyOp = (op?: string | null): string =>
    !op ? "" : op === ">=" ? "≥" : op === "<=" ? "≤" : op;

function gttLtp(g: KiteGtt): number | null {
    const m = g.monitor as {current_ltp?: number} | null | undefined;
    const v = m?.current_ltp ?? g.condition?.last_price;
    return typeof v === "number" && Number.isFinite(v) ? v : null;
}

/** The trade's symbol from the detail payload, else the Kite trade id. */
function issueSymbol(i: ReconciliationIssue): string {
    const d = i.discrepancy_detail as Record<string, unknown> | null;
    const sym = d && (d.tradingsymbol ?? d.symbol);
    return typeof sym === "string" && sym ? sym : i.kite_trade_id;
}

const StocksRail: React.FC = () => {
    const {state: kite, beginReconnect, refreshMargins, refreshGtts, refreshAlerts} = useKite();
    const {setCommand} = useAgentChatBridge();
    const [issues, setIssues] = useState<ReconciliationIssue[] | null>(null);
    const [issueCount, setIssueCount] = useState<number | null>(null);
    // ak-pn0f: did the last daily run check anything (null = unknown / older BE).
    const [lastReconcile, setLastReconcile] = useState<LastReconcile | null>(null);
    const [reviewOpen, setReviewOpen] = useState(false);

    const connected = kite.isAuthenticated;

    // Fetch once on mount what isn't loaded yet (the context caches).
    useEffect(() => {
        if (!connected) return;
        if (!kite.margins.checked) void refreshMargins(false);
        if (!kite.gtts.checked) void refreshGtts(false);
        if (!kite.alerts.checked) void refreshAlerts(false);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [connected]);

    const loadIssues = () =>
        getReconciliationIssues("open")
            .then((res) => {
                setIssues(Array.isArray(res?.issues) ? res.issues : []);
                setIssueCount(Number(res?.count) || 0);
                setLastReconcile(parseLastReconcile(res?.last_reconcile));
            })
            .catch(() => {
                setIssues(null);
                setIssueCount(null);
                setLastReconcile(null);
            });
    useEffect(() => {
        void loadIssues();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    const equity = kite.margins.data?.equity;
    // ak-71dv slice 3 (L8): the same field as the landing / Digest (was `net`).
    const available = connected && kite.margins.checked ? kiteAvailableFunds(equity) : null;
    const used = connected && kite.margins.checked ? (equity?.utilised?.debits ?? null) : null;

    const gtts = (kite.gtts.data || []).filter((g) => !g.status || g.status === "active").slice(0, MAX_GTT);
    const alerts = (kite.alerts.data || []).filter((a) => a.status !== "disabled").slice(0, MAX_ALERTS);
    // ak-u2du: a failed load says so (with Retry); it is never "No active …".
    const gttsView = kiteSliceView(kite.gtts);
    const alertsView = kiteSliceView(kite.alerts);
    const loadFailed = (what: string, retry: () => void) => (
        <span className={style.muted} role="alert">
            Couldn't load your {what}.{" "}
            <button type="button" className={`btn btn-ghost ${style.smallBtn}`} onClick={retry}>Retry</button>
        </span>
    );

    return (
        <>
            {/* ── Kite ── */}
            <div className={style.card}>
                <div className={style.head}>
                    <i className={`ph ph-plugs ${style.headIcon}`} aria-hidden="true"/>
                    <span className={style.title}>Kite</span>
                    <span className={style.spacer}/>
                    {connected ? (
                        <span className={style.ok}>Connected</span>
                    ) : !kite.reconnect.checked ? (
                        // ak-woby S4: don't offer Reconnect before /kite/status has answered.
                        <span className={style.muted}>Checking…</span>
                    ) : (
                        <button type="button" className={`btn btn-primary ${style.smallBtn}`} onClick={() => void beginReconnect()}>
                            Reconnect
                        </button>
                    )}
                </div>
                <div className={style.pair}>
                    <div className={style.cell}>
                        <span className={style.label}>Available funds</span>
                        <span className={style.value}>{inr(available)}</span>
                    </div>
                    <div className={style.cell}>
                        <span className={style.label}>Used margin</span>
                        <span className={style.value}>{inr(used)}</span>
                    </div>
                </div>
                <span className={style.note}>
                    {connected
                        ? "Margins and GTTs load when you open this page."
                        : kite.reconnect.checked ? "Reconnect Kite to see margins and GTTs." : "Checking your Kite connection…"}
                </span>
            </div>

            {/* ── Monitoring (read-only) ── */}
            <div className={style.card}>
                <div className={style.head}>
                    <i className={`ph ph-crosshair ${style.headIcon}`} aria-hidden="true"/>
                    <span className={style.title}>Monitoring</span>
                    <span className={style.spacer}/>
                    <span className={style.muted}>Read-only · set in Kite</span>
                </div>
                <span className={style.kicker}>GTT triggers</span>
                {!connected ? (
                    <span className={style.muted}>Connect Kite to see your GTTs.</span>
                ) : gttsView === "failed" ? (
                    loadFailed("GTTs", () => void refreshGtts(false))
                ) : gtts.length === 0 ? (
                    <span className={style.muted}>{gttsView === "ready" ? "No active GTTs." : "Loading…"}</span>
                ) : (
                    gtts.map((g) => {
                        const sym = g.condition?.tradingsymbol || "—";
                        const kind = titleCase(g.orders?.[0]?.transaction_type);
                        const dist = gttDistance(g);
                        const near = dist !== null && Math.abs(dist) < 6;
                        return (
                            <div key={gttKey(g)} className={style.gtt}>
                                <div className={style.row}>
                                    <span className={style.sym}>{sym}</span>
                                    {kind && <span className="tag tag-neutral">{kind}</span>}
                                    <span className={style.spacer}/>
                                    <span className={style.num}>{gttTriggers(g)}</span>
                                </div>
                                {dist !== null && (
                                    <div className={style.bar} aria-hidden="true">
                                        <div
                                            className={`${style.barFill} ${near ? style.barNear : ""}`}
                                            style={{width: `${Math.max(6, 100 - Math.abs(dist) * 8)}%`}}
                                        />
                                    </div>
                                )}
                                <div className={`${style.row} ${style.sub}`}>
                                    <span>LTP {inr(gttLtp(g))}</span>
                                    <span className={near ? style.nearText : undefined}>
                                        {dist !== null ? `${Math.abs(dist).toFixed(1)}% away` : "—"}
                                    </span>
                                </div>
                            </div>
                        );
                    })
                )}
                <span className={style.kicker}>Price alerts</span>
                {!connected ? (
                    <span className={style.muted}>Connect Kite to see your alerts.</span>
                ) : alertsView === "failed" ? (
                    loadFailed("price alerts", () => void refreshAlerts(false))
                ) : alerts.length === 0 ? (
                    <span className={style.muted}>{alertsView === "ready" ? "No active alerts." : "Loading…"}</span>
                ) : (
                    alerts.map((a) => (
                        <div key={alertKey(a)} className={style.row}>
                            <span className={style.sym}>{a.lhs_tradingsymbol || a.name || "—"}</span>
                            <span className="tag tag-neutral">
                                {a.lhs_attribute === "LastTradedPrice" ? "LTP" : a.lhs_attribute || "Value"} {prettyOp(a.operator)}
                            </span>
                            <span className={style.spacer}/>
                            <span className={style.num}>
                                {alertThreshold(a)}
                            </span>
                        </div>
                    ))
                )}
            </div>

            {/* ── Reconciliation ── */}
            <div className={style.card}>
                <div className={style.head}>
                    <i className={`ph ph-arrows-left-right ${style.headIcon}`} aria-hidden="true"/>
                    <span className={style.title}>Reconciliation</span>
                    {issueCount !== null && (
                        // ak-pn0f: "All matched" only when the last run really checked.
                        <span className={`tag ${issueCount === 0 && reconcileNotChecked(lastReconcile) ? "tag-neutral" : "tag-accent"}`}>
                            {issueCount > 0 ? `${issueCount} open` : reconcileNotChecked(lastReconcile) ? "Not checked" : "All matched"}
                        </span>
                    )}
                </div>
                <span className={style.muted}>Daily diff of Kite trades against your statements</span>
                {issues !== null && reconcileStatusText(lastReconcile) && (
                    <span className={style.muted}>{reconcileStatusText(lastReconcile)}</span>
                )}
                {issues === null ? (
                    <span className={style.muted}>Couldn't load reconciliation issues.</span>
                ) : (
                    issues.slice(0, MAX_ISSUES).map((i) => (
                        <div key={i.id} className={style.issue}>
                            <span>
                                <span className={style.sym}>{issueSymbol(i)}</span>
                                <span className={style.muted}> · Kite trade</span>
                            </span>
                            <span className={style.issueMsg}>{discrepancyLabel(i.discrepancy_type)}</span>
                        </div>
                    ))
                )}
                <div className={style.actions}>
                    {issueCount !== null && issueCount > 0 && (
                        <button type="button" className={`btn btn-secondary ${style.smallBtn}`} onClick={() => setReviewOpen(true)}>
                            Review
                        </button>
                    )}
                    <button
                        type="button"
                        className={`btn btn-ghost ${style.smallBtn}`}
                        onClick={() =>
                            // ak-0l9f: no reconcile tool; ask for the comparison the tools can make.
                            // ak-71dv slice 5: fills the Assistant input; the user sends.
                            setCommand(draftCommand("Compare today's Kite trades with the stock trades recorded from my statements."))}
                    >
                        <i className="ph ph-sparkle" aria-hidden="true"/>Reconcile with the assistant
                    </button>
                </div>
            </div>

            <ReconciliationDialog
                open={reviewOpen}
                onClose={() => {
                    setReviewOpen(false);
                    void loadIssues();
                }}
                onResolved={() => setIssueCount((c) => (c === null ? null : Math.max(0, c - 1)))}
            />
        </>
    );
};

export default StocksRail;
