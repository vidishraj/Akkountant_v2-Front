import React, {useEffect, useRef, useState} from "react";
import useModalA11y from "../../hooks/useModalA11y.ts";
import {bankName} from "../../utils/bankLabels.ts";
import {useMessage} from "../../contexts/MessageContext.tsx";
import {
    fetchStatementPasswordStatus,
    setStatementPassword,
    StatementPasswordStatus,
} from "../../services/transactionService.ts";
import styles from "./StatementsDialogs.module.scss";

/**
 * ak-wfur: Nocturne dialogs for Transactions › Statements, per the
 * 2026-11-24 Transactions.dc.html `dlg` states (banks / fileDl / fileDel).
 * Replaces the MUI DialogComponent / OptBanksDialog surfaces.
 */

interface ShellProps {
    open: boolean;
    onClose: () => void;
    label: string;
    children: React.ReactNode;
}

const DialogShell: React.FC<ShellProps> = ({open, onClose, label, children}) => {
    const panelRef = useRef<HTMLDivElement | null>(null);
    useModalA11y({open, panelRef: panelRef as React.RefObject<HTMLElement>, onBack: onClose});
    useEffect(() => {
        if (!open) return;
        const onKey = (e: KeyboardEvent) => {
            if (e.key === "Escape") onClose();
        };
        document.addEventListener("keydown", onKey);
        return () => document.removeEventListener("keydown", onKey);
    }, [open, onClose]);
    if (!open) return null;
    return (
        <div className={styles.backdrop} onMouseDown={onClose} role="presentation">
            <div
                ref={panelRef}
                className={styles.panel}
                role="dialog"
                aria-modal="true"
                aria-label={label}
                tabIndex={-1}
                onMouseDown={(e) => e.stopPropagation()}
            >
                {children}
            </div>
        </div>
    );
};

interface ConfirmProps {
    open: boolean;
    onCancel: () => void;
    onConfirm: () => void;
    fileLabel: string;
}

/** design dlg "fileDl" */
export const ConfirmDownloadDialog: React.FC<ConfirmProps> = ({open, onCancel, onConfirm, fileLabel}) => (
    <DialogShell open={open} onClose={onCancel} label="Download statement">
        <span className={styles.title}>Download {fileLabel}?</span>
        <span className={styles.body}>The original statement PDF is saved to this device.</span>
        <div className={styles.actions}>
            <button type="button" className="btn btn-secondary" onClick={onCancel}>Cancel</button>
            <button type="button" className="btn btn-primary" onClick={onConfirm}>
                <i className="ph ph-download-simple" aria-hidden="true"/>Download
            </button>
        </div>
    </DialogShell>
);

interface DeleteProps extends ConfirmProps {
    /**
     * What the BE delete actually does for this file. `local_` statements only
     * remove the PDF; every other (Gmail/Drive) statement ALSO deletes the
     * transactions imported from it (transactionsService.deleteFile →
     * deleteTransactionsFromAFile). The copy must say which.
     */
    removesTransactions: boolean;
    itemCount?: number;
}

/** design dlg "fileDel" — copy follows the real BE behaviour, see DeleteProps. */
export const ConfirmDeleteDialog: React.FC<DeleteProps> = ({
    open, onCancel, onConfirm, fileLabel, removesTransactions, itemCount,
}) => (
    <DialogShell open={open} onClose={onCancel} label="Delete statement">
        <span className={styles.kicker}>
            <i className="ph ph-warning" aria-hidden="true"/>Destructive action
        </span>
        {/* The file name is quoted: it is a name, not part of the sentence. */}
        <span className={styles.title}>Delete “{fileLabel}”?</span>
        <span className={styles.body}>
            {removesTransactions
                ? `The statement file is removed, and so are the ${itemCount ? `${itemCount} ` : ""}transactions imported from it. Your ledger totals will change.`
                : "The statement file is removed. Transactions already imported from it stay in your ledger."}
        </span>
        <div className={styles.actions}>
            <button type="button" className="btn btn-secondary" onClick={onCancel}>Keep</button>
            <button type="button" className={`btn btn-secondary ${styles.dangerBtn}`} onClick={onConfirm}>
                {removesTransactions ? "Delete file and transactions" : "Delete file"}
            </button>
        </div>
    </DialogShell>
);

interface PasswordsProps {
    open: boolean;
    onClose: () => void;
    /** Opted bank keys — fallback list when the status endpoint is unavailable. */
    banks: string[];
    /** Pre-tick one bank (e.g. from an unlock_failed statement). */
    initialBank?: string;
    /** Called after at least one password was saved (refresh status labels). */
    onSaved?: () => void;
}

type PwPhase = "loading" | "ready" | "unavailable" | "saving";

const MAX_PW = 128;

/**
 * design dlg "banks" — Statement PDF passwords, wired to the ak-3rwh
 * contract: GET /statementPasswords (status only, never a secret) and
 * PUT /statementPasswords/<bank> {password} per ticked bank.
 * - Passwords are write-only, sent exactly as typed (no trim), never logged,
 *   and only held in this component's state; cleared on close / after save.
 * - If the status endpoint is unavailable (BE not deployed yet), the dialog
 *   falls back to the opted-bank list with saving disabled. It never uses the
 *   legacy /setOptedBanks (that call overwrites optedBanks).
 */
