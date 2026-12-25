import React, {useState} from "react";
import {bankMonogram, bankName as bankLabel} from "../../utils/bankLabels.ts";
import styles from "./FileDetailsCard.module.scss";
import {ConfirmDeleteDialog, ConfirmDownloadDialog} from "../StatementsDialogs/StatementsDialogs.tsx";

/**
 * ak-wfur: statement card per Transactions.dc.html › Statements —
 * mono bank tile (bankMonogram) + bankName + subject, status chip, stats
 * row, summary when nothing was extracted, footer date + download/delete
 * behind Nocturne confirm dialogs.
 *
 * Extension points (ak-az5r): add a status to `statusConfig`, and pass
 * `reason` (shown under the stats) / `actions` (extra footer buttons).
 */

interface FileDetailsPage {
    fileID?: string;
    bank: string;
    fileName: string;
    uploadDate: string;
    statementCount: number;
    onDownload: () => void;
    /** ak-86w4: omitted = this record can't be deleted here (button disabled, with the reason). */
    onDelete?: () => void;
    /** Why Delete is unavailable (shown as its title / label when onDelete is omitted). */
    deleteUnavailable?: string;
    style?: React.CSSProperties;
    category?: string;
    status?: string;
    summary_text?: string;
    has_pdf?: boolean;
    email_date?: string;
    subject?: string;
    sender?: string;
    extraction_summary?: Record<string, any>;
    period_start?: string;
    period_end?: string;
    /** Human-readable reason line (e.g. why a statement needs attention). */
    reason?: string;
    /** Extra footer actions (e.g. Retry). */
    actions?: React.ReactNode;
}

const statusConfig: Record<string, {label: string; tone: "ok" | "warn" | "bad"}> = {
    processed: {label: "Processed", tone: "ok"},
    skipped: {label: "Skipped", tone: "warn"},
    failed: {label: "Failed", tone: "bad"},
    // ak-az5r: the mail run stopped retrying after 3 identical failures.
    needs_attention: {label: "Needs attention", tone: "warn"},
};

const DAY_FMT = new Intl.DateTimeFormat("en-GB", {day: "numeric", month: "short", year: "numeric"});
const DAY_UTC_FMT = new Intl.DateTimeFormat("en-GB", {day: "numeric", month: "short", year: "numeric", timeZone: "UTC"});
const TIME_FMT = new Intl.DateTimeFormat("en-GB", {hour: "2-digit", minute: "2-digit", hour12: false});

/** "1 Sep 2026" — a bare yyyy-mm-dd is a calendar date, formatted in UTC. */
function fmtDay(value: string | undefined | null): string | null {
    if (!value) return null;
    if (/^\d{4}-\d{2}-\d{2}$/.test(value)) {
        const d = new Date(`${value}T00:00:00Z`);
        return Number.isNaN(d.getTime()) ? value : DAY_UTC_FMT.format(d);
    }
    const d = new Date(value);
    return Number.isNaN(d.getTime()) ? value : DAY_FMT.format(d);
}

/** "1 Oct 2026, 09:12" (time only when the value carries one). */
function fmtStamp(value: string | undefined | null): string {
    if (!value) return "—";
    if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return fmtDay(value) ?? value;
    const d = new Date(value);
    if (Number.isNaN(d.getTime())) return value;
    return `${DAY_FMT.format(d)}, ${TIME_FMT.format(d)}`;
}

