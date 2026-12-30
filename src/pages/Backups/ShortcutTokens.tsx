import React, {useCallback, useEffect, useId, useRef, useState} from "react";
import {createPortal} from "react-dom";
import useModalA11y from "../../hooks/useModalA11y";
import {useMessage} from "../../contexts/MessageContext.tsx";
import {createShortcutToken, fetchShortcutTokens, revokeShortcutToken} from "../../services/backupService.ts";
import {
    agoText,
    type BackupDevice,
    istText,
    readCreatedToken,
    readShortcutTokens,
    type ShortcutToken,
    tokenErrorText,
    tokenLabel,
    TOKEN_LABEL_MAX,
    wireId,
    authHeaderValue,
} from "../../utils/backups.ts";
import BackupConfirm from "./BackupConfirm.tsx";
import style from "./Backups.module.scss";

/**
 * ak-ey6z (contract ak-9te8): Shortcut tokens. Each token runs ONE device's
 * backup from an iOS Shortcut ("Back up my iPhone"), is shown once, and can be
 * revoked. The secret lives only in the reveal dialog's state and is cleared
 * when it closes; it is never written to storage or logged.
 */
interface Props {
    devices: BackupDevice[];
}

type Load = "loading" | "ready" | "failed";

const ShortcutTokens: React.FC<Props> = ({devices}) => {
    const {setPayload} = useMessage();
    const [tokens, setTokens] = useState<ShortcutToken[]>([]);
    const [load, setLoad] = useState<Load>("loading");
    const seq = useRef(0);
    const paired = devices.filter((d) => !d.staleSince);
    const [deviceId, setDeviceId] = useState<string>("");
    const [name, setName] = useState("");
    const [nameError, setNameError] = useState<string | null>(null);
    const [creating, setCreating] = useState(false);
    const [secret, setSecret] = useState<{value: string; label: string} | null>(null);
    const [revoke, setRevoke] = useState<ShortcutToken | null>(null);
    const [revoking, setRevoking] = useState(false);

    const refresh = useCallback(() => {
        const s = ++seq.current;
        fetchShortcutTokens().then(({status, data}) => {
            if (s !== seq.current) return;
            const list = status === 200 ? readShortcutTokens(data) : null;
            if (!list) {
                setLoad("failed");
                return;
            }
            setTokens(list);
            setLoad("ready");
        });
    }, []);

    useEffect(() => {
        refresh();
    }, [refresh]);

    useEffect(() => {
        if (!paired.some((d) => d.id === deviceId)) setDeviceId(paired[0]?.id ?? "");
    }, [paired, deviceId]);

    const create = async (e: React.FormEvent) => {
        e.preventDefault();
        if (creating) return;
        const l = tokenLabel(name);
        if (!l.ok) {
            setNameError(l.message);
            return;
        }
        const id = wireId(deviceId);
        if (id === null) {
            setNameError("Pick an iPhone.");
            return;
        }
        setNameError(null);
        setCreating(true);
        const {status, data} = await createShortcutToken(id, l.label);
        setCreating(false);
        const made = status === 201 || status === 200 ? readCreatedToken(data) : null;
        if (!made) {
            setPayload({type: "error", message: tokenErrorText(status, data)});
            return;
        }
        setName("");
        setSecret({value: made.secret, label: l.label});
        refresh();
    };

    const doRevoke = async () => {
        if (!revoke || revoking) return;
        setRevoking(true);
        const {status, data} = await revokeShortcutToken(revoke.id);
        setRevoking(false);
        setRevoke(null);
        if (status === 200 || status === 404) {
            setPayload({type: "success", message: status === 200 ? "Shortcut revoked. It stops working right away." : tokenErrorText(status, data)});
        } else {
            setPayload({type: "error", message: tokenErrorText(status, data)});
        }
        refresh();
    };

    const deviceName = (t: ShortcutToken) => t.deviceLabel ?? devices.find((d) => d.id === t.deviceId)?.label ?? "iPhone";
    const now = Date.now();

    return (
        <section className={style.section} aria-labelledby="bk-shortcuts">
            <h3 id="bk-shortcuts" className={style.sectionTitle}>Shortcuts</h3>
            <p className={style.sectionHint}>
                A Shortcut on an iPhone starts that iPhone's backup with one tap, so you can be holding it when it asks
                for the passcode. Each Shortcut works for one iPhone only and can be revoked here.
            </p>

            {load === "failed" && (
                <div className={style.inlineError} role="status">
                    Couldn't load your Shortcuts.
                    <button type="button" className="btn btn-secondary" onClick={refresh}>Retry</button>
                </div>
            )}
            {load === "loading" && <p className={style.muted}>Loading…</p>}
            {load === "ready" && tokens.length === 0 && <p className={style.muted}>No Shortcuts yet.</p>}
            {load === "ready" && tokens.length > 0 && (
                <ul className={style.tokenList}>
                    {tokens.map((t) => (
                        <li key={t.id} className={`${style.tokenRow} ${t.revokedAt ? style.tokenRevoked : ""}`}>
                            <div className={style.tokenMain}>
                                <span className={style.tokenName}>{t.label}</span>
                                <span className={style.muted}>
                                    {deviceName(t)}
                                    {" · "}
                                    {t.revokedAt
                                        ? `Revoked ${istText(t.revokedAt)}`
                                        : t.lastUsedAt ? `Last used ${agoText(t.lastUsedAt, now)}` : "Never used"}
                                </span>
                            </div>
                            {!t.revokedAt && (
                                <button type="button" className="btn btn-secondary" onClick={() => setRevoke(t)}
                                        aria-label={`Revoke ${t.label}`}>
                                    Revoke
                                </button>
                            )}
                        </li>
                    ))}
                </ul>
            )}

            {paired.length > 0 ? (
                <form className={style.tokenForm} onSubmit={create} noValidate>
                    <label className={style.field}>
                        <span>iPhone</span>
                        <select className="input" value={deviceId} onChange={(e) => setDeviceId(e.target.value)}>
                            {paired.map((d) => <option key={d.id} value={d.id}>{d.label}</option>)}
                        </select>
                    </label>
                    <label className={style.field}>
                        <span>Name</span>
                        <input
                            className="input"
                            value={name}
                            maxLength={TOKEN_LABEL_MAX}
                            placeholder="e.g. Vidish's iPhone Shortcut"
                            onChange={(e) => { setName(e.target.value); setNameError(null); }}
                            aria-invalid={nameError !== null}
                            aria-describedby={nameError ? "bk-token-err" : undefined}
                        />
                    </label>
                    <button type="submit" className="btn btn-primary" disabled={creating} aria-busy={creating}>
                        {creating ? "Creating…" : "New Shortcut"}
                    </button>
                    {nameError && <p id="bk-token-err" className={style.fieldError} role="alert">{nameError}</p>}
                </form>
            ) : (
                <p className={style.muted}>Pair an iPhone with the backup PC to make a Shortcut for it.</p>
            )}

            <TokenReveal secret={secret} onClose={() => setSecret(null)}/>
            <BackupConfirm
                copy={revoke ? {
                    heading: `Revoke "${revoke.label}"?`,
                    body: "The Shortcut stops working right away. You can make a new one at any time.",
                    confirm: "Revoke",
                    keep: "Keep",
                    danger: true,
                } : null}
                busy={revoking}
                onConfirm={doRevoke}
                onCancel={() => setRevoke(null)}
            />
        </section>
    );
};