export const StatementPasswordsDialog: React.FC<PasswordsProps> = ({open, onClose, banks, initialBank, onSaved}) => {
    const {setPayload} = useMessage();
    const [phase, setPhase] = useState<PwPhase>("loading");
    const [status, setStatus] = useState<StatementPasswordStatus[]>([]);
    const [on, setOn] = useState<Record<string, boolean>>({});
    const [pw, setPw] = useState<Record<string, string>>({});
    const [errors, setErrors] = useState<Record<string, string>>({});

    useEffect(() => {
        setPw({});
        setErrors({});
        if (!open) {
            setOn({});
            return;
        }
        setOn(initialBank ? {[initialBank]: true} : {});
        let live = true;
        setPhase("loading");
        fetchStatementPasswordStatus()
            .then((rows) => {
                if (!live) return;
                setStatus(Array.isArray(rows) ? rows : []);
                setPhase("ready");
            })
            .catch(() => {
                if (live) setPhase("unavailable");
            });
        return () => {
            live = false;
        };
    }, [open, initialBank]);

    // needsPassword first, then opted, then the rest (BE enum order otherwise).
    const rows: {bank: string; info?: StatementPasswordStatus}[] = phase === "unavailable" || phase === "loading"
        ? (initialBank && !banks.includes(initialBank) ? [initialBank, ...banks] : banks).map((bank) => ({bank}))
        : status
            .map((info, i) => ({info, i}))
            .sort((a, b) =>
                Number(b.info.needsPassword) - Number(a.info.needsPassword)
                || Number(b.info.opted) - Number(a.info.opted)
                || a.i - b.i)
            .map(({info}) => ({bank: info.bank, info}));

    const ticked = Object.keys(on).filter((b) => on[b]);
    const canSave = phase === "ready"
        && ticked.length > 0
        && ticked.every((b) => (pw[b] ?? "").length >= 1 && (pw[b] ?? "").length <= MAX_PW);

    const submit = async () => {
        if (!canSave) return;
        setPhase("saving");
        const failed: Record<string, string> = {};
        let saved = 0;
        let requeued = 0;
        for (const bank of ticked) {
            try {
                const res = await setStatementPassword(bank, pw[bank]);
                saved += 1;
                requeued += Number(res?.requeued) || 0;
            } catch (e: unknown) {
                const code = (e as {response?: {data?: {error_code?: string}}})?.response?.data?.error_code;
                failed[bank] = code === "INVALID_PASSWORD"
                    ? `Password must be 1–${MAX_PW} characters.`
                    : code === "UNKNOWN_BANK" ? "Unknown bank." : "Could not save. Try again.";
            }
        }
        // Drop every typed value that was sent successfully; keep failures for a retry.
        setPw((s) => Object.fromEntries(Object.entries(s).filter(([b]) => b in failed)));
        setOn(Object.fromEntries(Object.keys(failed).map((b) => [b, true])));
        setErrors(failed);
        if (saved > 0) {
            onSaved?.();
            setPayload({
                type: "success",
                message: `Saved ${saved} statement ${saved === 1 ? "password" : "passwords"}`
                    + (requeued ? ` · ${requeued} ${requeued === 1 ? "statement" : "statements"} queued for retry` : ""),
            });
        }
        if (Object.keys(failed).length === 0) {
            onClose();
            return;
        }
        try {
            setStatus(await fetchStatementPasswordStatus());
        } catch {
            /* keep the previous status */
        }
        setPhase("ready");
    };

    const statusText = (info?: StatementPasswordStatus) => {
        if (!info) return null;
        if (info.needsPassword) {
            const n = info.unlockFailedCount;
            return <span className={styles.statusWarn}>{n} {n === 1 ? "statement" : "statements"} waiting</span>;
        }
        return <span className={styles.statusMuted}>{info.hasPassword ? "Set" : "Not set"}</span>;
    };

    return (
        <DialogShell open={open} onClose={onClose} label="Statement PDF passwords">
            <span className={styles.title}>Statement PDF passwords</span>
            <span className={styles.body}>
                Banks email password-protected statements. Pick the banks and enter each PDF password so
                statements can be read. Passwords are sent once and never shown again.
            </span>
            <div className={styles.bankList} aria-busy={phase === "loading"}>
                {rows.length === 0 && <span className={styles.muted}>No accounts yet.</span>}
                {rows.map(({bank, info}) => (
                    <div key={bank} className={styles.bankRow}>
                        <label className={`radio ${styles.bankLabel}`}>
                            <input
                                type="checkbox"
                                checked={!!on[bank]}
                                disabled={phase === "saving"}
                                onChange={() => setOn((s) => ({...s, [bank]: !s[bank]}))}
                            />
                            <span className={`dot ${styles.checkDot}`}/>
                            {bankName(bank)}
                        </label>
                        {statusText(info)}
                        {on[bank] && (
                            <input
                                className={`input ${styles.pwInput}`}
                                type="password"
                                autoComplete="new-password"
                                maxLength={MAX_PW}
                                placeholder={info?.hasPassword ? "Replace password *" : "Enter password *"}
                                aria-label={`${bankName(bank)} statement password`}
                                disabled={phase === "saving"}
                                value={pw[bank] ?? ""}
                                onChange={(e) => {
                                    const v = e.target.value;
                                    setPw((s) => ({...s, [bank]: v}));
                                }}
                            />
                        )}
                        {errors[bank] && <span className={styles.rowError} role="alert">{errors[bank]}</span>}
                    </div>
                ))}
            </div>
            {phase === "unavailable" && (
                <span className={styles.notice} role="note">
                    <i className="ph ph-info" aria-hidden="true"/>
                    Saving passwords isn't available yet. Try again after the next update.
                </span>
            )}
            <div className={styles.actions}>
                <button type="button" className="btn btn-secondary" onClick={onClose} disabled={phase === "saving"}>
                    Cancel
                </button>
                <button type="button" className="btn btn-primary" onClick={submit} disabled={!canSave}>
                    {phase === "saving" ? "Saving…" : "Done"}
                </button>
            </div>
        </DialogShell>
    );
};
