import React, {useEffect, useState} from "react";
import AccountDialogShell from "./AccountDialogShell.tsx";
import style from "./SignOutDialog.module.scss";

/**
 * ak-recs: sign-out confirm per AccountMenu.dc.html (dSignout). Sign out was
 * a one-click menu item; it now asks first. `onConfirm` runs the existing
 * Firebase signOut → "/" flow owned by the Header.
 */
interface Props {
    open: boolean;
    onClose: () => void;
    onConfirm: () => Promise<void> | void;
}

const SignOutDialog: React.FC<Props> = ({open, onClose, onConfirm}) => {
    const [busy, setBusy] = useState(false);
    useEffect(() => {
        if (!open) setBusy(false);
    }, [open]);

    return (
        <AccountDialogShell open={open} onClose={onClose} title="Sign out?" icon="ph-sign-out" locked={busy}>
            <span className={style.body}>
                You'll need to sign in again. Your Kite session and connected Google accounts stay linked.
            </span>
            <div className={style.actions}>
                <button type="button" className="btn btn-secondary" onClick={onClose} disabled={busy} autoFocus>
                    Stay signed in
                </button>
                <button
                    type="button"
                    className="btn btn-primary"
                    disabled={busy}
                    onClick={async () => {
                        setBusy(true);
                        try {
                            await onConfirm();
                        } finally {
                            setBusy(false);
                        }
                    }}
                >
                    <i className="ph ph-sign-out" aria-hidden="true"/>
                    {busy ? "Signing out…" : "Sign out"}
                </button>
            </div>
        </AccountDialogShell>
    );
};

export default SignOutDialog;
