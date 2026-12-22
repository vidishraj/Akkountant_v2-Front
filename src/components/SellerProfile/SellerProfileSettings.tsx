import React, {useCallback, useEffect, useMemo, useState} from "react";
import {fetchSellerProfile, saveSellerProfile} from "../../services/freelanceService";
import {useMessage} from "../../contexts/MessageContext";
import {
    PROFILE_FIELDS,
    draftFromProfile,
    profilePatch,
    validateDraft,
    type ProfileDraft,
    type ProfileKey,
    type SellerProfile,
} from "../../utils/sellerProfile";
import styles from "./SellerProfileSettings.module.scss";

/**
 * ak-mv9b: Freelance › Settings — the seller profile (BE ak-oeb5).
 *
 * Once saved, the server stamps it on every invoice it creates or updates:
 * the From block plus the GSTIN, PAN and bank custom fields (shown read-only
 * on the invoice form). Neither the invoice form nor the assistant can put
 * other values on an invoice; the assistant can update the profile itself,
 * but only behind a confirm card. Values are the user's own details: never
 * logged.
 */

type Load = {state: "loading"} | {state: "error"} | {state: "ready"; profile: SellerProfile | null};

const GROUPS: {key: "you" | "tax" | "bank"; title: string; hint: string}[] = [
    {key: "you", title: "You", hint: "Shown as the From block on every invoice."},
    {key: "tax", title: "Tax IDs", hint: "Stamped as the GSTIN and PAN fields. The GSTIN must contain the PAN."},
    {key: "bank", title: "Bank details", hint: "Stamped as the Bank, Account name, Account no, IFSC and SWIFT fields."},
];

const fmtSaved = (iso: string | null | undefined): string | null => {
    if (!iso) return null;
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return null;
    return new Intl.DateTimeFormat("en-IN", {
        timeZone: "Asia/Kolkata", day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit",
    }).format(d);
};