/** The once-shown secret: Copy, then Done. Closing forgets it. */
const TokenReveal: React.FC<{secret: {value: string; label: string} | null; onClose: () => void}> = ({secret, onClose}) => {
    const open = secret !== null;
    const panelRef = useRef<HTMLDivElement | null>(null);
    const copyRef = useRef<HTMLButtonElement | null>(null);
    const titleId = useId();
    const [copied, setCopied] = useState<"idle" | "done" | "failed">("idle");
    useModalA11y({open, panelRef: panelRef as React.RefObject<HTMLElement>, firstFocusableRef: copyRef as React.RefObject<HTMLElement>, onBack: onClose});

    useEffect(() => {
        if (!open) setCopied("idle");
    }, [open]);

    if (!secret) return null;
    const copy = () => {
        if (!navigator.clipboard) {
            setCopied("failed");
            return;
        }
        navigator.clipboard.writeText(authHeaderValue(secret.value)).then(() => setCopied("done"), () => setCopied("failed"));
    };
    return createPortal(
        <div className={style.dialogBackdrop} role="presentation">
            <div ref={panelRef} className={style.confirmDialog} role="dialog" aria-modal="true" aria-labelledby={titleId}>
                <div id={titleId} className={style.confirmTitle}>Shortcut "{secret.label}" is ready</div>
                <div className={style.confirmBody}>
                    Paste the whole line below, "Bearer " included, as the Shortcut's "Authorization" header value.
                    The key is shown only once; if you lose it, revoke this Shortcut and make a new one.
                </div>
                <code className={style.secret} aria-label="Authorization header value">{authHeaderValue(secret.value)}</code>
                {copied === "failed" && <p className={style.fieldError} role="alert">Couldn't copy. Select the whole line above, starting with "Bearer ", and copy it by hand.</p>}
                <div className={style.confirmActions}>
                    <button ref={copyRef} type="button" className="btn btn-secondary" onClick={copy}>
                        {copied === "done" ? "Copied" : "Copy Bearer key"}
                    </button>
                    <button type="button" className="btn btn-primary" onClick={onClose}>Done</button>
                </div>
            </div>
        </div>,
        document.body,
    );
};

export default ShortcutTokens;
