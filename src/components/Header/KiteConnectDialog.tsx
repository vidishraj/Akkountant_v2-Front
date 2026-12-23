import React, {useEffect, useRef, useState} from "react";
import useModalA11y from "../../hooks/useModalA11y.ts";
import style from "./KiteConnectDialog.module.scss";

/**
 * ak-c2f9 (matrix X1, ak-qfax row 15): "Connect to Zerodha Kite" confirm,
 * per Akkountant Redesign.dc.html dlg "kite". The chip used to jump straight
 * to Zerodha; now it explains first. Connect runs the existing
 * KiteContext.beginReconnect (OAuth redirect; App.tsx handles the return).
 * ak-n18d: in the installed app Connect opens a sign-in window instead; the
 * URL is prefetched when the dialog opens (onOpen) so the tap opens it at once.
 */
interface Props {
    open: boolean;
    onClose: () => void;
    onConnect: () => Promise<void>;
    onOpen?: () => void;
}

const KiteConnectDialog: React.FC<Props> = ({open, onClose, onConnect, onOpen}) => {
    const [busy, setBusy] = useState(false);
    const panelRef = useRef<HTMLDivElement | null>(null);
    useModalA11y({open, panelRef: panelRef as React.RefObject<HTMLElement>, onBack: () => { if (!busy) onClose(); }});

    useEffect(() => {
        if (open) onOpen?.();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [open]);

    useEffect(() => {
        if (!open) {
            setBusy(false);
            return;
        }
        const onKey = (e: KeyboardEvent) => {
            if (e.key === "Escape" && !busy) onClose();
        };
        document.addEventListener("keydown", onKey);
        return () => document.removeEventListener("keydown", onKey);
    }, [open, busy, onClose]);

    if (!open) return null;

    return (
        <div className={style.backdrop} onMouseDown={() => !busy && onClose()} role="presentation">
            <div
                ref={panelRef}
                className={style.panel}
                role="dialog"
                aria-modal="true"
                aria-labelledby="kite-connect-title"
                tabIndex={-1}
                onMouseDown={(e) => e.stopPropagation()}
            >
                <div id="kite-connect-title" className={style.title}>
                    <i className="ph ph-plugs" aria-hidden="true"/>Connect to Zerodha Kite
                </div>
                <div className={style.body}>
                    <span>Connect your Zerodha account to automatically sync your stock holdings and positions.</span>
                    <span className={style.muted}>
                        Zerodha Kite opens for secure sign-in; when you're done, come back to Akkountant.
                        Kite sessions expire daily, so this is a once-a-morning step.
                    </span>
                </div>
                <div className={style.actions}>
                    <button type="button" className="btn btn-secondary" onClick={onClose} disabled={busy}>
                        Cancel
                    </button>
                    <button
                        type="button"
                        className="btn btn-primary"
                        disabled={busy}
                        onClick={async () => {
                            setBusy(true);
                            try {
                                await onConnect();
                            } finally {
                                setBusy(false);
                            }
                            // The sign-in has moved to its own window (or the page is leaving).
                            onClose();
                        }}
                    >
                        <i className="ph ph-link" aria-hidden="true"/>
                        {busy ? "Connecting…" : "Connect to Kite"}
                    </button>
                </div>
            </div>
        </div>
    );
};

export default KiteConnectDialog;