const FileDetailsCard: React.FC<FileDetailsPage> = (props) => {
    const {
        fileID, bank, fileName, uploadDate, statementCount, onDownload, onDelete, deleteUnavailable, style,
        status, summary_text, has_pdf, email_date, subject, extraction_summary, reason, actions,
    } = props;
    const [deleteConfirm, setDeleteConfirm] = useState(false);
    const [downloadDialog, setDownloadDialog] = useState(false);

    const displayName = subject || fileName;
    const bankName = bank ? bankLabel(bank) : "Unknown";
    const statusInfo = status ? statusConfig[status] : undefined;

    const inserted = extraction_summary?.inserted ?? 0;
    const duplicates = extraction_summary?.duplicates ?? 0;
    const periodStart = props.period_start || extraction_summary?.period_start;
    const periodEnd = props.period_end || extraction_summary?.period_end;
    const period = periodStart && periodEnd
        ? `${fmtDay(periodStart)} – ${fmtDay(periodEnd)}`
        : extraction_summary?.period || null;

    // BE: local_* ids only drop the PDF; any other id also deletes the
    // file's imported transactions (see ConfirmDeleteDialog).
    const removesTransactions = !(fileID ?? "").startsWith("local_");
    const toneClass = statusInfo ? styles[`tone_${statusInfo.tone}`] : "";
    const edgeClass = status === "failed"
        ? styles.cardFailed
        : status === "needs_attention"
            ? styles.cardAttention
            : status === "skipped" ? styles.cardSkipped : "";

    return (
        <div className={`${styles.card} ${edgeClass}`} style={style}>
            <div className={styles.cardHeader}>
                <span className={styles.mono} title={bankName} aria-hidden="true">{bankMonogram(bank)}</span>
                <span className={styles.headerInfo}>
                    <span className={styles.bankName}>{bankName}</span>
                    <span className={styles.subject} title={displayName}>{displayName}</span>
                </span>
                {statusInfo && (
                    <span className={`${styles.statusChip} ${toneClass}`}>{statusInfo.label}</span>
                )}
            </div>

            <div className={styles.statsRow}>
                {statementCount > 0 && (
                    <span><strong>{statementCount}</strong> items extracted</span>
                )}
                {inserted > 0 && (
                    <span className={styles.statOk}><strong>{inserted}</strong> inserted</span>
                )}
                {duplicates > 0 && (
                    <span className={styles.statWarn}><strong>{duplicates}</strong> duplicates</span>
                )}
                {period && <span>{period}</span>}
            </div>
            {/* ak-az5r: a human reason supersedes the BE's raw "code: text" summary. */}
            {!reason && summary_text && statementCount === 0 && (
                <span className={styles.summaryText}>{summary_text}</span>
            )}
            {reason && (
                <span className={`${styles.reason} ${status === "needs_attention" ? styles.reasonWarn : ""}`}>
                    {reason}
                </span>
            )}

            <div className={styles.cardFooter}>
                <span className={styles.date}>{fmtStamp(email_date || uploadDate)}</span>
                {actions}
                <button
                    type="button"
                    className={`btn btn-icon ${styles.iconBtn} ${styles.dlBtn}`}
                    onClick={() => setDownloadDialog(true)}
                    disabled={has_pdf === false}
                    title={has_pdf === false ? "PDF not available" : "Download PDF"}
                    aria-label={has_pdf === false ? "PDF not available" : `Download ${displayName}`}
                >
                    <i className="ph ph-download-simple" aria-hidden="true"/>
                </button>
                <button
                    type="button"
                    className={`btn btn-icon ${styles.iconBtn}`}
                    onClick={() => setDeleteConfirm(true)}
                    disabled={!onDelete}
                    title={onDelete ? "Delete" : (deleteUnavailable ?? "Can't be deleted here")}
                    aria-label={onDelete ? `Delete ${displayName}` : (deleteUnavailable ?? "Can't be deleted here")}
                >
                    <i className="ph ph-trash" aria-hidden="true"/>
                </button>
            </div>

            <ConfirmDownloadDialog
                open={downloadDialog}
                fileLabel={displayName}
                onCancel={() => setDownloadDialog(false)}
                onConfirm={() => {
                    setDownloadDialog(false);
                    onDownload();
                }}
            />
            <ConfirmDeleteDialog
                open={deleteConfirm}
                fileLabel={displayName}
                removesTransactions={removesTransactions}
                itemCount={inserted || undefined}
                onCancel={() => setDeleteConfirm(false)}
                onConfirm={() => {
                    setDeleteConfirm(false);
                    onDelete?.();
                }}
            />
        </div>
    );
};

export default FileDetailsCard;