const SellerProfileSettings: React.FC = () => {
    const {setPayload} = useMessage();
    const [load, setLoad] = useState<Load>({state: "loading"});
    const [draft, setDraft] = useState<ProfileDraft>(draftFromProfile(null));
    const [touched, setTouched] = useState<Partial<Record<ProfileKey, boolean>>>({});
    const [submitted, setSubmitted] = useState(false);
    const [saving, setSaving] = useState(false);
    const [serverError, setServerError] = useState<string | null>(null);

    const reload = useCallback(async () => {
        setLoad({state: "loading"});
        try {
            const profile = await fetchSellerProfile();
            setLoad({state: "ready", profile});
            setDraft(draftFromProfile(profile));
            setTouched({});
            setSubmitted(false);
            setServerError(null);
        } catch {
            setLoad({state: "error"});
        }
    }, []);

    useEffect(() => {
        void reload();
    }, [reload]);

    const saved = load.state === "ready" ? load.profile : null;
    const errors = useMemo(() => validateDraft(draft), [draft]);
    const patch = useMemo(() => profilePatch(saved, draft), [saved, draft]);
    const dirty = Object.keys(patch).length > 0;
    const valid = Object.keys(errors).length === 0;

    const set = (key: ProfileKey, value: string) => {
        setDraft((d) => ({...d, [key]: value}));
        setServerError(null);
    };

    const save = async (e: React.FormEvent) => {
        e.preventDefault();
        setSubmitted(true);
        if (!dirty || !valid || saving) return;
        setSaving(true);
        setServerError(null);
        try {
            const profile = await saveSellerProfile(patch);
            setLoad({state: "ready", profile});
            setDraft(draftFromProfile(profile));
            setTouched({});
            setSubmitted(false);
            setPayload({type: "success", message: saved ? "Seller profile saved" : "Seller profile saved. New and edited invoices now use it."});
        } catch (err) {
            // 400 {error} is a client-safe sentence (the BE never echoes the value).
            const msg = (err as {response?: {status?: number; data?: {error?: unknown}}})?.response;
            setServerError(
                msg?.status === 400 && typeof msg.data?.error === "string"
                    ? msg.data.error
                    : "Couldn't save the seller profile. Nothing was changed. Try again.",
            );
        } finally {
            setSaving(false);
        }
    };

    if (load.state === "loading") {
        return <div className={styles.wrap}><p className={styles.muted} aria-busy="true">Loading seller profile…</p></div>;
    }
    if (load.state === "error") {
        return (
            <div className={styles.wrap}>
                <p className={styles.error} role="alert">
                    Couldn't load the seller profile.{" "}
                    <button type="button" className="btn btn-ghost" onClick={() => void reload()}>Retry</button>
                </p>
            </div>
        );
    }

    const savedAt = fmtSaved(saved?.updatedAt);
    const showErr = (k: ProfileKey) => (touched[k] || submitted) && errors[k];

    return (
        <div className={styles.wrap}>
            <header className={styles.head}>
                <span className={styles.kicker}>Settings</span>
                <h3 className={styles.title}>Seller profile</h3>
                <p className={styles.lede}>
                    Your details as they appear on every invoice. Once saved, the server stamps them on each invoice it
                    creates or updates. The invoice form shows them read-only. The assistant can update this profile
                    only after you confirm the change, and it can't put different details on an invoice.
                </p>
                {saved ? (
                    <p className={styles.status}>
                        <i className="ph ph-check-circle" aria-hidden/> Saved{savedAt ? ` · last updated ${savedAt}` : ""}
                    </p>
                ) : (
                    <p className={`${styles.status} ${styles.statusWarn}`}>
                        <i className="ph ph-info" aria-hidden/> Not set up yet. Until you save it, invoices keep the
                        sender and bank details typed on each one, and the assistant asks for your details (saving
                        them only after you confirm) before it creates an invoice.
                    </p>
                )}
            </header>

            <form className={styles.form} onSubmit={(e) => void save(e)} noValidate>
                {GROUPS.map((g) => (
                    <fieldset key={g.key} className={styles.group}>
                        <legend className={styles.groupTitle}>{g.title}</legend>
                        <p className={styles.groupHint}>{g.hint}</p>
                        <div className={styles.grid}>
                            {PROFILE_FIELDS.filter((f) => f.group === g.key).map((f) => {
                                const id = `sp-${f.key}`;
                                const err = showErr(f.key);
                                const common = {
                                    id,
                                    className: `input ${err ? styles.inputError : ""}`,
                                    value: draft[f.key],
                                    maxLength: f.max + 20, // the server is the length authority; room for spaces in ids
                                    placeholder: f.placeholder,
                                    "aria-invalid": err ? true : undefined,
                                    "aria-describedby": err ? `${id}-err` : undefined,
                                    onBlur: () => setTouched((t) => ({...t, [f.key]: true})),
                                };
                                return (
                                    <div key={f.key} className={`field ${f.multiline ? styles.wide : ""}`}>
                                        <label htmlFor={id}>{f.label}{f.key === "name" ? " *" : ""}</label>
                                        {f.multiline ? (
                                            <textarea {...common} rows={3} onChange={(e) => set(f.key, e.target.value)}/>
                                        ) : (
                                            <input
                                                {...common}
                                                type={f.key === "email" ? "email" : f.key === "phone" ? "tel" : "text"}
                                                autoComplete="off"
                                                spellCheck={false}
                                                onChange={(e) => set(f.key, e.target.value)}
                                            />
                                        )}
                                        {err && <span id={`${id}-err`} className={styles.fieldError}>{err}</span>}
                                    </div>
                                );
                            })}
                        </div>
                    </fieldset>
                ))}

                {serverError && <p className={styles.error} role="alert">{serverError}</p>}

                <div className={styles.actions}>
                    <button
                        type="button"
                        className="btn btn-secondary"
                        disabled={!dirty || saving}
                        onClick={() => {
                            setDraft(draftFromProfile(saved));
                            setTouched({});
                            setSubmitted(false);
                            setServerError(null);
                        }}
                    >
                        Discard changes
                    </button>
                    <button type="submit" className="btn btn-primary" disabled={!dirty || saving}>
                        {saving ? "Saving…" : saved ? "Save changes" : "Save seller profile"}
                    </button>
                </div>
            </form>
        </div>
    );
};

export default SellerProfileSettings;
