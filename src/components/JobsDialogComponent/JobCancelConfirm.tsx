import React, {useEffect, useId, useRef} from "react";
import {createPortal} from "react-dom";
import useModalA11y from "../../hooks/useModalA11y";
import {jobCancelCopy, type JobCancelRequest} from "./jobCancel";
import style from "./JobsDialog.module.scss";

/**
 * ak-mly8: confirm before cancelling scheduled jobs (a row's Cancel, or
 * Cancel selected). Same shape as the app's other destructive gates
 * (role=alertdialog, ph-warning, useModalA11y focus trap): Esc, the backdrop
 * and "Keep" dismiss; the confirm button has focus, so Enter confirms.
 * Portalled above the Jobs dialog, which is locked while this is open.
 */
interface Props {
    request: JobCancelRequest | null;
    busy: boolean;
    onConfirm: () => void;
    onCancel: () => void;
}

const JobCancelConfirm: React.FC<Props> = ({request, busy, onConfirm, onCancel}) => {
    const open = request !== null;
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

    if (!request) return null;
    const copy = jobCancelCopy(request);

    return createPortal(
        <div className={`dialog-backdrop ${style.cancelConfirmBackdrop}`} onMouseDown={() => { if (!busy) onCancel(); }} role="presentation">
            <div
                ref={panelRef}
                className={`dialog ${style.cancelConfirmPanel}`}
                role="alertdialog"
                aria-modal="true"
                aria-labelledby={titleId}
                aria-describedby={bodyId}
                onMouseDown={(e) => e.stopPropagation()}
            >
                <div id={titleId} className={`dialog-title ${style.cancelConfirmTitle}`}>
                    <i className={`ph ph-warning ${style.cancelConfirmIcon}`} aria-hidden/>
                    {copy.heading}
                </div>
                <div id={bodyId} className="dialog-body">{copy.body}</div>
                <div className="dialog-actions">
                    <button type="button" className="btn btn-secondary" onClick={onCancel} disabled={busy}>
                        Keep
                    </button>
                    <button
                        ref={confirmRef}
                        type="button"
                        className={`btn btn-secondary ${style.cancelConfirmDanger}`}
                        onClick={onConfirm}
                        disabled={busy}
                    >
                        <i className="ph ph-x-circle" aria-hidden/>
                        {busy ? "Cancelling…" : copy.confirmLabel}
                    </button>
                </div>
            </div>
        </div>,
        document.body,
    );
};

export default JobCancelConfirm;
