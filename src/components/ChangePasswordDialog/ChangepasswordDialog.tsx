import React, {useEffect, useState} from "react";
import {updatePassword} from "firebase/auth";
import {auth} from "../FirebaseConfig.tsx";
import {useMessage} from "../../contexts/MessageContext.tsx";
import AccountDialogShell from "../AccountDialog/AccountDialogShell.tsx";
import style from "./ChangePasswordDialog.module.scss";

/**
 * ak-recs: Change password, Nocturne port of the MUI dialog per
 * AccountMenu.dc.html (dPassword). Render-check B5 failures fixed:
 * - a "Confirm new password" field + "Passwords don't match." message;
 * - the submit button is disabled until both fields are filled, match and
 *   meet Firebase's 6-character minimum;
 * - errors are reported (the old dialog awaited updatePassword with no
 *   catch, so a failure — e.g. auth/requires-recent-login — was silent).
 * Same Firebase call as before (updatePassword on auth.currentUser).
 * Values live in component state only and are cleared on close.
 */

const MIN_LEN = 6; // Firebase Auth's minimum password length

interface ChangePasswordDialogProps {
    open: boolean;
    onClose: () => void;
}

function errorMessage(e: unknown): string {
    const code = (e as {code?: string})?.code;
    if (code === "auth/requires-recent-login") {
        return "For security, sign out and sign in again, then change your password.";
    }
    if (code === "auth/weak-password") return `Use at least ${MIN_LEN} characters.`;
    return "Couldn't update the password. Try again.";
}

const ChangepasswordDialog: React.FC<ChangePasswordDialogProps> = ({open, onClose}) => {
    const {setPayload} = useMessage();
    const [pw1, setPw1] = useState("");
    const [pw2, setPw2] = useState("");
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);

    useEffect(() => {
        if (!open) {
            setPw1("");
            setPw2("");
            setBusy(false);
            setError(null);
        }
    }, [open]);

    const tooShort = pw1.length > 0 && pw1.length < MIN_LEN;
    const mismatch = pw2.length > 0 && pw1 !== pw2;
    const disabled = busy || pw1.length < MIN_LEN || pw2.length === 0 || pw1 !== pw2;

    const save = async () => {
        if (disabled) return;
        const user = auth.currentUser;
        if (!user) {
            setError("You're signed out. Sign in again to change your password.");
            return;
        }
        setBusy(true);
        setError(null);
        try {
            await updatePassword(user, pw1);
            setPayload({type: "success", message: "Password updated"});
            onClose();
        } catch (e) {
            setError(errorMessage(e));
            setBusy(false);
        }
    };

    return (
        <AccountDialogShell open={open} onClose={onClose} title="Change password" icon="ph-key" locked={busy}>
            <form
                className={style.form}
                onSubmit={(e) => {
                    e.preventDefault();
                    void save();
                }}
            >
                {/* ak-5tbv: password managers (iOS Keychain, Chrome) save the new
                    password against the account only if the form names it. */}
                <input
                    type="text"
                    name="username"
                    autoComplete="username"
                    value={auth.currentUser?.email ?? ""}
                    readOnly
                    hidden
                    aria-hidden="true"
                    tabIndex={-1}
                />
                <div className="field">
                    <label htmlFor="cp-new">New password</label>
                    <input
                        id="cp-new"
                        className="input"
                        type="password"
                        autoComplete="new-password"
                        value={pw1}
                        onChange={(e) => setPw1(e.target.value)}
                        disabled={busy}
                        autoFocus
                    />
                </div>
                <div className="field">
                    <label htmlFor="cp-confirm">Confirm new password</label>
                    <input
                        id="cp-confirm"
                        className="input"
                        type="password"
                        autoComplete="new-password"
                        value={pw2}
                        onChange={(e) => setPw2(e.target.value)}
                        disabled={busy}
                    />
                </div>
                {tooShort && <span className={style.hint}>At least {MIN_LEN} characters.</span>}
                {mismatch && <span className={style.error}>Passwords don't match.</span>}
                {error && <span className={style.error} role="alert">{error}</span>}
                <div className={style.actions}>
                    <button type="button" className="btn btn-secondary" onClick={onClose} disabled={busy}>
                        Cancel
                    </button>
                    <button type="submit" className="btn btn-primary" disabled={disabled}>
                        {busy ? "Updating…" : "Update password"}
                    </button>
                </div>
            </form>
        </AccountDialogShell>
    );
};

export default ChangepasswordDialog;
