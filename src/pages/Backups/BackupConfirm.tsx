import React, {useEffect, useId, useRef} from "react";
import {createPortal} from "react-dom";
import useModalA11y from "../../hooks/useModalA11y";
import style from "./Backups.module.scss";

/**
 * ak-ey6z: the Backups page's confirm gate (Cancel a backup, revoke a
 * Shortcut, re-baseline events). Same shape as the app's other gates:
 * role=alertdialog, focus trap via useModalA11y, the safe button first in
 * reading order, the confirm button focused, Esc / backdrop / Back dismiss.
 */
export interface ConfirmCopy {
    heading: string;
    body: string;
    confirm: string;
    keep: string;
    danger?: boolean;
}

interface Props {
    copy: ConfirmCopy | null;
    busy: boolean;
    onConfirm: () => void;
    onCancel: () => void;
}

const BackupConfirm: React.FC<Props> = ({copy, busy, onConfirm, onCancel}) => {
    const open = copy !== null;
    const panelRef = useRef<HTMLDivElement | null>(null);
    const confirmRef = useRef<HTMLButtonElement | null>(null);
    const titleId = useId();
    const bodyId = useId();

    useModalA11y({
        open,
        panelRef: panelRef as React.RefObject<HTMLElement>,
        firstFocusableRef: confirmRef as React.RefObject<HTMLElement>,
        onBack: () => { if (!busy) onCancel(); },
    });

    useEffect(() => {
        if (!open) return;
        const onKey = (e: KeyboardEvent) => {
            if (e.key === "Escape" && !busy) onCancel();
        };
        document.addEventListener("keydown", onKey);
        return () => document.removeEventListener("keydown", onKey);
    }, [open, busy, onCancel]);

    if (!copy) return null;
    return createPortal(
        <div className={style.dialogBackdrop} onMouseDown={() => { if (!busy) onCancel(); }} role="presentation">
            <div
                ref={panelRef}
                className={style.confirmDialog}
                role="alertdialog"
                aria-modal="true"
                aria-labelledby={titleId}
                aria-describedby={bodyId}
                onMouseDown={(e) => e.stopPropagation()}
            >
                <div id={titleId} className={style.confirmTitle}>
                    {copy.danger && <i className="ph ph-warning" aria-hidden/>}
                    {copy.heading}
                </div>
                <div id={bodyId} className={style.confirmBody}>{copy.body}</div>
                <div className={style.confirmActions}>
                    <button type="button" className="btn btn-secondary" onClick={onCancel} disabled={busy}>
                        {copy.keep}
                    </button>
                    <button
                        ref={confirmRef}
                        type="button"
                        className={`btn ${copy.danger ? `btn-secondary ${style.dangerBtn}` : "btn-primary"}`}
                        onClick={onConfirm}
                        disabled={busy}
                        aria-busy={busy}
                    >
                        {busy ? "Working…" : copy.confirm}
                    </button>
                </div>
            </div>
        </div>,
        document.body,
    );
};

export default BackupConfirm;
