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
    children: React.ReactNode;
}

const AccountDialogShell: React.FC<Props> = ({
    open, onClose, title, icon, width = "420px", onRefresh, refreshing, locked, children,
}) => {
    const panelRef = useRef<HTMLDivElement | null>(null);
    useModalA11y({open, panelRef: panelRef as React.RefObject<HTMLElement>});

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
        <div className={style.backdrop} onMouseDown={() => !locked && onClose()} role="presentation">
            <div
                ref={panelRef}
                className={style.panel}
                style={{width: `min(${width}, 100%)`}}
                role="dialog"
                aria-modal="true"
                aria-label={title}
                tabIndex={-1}
                onMouseDown={(e) => e.stopPropagation()}
            >
                <div className={style.head}>
                    <i className={`ph ${icon} ${style.icon}`} aria-hidden="true"/>
                    <span className={style.title}>{title}</span>
                    {onRefresh && (
                        <button
                            type="button"
                            className={`btn btn-icon ${style.headBtn}`}
                            onClick={onRefresh}
                            disabled={refreshing}
                            title="Refresh"
                            aria-label="Refresh"
                        >
                            <i className="ph ph-arrow-clockwise" aria-hidden="true"/>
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
            </div>
        </div>
    );
};

export default AccountDialogShell;
