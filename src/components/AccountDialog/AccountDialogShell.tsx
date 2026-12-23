import React, {useEffect, useRef} from "react";
import useModalA11y from "../../hooks/useModalA11y.ts";
import style from "./AccountDialogShell.module.scss";

/**
 * ak-recs: shared Nocturne shell for the account-menu dialogs, per
 * AccountMenu.dc.html: accent icon + 15px title header (optional refresh),
 * close X, divider, padded body. Backdrop / Esc close; useModalA11y.
 */
interface Props {
    open: boolean;
    onClose: () => void;
    title: string;
    icon: string;
    /** CSS width, design: 420px (password / sign-out), 480px (timestamps). */
    width?: string;
    onRefresh?: () => void;
    refreshing?: boolean;
    /** Block Esc / backdrop close (e.g. while saving). */
    locked?: boolean;
    /** ak-71dv: extra header controls before Refresh (Jobs: job select + Run Now). */
    headerActions?: React.ReactNode;
    /** ak-71dv: footer row under the body (File timestamps: Close). */
    footer?: React.ReactNode;
    /** ak-71dv: full screen at ≤600px wide or ≤500px tall (Jobs). */
    fullScreenOnPhone?: boolean;
    /** Accessible name when it differs from the visible title. */
    ariaLabel?: string;
    children: React.ReactNode;
}

const AccountDialogShell: React.FC<Props> = ({
    open, onClose, title, icon, width = "420px", onRefresh, refreshing, locked,
    headerActions, footer, fullScreenOnPhone, ariaLabel, children,
}) => {
    const panelRef = useRef<HTMLDivElement | null>(null);
    useModalA11y({open, panelRef: panelRef as React.RefObject<HTMLElement>, onBack: () => { if (!locked) onClose(); }});

    useEffect(() => {
        if (!open) return;
        const onKey = (e: KeyboardEvent) => {
            if (e.key === "Escape" && !locked) onClose();
        };
        document.addEventListener("keydown", onKey);
        return () => document.removeEventListener("keydown", onKey);
    }, [open, locked, onClose]);

    if (!open) return null;

    return (
        <div className={`${style.backdrop} ${fullScreenOnPhone ? style.backdropPhoneFull : ""}`} onMouseDown={() => !locked && onClose()} role="presentation">
            <div
                ref={panelRef}
                className={`${style.panel} ${fullScreenOnPhone ? style.panelPhoneFull : ""}`}
                style={{width: `min(${width}, 100%)`}}
                role="dialog"
                aria-modal="true"
                aria-label={ariaLabel ?? title}
                tabIndex={-1}
                onMouseDown={(e) => e.stopPropagation()}
            >
                <div className={style.head}>
                    <i className={`ph ${icon} ${style.icon}`} aria-hidden="true"/>
                    <span className={style.title}>{title}</span>
                    {headerActions}
                    {onRefresh && (
                        <button
                            type="button"
                            className={`btn btn-icon ${style.headBtn}`}
                            onClick={onRefresh}
                            disabled={refreshing}
                            title="Refresh"
                            aria-label="Refresh"
                        >
                            <i className="ph ph-arrows-clockwise" aria-hidden="true"/>
                        </button>
                    )}
                    <button
                        type="button"
                        className={`btn btn-icon ${style.headBtn}`}
                        onClick={onClose}
                        disabled={locked}
                        aria-label="Close"
                    >
                        <i className="ph ph-x" aria-hidden="true"/>
                    </button>
                </div>
                <div className={style.body}>{children}</div>
                {footer && <div className={style.footer}>{footer}</div>}
            </div>
        </div>
    );
};

export default AccountDialogShell;
