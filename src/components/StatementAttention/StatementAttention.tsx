import React, {useState} from "react";
import {maskAccountIds} from "../../utils/maskAccountIds.ts";
import {
    agedOutLine,
    attentionReasonSummary,
    reasonCodeFromText,
    STATEMENT_REASON_LABEL,
    StatementAttention,
    StatementAttentionEntry,
    StatementReasonCode,
} from "../../utils/statementAttention.ts";
import styles from "./StatementAttention.module.scss";

/**
 * ak-az5r: Transactions › Statements "needs attention" surface.
 * - StatementRetryActions: the card footer buttons (Retry, plus "Add
 *   password" for unlock_failed), passed to FileDetailsCard's `actions`.
 * - StatementAttentionPanel: the list above the card grid, so statements
 *   that aren't on the current page / filter can still be retried. Shows
 *   needs_attention rows and, separately, failed rows too old for the
 *   automatic retry ("agedOut"). Metadata only; subjects are ID-masked.
 * No design frame exists for this state; it reuses the card's warn tone,
 * `.btn` and `.tag` from Nocturne.
 */

interface ActionsProps {
    gmailId: string;
    reasonCode: StatementReasonCode | null;
    busy: boolean;
    onRetry: (gmailId: string) => void;
    onRequestPassword?: () => void;
}

export const StatementRetryActions: React.FC<ActionsProps> = ({gmailId, reasonCode, busy, onRetry, onRequestPassword}) => (
    <span className={styles.actions}>
        {reasonCode === "unlock_failed" && onRequestPassword && (
            <button type="button" className={`btn btn-secondary ${styles.actionBtn}`} onClick={onRequestPassword}>
                <i className="ph ph-key" aria-hidden="true"/>
                Add password
            </button>
        )}
        <button
            type="button"
            className={`btn btn-secondary ${styles.actionBtn}`}
            onClick={() => onRetry(gmailId)}
            disabled={busy}
            aria-busy={busy}
        >
            <i className={`ph ${busy ? "ph-circle-notch" : "ph-arrow-clockwise"} ${busy ? styles.spin : ""}`} aria-hidden="true"/>
            {busy ? "Retrying…" : "Retry"}
        </button>
    </span>
);

const DAY_IST = new Intl.DateTimeFormat("en-IN", {timeZone: "Asia/Kolkata", day: "numeric", month: "short", year: "numeric"});

function lastTried(at: string | null): string | null {
    if (!at) return null;
    const d = new Date(at);
    return Number.isNaN(d.getTime()) ? null : `Last tried ${DAY_IST.format(d)}`;
}

const entryReason = (e: StatementAttentionEntry): StatementReasonCode | null =>
    e.reason === "unlock_failed" || e.reason === "no_rows" || e.reason === "ingest_incomplete"
        ? e.reason
        : reasonCodeFromText(e.message);

const PREVIEW = 4;

interface PanelProps {
    attention: StatementAttention | null;
    busyIds: ReadonlySet<string>;
    onRetry: (gmailId: string) => void;
    onRequestPassword: () => void;
}

export const StatementAttentionPanel: React.FC<PanelProps> = ({attention, busyIds, onRetry, onRequestPassword}) => {
    const [expanded, setExpanded] = useState(false);
    const [showAged, setShowAged] = useState(false);
    if (!attention || (attention.count === 0 && attention.agedOutCount === 0)) return null;

    const items = expanded ? attention.items : attention.items.slice(0, PREVIEW);
    const hiddenCount = attention.items.length - items.length;

    const row = (e: StatementAttentionEntry, aged: boolean) => {
        const code = entryReason(e);
        const when = lastTried(e.last_attempt_at);
        return (
            <li key={`${aged ? "a" : "n"}:${e.gmail_id}`} className={styles.row}>
                <span className={styles.rowMain}>
                    <span className={styles.rowSubject} title={maskAccountIds(e.subject) || undefined}>
                        {maskAccountIds(e.subject) || "Statement email"}
                    </span>
                    <span className={styles.rowMeta}>
                        <span className={`tag ${styles.reasonTag}`}>
                            {code ? STATEMENT_REASON_LABEL[code] : aged ? "Failed" : "Repeated failures"}
                        </span>
                        {when && <span>{when}</span>}
                    </span>
                </span>
                <StatementRetryActions
                    gmailId={e.gmail_id}
                    reasonCode={code}
                    busy={busyIds.has(e.gmail_id)}
                    onRetry={onRetry}
                    onRequestPassword={onRequestPassword}
                />
            </li>
        );
    };

    return (
        <section className={styles.panel} aria-label="Statements that need attention">
            <div className={styles.head}>
                <i className={`ph-fill ph-warning ${styles.headIcon}`} aria-hidden="true"/>
                <span className={styles.headText}>
                    <span className={styles.headTitle}>
                        {attention.count > 0
                            ? (attention.count === 1 ? "1 statement needs attention" : `${attention.count} statements need attention`)
                            : (attention.agedOutCount === 1 ? "1 older failed statement" : `${attention.agedOutCount} older failed statements`)}
                    </span>
                    <span className={styles.headSub}>
                        {attention.count > 0
                            ? `${attentionReasonSummary(attention.byReason)}. These stopped retrying after 3 tries. Fix the cause, then Retry.`
                            : "Too old to be retried automatically. Retry any you still want imported."}
                    </span>
                </span>
            </div>

            {attention.items.length > 0 && <ul className={styles.list}>{items.map((e) => row(e, false))}</ul>}
            {hiddenCount > 0 && (
                <button type="button" className={`btn btn-ghost ${styles.more}`} onClick={() => setExpanded(true)}>
                    Show {hiddenCount} more
                </button>
            )}

            {attention.count > 0 && attention.agedOutCount > 0 && (
                <button
                    type="button"
                    className={`btn btn-ghost ${styles.more}`}
                    onClick={() => setShowAged((v) => !v)}
                    aria-expanded={showAged}
                >
                    {agedOutLine(attention.agedOutCount)}
                    <i className={`ph ${showAged ? "ph-caret-up" : "ph-caret-down"}`} aria-hidden="true"/>
                </button>
            )}
            {(showAged || attention.count === 0) && attention.agedOut.length > 0 && (
                <ul className={styles.list}>{attention.agedOut.map((e) => row(e, true))}</ul>
            )}
            {(showAged || attention.count === 0) && attention.agedOutCount > attention.agedOut.length && (
                <span className={styles.note}>Showing the {attention.agedOut.length} most recent.</span>
            )}
        </section>
    );
};
