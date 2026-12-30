import {useCallback, useEffect, useRef, useState} from "react";
import useModalA11y from "../../hooks/useModalA11y";
import {useMessage} from "../../contexts/MessageContext";
import {useAmountsHidden} from "../../contexts/PrivacyContext";
import {fetchUserSettings, notifyUserSettingsChanged, saveUserSettings} from "../../services/userSettingsService";
import {
    disablePushHere,
    enablePushHere,
    fetchPushConfig,
    fetchPushDevices,
    isStandaloneDisplay,
    isSubscribedHere,
    pushApisAvailable,
    removePushDevice,
    sendTestPush,
    storedDeviceId,
    type PushConfig,
} from "../../services/pushService";
import {
    CAP_RANGE,
    isIOS,
    parseWholeNumber,
    pushState,
    readPushPrefs,
    THRESHOLD_RANGE,
    type PushDevice,
    type PushPrefs,
} from "../../utils/push";
import styles from "./NotificationsDialog.module.scss";

/**
 * ak-w1o4 (push S-E): Settings › Notifications, opened from the avatar menu
 * (the app's settings live there; there is no Settings page).
 * - This device: turn on / off, send a test; iOS "add to Home Screen first";
 * - What to notify: the four groups (all on by default, Overseer 12-23),
 *   the large-debit threshold, weekly overdue reminders, the daily cap —
 *   ordinary /userSettings keys (ak-nzm7);
 * - Devices: every registered device, removable.
 * Lock-screen text comes from the server (names, never amounts).
 */

interface Props {
    open: boolean;
    onClose: () => void;
}

type BoolKey = "push_digest" | "push_needs_you" | "push_invoices" | "push_large_debit" | "push_overdue_weekly" | "push_backups" | "push_backup_success";

const GROUPS: {key: BoolKey; label: string; sub: string}[] = [
    {key: "push_digest", label: "Wealth Digest is ready", sub: "Each morning when the digest is written."},
    {key: "push_needs_you", label: "Something needs you", sub: "AI sign-in, a stopped job, a statement that needs attention, Kite login."},
    {key: "push_invoices", label: "Invoices", sub: "A payment arrived, or an invoice is overdue."},
    {key: "push_large_debit", label: "Large debits", sub: "A debit at or above your threshold, on any account."},
    // ak-ey6z: shown only when the server has the backups slice (the key is present).
    {key: "push_backups", label: "iPhone backups", sub: "Ready to start, unlock your iPhone, a failed or overdue backup, the backup PC offline."},
];

const formatDay = (iso: string | null): string => {
    if (!iso) return "never";
    const d = new Date(iso);
    return Number.isFinite(d.getTime())
        ? d.toLocaleString("en-IN", {timeZone: "Asia/Kolkata", day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit"})
        : "never";
};

const NotificationsDialog = ({open, onClose}: Props) => {
    const {setPayload} = useMessage();
    const {amountsHidden} = useAmountsHidden();
    const panelRef = useRef<HTMLDivElement>(null);
    useModalA11y({open, panelRef: panelRef as React.RefObject<HTMLElement>});

    const [config, setConfig] = useState<PushConfig | null>(null);
    const [configError, setConfigError] = useState(false);
    const [subscribed, setSubscribed] = useState(false);
    const [permission, setPermission] = useState<NotificationPermission | null>(null);
    const [busy, setBusy] = useState<null | "enable" | "disable" | "test">(null);
    const [prefs, setPrefs] = useState<PushPrefs | null>(null);
    const [prefsStatus, setPrefsStatus] = useState<"loading" | "ready" | "missing" | "error">("loading");
    const [savingKey, setSavingKey] = useState<string | null>(null);
    const [devices, setDevices] = useState<PushDevice[] | null>(null);
    const [thresholdText, setThresholdText] = useState("");
    const [capText, setCapText] = useState("");
    const [fieldError, setFieldError] = useState<{threshold?: string; cap?: string}>({});

    const client = {userAgent: navigator.userAgent, maxTouchPoints: navigator.maxTouchPoints || 0};
    const state = pushState({
        hasApis: pushApisAvailable(),
        ios: isIOS(client),
        standalone: isStandaloneDisplay(),
        permission,
        serverSupported: configError ? false : config ? config.supported : null,
        subscribed,
    });

    const refreshDevice = useCallback(async () => {
        setPermission(pushApisAvailable() ? Notification.permission : null);
        setSubscribed(await isSubscribedHere().catch(() => false));
    }, []);
    const loadDevices = useCallback(() => {
        fetchPushDevices().then(setDevices).catch(() => setDevices(null));
    }, []);

    useEffect(() => {
        if (!open) return;
        setConfigError(false);
        fetchPushConfig().then(setConfig).catch(() => setConfigError(true));
        void refreshDevice();
        loadDevices();
        setPrefsStatus("loading");
        fetchUserSettings()
            .then((s) => {
                const p = readPushPrefs(s);
                setPrefs(p);
                setPrefsStatus(p ? "ready" : "missing");
                if (p) {
                    setThresholdText(p.push_large_debit_threshold.toLocaleString("en-IN"));
                    setCapText(String(p.push_daily_cap));
                }
            })
            .catch(() => setPrefsStatus("error"));
        setFieldError({});
    }, [open, refreshDevice, loadDevices]);

    useEffect(() => {
        if (!open) return;
        const onKey = (e: KeyboardEvent) => {
            if (e.key === "Escape") onClose();
        };
        document.addEventListener("keydown", onKey);
        return () => document.removeEventListener("keydown", onKey);
    }, [open, onClose]);

    const save = async (patch: Partial<PushPrefs>, key: string): Promise<boolean> => {
        if (!prefs) return false;
        const prev = prefs;
        setPrefs({...prefs, ...patch});
        setSavingKey(key);
        const res = await saveUserSettings(patch);
        setSavingKey(null);
        if (res.ok) {
            const p = readPushPrefs(res.settings);
            if (p) setPrefs(p);
            notifyUserSettingsChanged(res.settings);
            return true;
        }
        setPrefs(prev);
        setPayload({type: "error", message: res.message});
        return false;
    };

    const toggle = (key: BoolKey) => {
        if (!prefs || savingKey) return;
        void save({[key]: !prefs[key]}, key);
    };

    const commitNumber = async (which: "threshold" | "cap") => {
        if (!prefs) return;
        const text = which === "threshold" ? thresholdText : capText;
        const parsed = which === "threshold"
            ? parseWholeNumber(text, THRESHOLD_RANGE, "The threshold")
            : parseWholeNumber(text, CAP_RANGE, "The daily limit");
        if (!parsed.ok) {
            setFieldError((f) => ({...f, [which]: parsed.message}));
            return;
        }
        setFieldError((f) => ({...f, [which]: undefined}));
        const key = which === "threshold" ? "push_large_debit_threshold" : "push_daily_cap";
        // The threshold reads grouped ("25,000"); parseWholeNumber strips the commas.
        const shown = (n: number) => (which === "threshold" ? n.toLocaleString("en-IN") : String(n));
        if (prefs[key] === parsed.value) {
            (which === "threshold" ? setThresholdText : setCapText)(shown(parsed.value));
            return;
        }
        const ok = await save({[key]: parsed.value}, key);
        (which === "threshold" ? setThresholdText : setCapText)(shown(ok ? parsed.value : prefs[key]));
    };

    // Called straight from the tap: the permission prompt needs the gesture.
    const enable = () => {
        setBusy("enable");
        void enablePushHere(config?.vapidPublicKey ?? null).then(async (r) => {
            setBusy(null);
            if (!r.ok) setPayload({type: "error", message: r.message});
            else setPayload({type: "success", message: "Notifications are on for this device."});
            await refreshDevice();
            loadDevices();
        });
    };
    const disable = () => {
        setBusy("disable");
        void disablePushHere().then(async (r) => {
            setBusy(null);
            if (!r.ok) setPayload({type: "error", message: r.message});
            await refreshDevice();
            loadDevices();
        });
    };
    const test = () => {
        setBusy("test");
        void sendTestPush().then((r) => {
            setBusy(null);
            setPayload(r.ok
                ? {type: "success", message: "Test sent. It should arrive within a minute."}
                : {type: "error", message: r.message});
        });
    };
    const remove = (id: number) => {
        void removePushDevice(id).then(async (r) => {
            if (!r.ok) setPayload({type: "error", message: r.message});
            await refreshDevice();
            loadDevices();
        });
    };

    if (!open) return null;
    const hereId = storedDeviceId();

    const deviceStatus: Record<typeof state, string> = {
        loading: "Checking…",
        unsupported: "This browser can't receive notifications.",
        "ios-install": "On iPhone and iPad, notifications only work in the Home Screen app.",
        "server-off": "Notifications aren't set up on the server yet.",
        blocked: "Notifications are blocked for this site. Allow them in the browser or phone settings.",
        off: "Off on this device.",
        on: "On for this device.",
    };

    const switchRow = (key: BoolKey, label: string, sub: string, nested = false) => (
        <button
            key={key}
            type="button"
            role="switch"
            aria-checked={!!prefs?.[key]}
            className={`${styles.switchRow} ${nested ? styles.nested : ""}`}
            onClick={() => toggle(key)}
            disabled={!prefs || savingKey !== null}
        >
            <span className={styles.switchText}>
                <span className={styles.switchLabel}>{label}</span>
                <span className={styles.switchSub}>{sub}</span>
            </span>
            <span className={styles.switchTrack} aria-hidden="true"><span className={styles.switchThumb}/></span>
        </button>
    );

    return (
        <div className={styles.backdrop} onMouseDown={onClose} role="presentation">
            <div
                ref={panelRef}
                className={styles.panel}
                role="dialog"
                aria-modal="true"
                aria-label="Notifications"
                tabIndex={-1}
                onMouseDown={(e) => e.stopPropagation()}
            >
                <div className={styles.header}>
                    <span className={styles.title}>
                        <i className="ph ph-bell-ringing" aria-hidden/>
                        <span>Notifications</span>
                    </span>
                    <button type="button" className={styles.closeBtn} onClick={onClose} aria-label="Close">
                        <i className="ph ph-x"/>
                    </button>
                </div>

                <div className={styles.body}>
                    <section className={styles.section} aria-labelledby="notif-device">
                        <h3 id="notif-device" className={styles.kicker}>This device</h3>
                        <p className={styles.status} role="status">{deviceStatus[state]}</p>
                        {state === "ios-install" && (
                            <ol className={styles.hint}>
                                <li>In Safari, tap <i className="ph ph-export" aria-label="Share"/> Share, then <b>Add to Home Screen</b>.</li>
                                <li>Open Akkountant from the Home Screen icon and sign in.</li>
                                <li>Come back here and turn notifications on.</li>
                            </ol>
                        )}
                        <div className={styles.actions}>
                            {state === "off" && (
                                <button type="button" className="btn btn-primary" onClick={enable} disabled={busy !== null}>
                                    {busy === "enable" ? "Turning on…" : "Turn on notifications"}
                                </button>
                            )}
                            {state === "on" && (
                                <>
                                    <button type="button" className="btn btn-secondary" onClick={test} disabled={busy !== null}>
                                        {busy === "test" ? "Sending…" : "Send a test"}
                                    </button>
                                    <button type="button" className="btn btn-secondary" onClick={disable} disabled={busy !== null}>
                                        {busy === "disable" ? "Turning off…" : "Turn off here"}
                                    </button>
                                </>
                            )}
                        </div>
                        <p className={styles.note}>
                            <i className="ph ph-lock-simple" aria-hidden/>
                            Lock-screen text can name a client, bank or job, but never shows amounts.
                        </p>
                    </section>

                    <section className={styles.section} aria-labelledby="notif-what">
                        <h3 id="notif-what" className={styles.kicker}>What to notify</h3>
                        {prefsStatus === "loading" && <p className={styles.status}>Loading…</p>}
                        {prefsStatus === "missing" && <p className={styles.status}>These settings aren't available on the server yet.</p>}
                        {prefsStatus === "error" && <p className={styles.status}>Couldn't load these settings. Close and reopen to retry.</p>}
                        {prefs && (
                            <div className={styles.switches}>
                                {GROUPS.filter((g) => typeof prefs[g.key] === "boolean").map((g) => (
                                    <div key={g.key}>
                                        {switchRow(g.key, g.label, g.sub)}
                                        {g.key === "push_backups" && prefs.push_backups && typeof prefs.push_backup_success === "boolean" &&
                                            switchRow("push_backup_success", "Also when a backup succeeds", "Off: only when something needs you.", true)}
                                        {g.key === "push_invoices" && prefs.push_invoices &&
                                            switchRow("push_overdue_weekly", "Remind weekly while overdue", "Off: one reminder per overdue invoice.", true)}
                                        {g.key === "push_large_debit" && prefs.push_large_debit && (
                                            <div className={`${styles.field} ${styles.nested}`}>
                                                <label htmlFor="notif-threshold" className={styles.fieldLabel}>Threshold (₹)</label>
                                                {amountsHidden ? (
                                                    <span className={styles.masked}>₹ •••• · show amounts to edit</span>
                                                ) : (
                                                    <input
                                                        id="notif-threshold"
                                                        className={styles.input}
                                                        inputMode="numeric"
                                                        autoComplete="off"
                                                        value={thresholdText}
                                                        onChange={(e) => setThresholdText(e.target.value)}
                                                        onBlur={() => void commitNumber("threshold")}
                                                        onKeyDown={(e) => {
                                                            if (e.key === "Enter") void commitNumber("threshold");
                                                        }}
                                                        aria-invalid={!!fieldError.threshold}
                                                        aria-describedby={fieldError.threshold ? "notif-threshold-err" : undefined}
                                                        disabled={savingKey !== null && savingKey !== "push_large_debit_threshold"}
                                                    />
                                                )}
                                                {fieldError.threshold && <span id="notif-threshold-err" className={styles.fieldError}>{fieldError.threshold}</span>}
                                            </div>
                                        )}
                                    </div>
                                ))}
                                <div className={styles.field}>
                                    <label htmlFor="notif-cap" className={styles.fieldLabel}>At most this many a day</label>
                                    <input
                                        id="notif-cap"
                                        className={`${styles.input} ${styles.inputShort}`}
                                        inputMode="numeric"
                                        autoComplete="off"
                                        value={capText}
                                        onChange={(e) => setCapText(e.target.value)}
                                        onBlur={() => void commitNumber("cap")}
                                        onKeyDown={(e) => {
                                            if (e.key === "Enter") void commitNumber("cap");
                                        }}
                                        aria-invalid={!!fieldError.cap}
                                        aria-describedby={fieldError.cap ? "notif-cap-err" : undefined}
                                        disabled={savingKey !== null && savingKey !== "push_daily_cap"}
                                    />
                                    {fieldError.cap && <span id="notif-cap-err" className={styles.fieldError}>{fieldError.cap}</span>}
                                </div>
                            </div>
                        )}
                    </section>

                    {devices && devices.length > 0 && (
                        <section className={styles.section} aria-labelledby="notif-devices">
                            <h3 id="notif-devices" className={styles.kicker}>Devices</h3>
                            <ul className={styles.devices}>
                                {devices.map((d) => (
                                    <li key={d.id} className={styles.device}>
                                        <span className={styles.deviceText}>
                                            <span>{d.label ?? "Device"}{d.id === hereId ? " · this device" : ""}</span>
                                            <span className={styles.switchSub}>
                                                {d.disabled ? "Stopped (the browser stopped accepting)" : `Last delivered ${formatDay(d.lastSuccessAt)}`}
                                            </span>
                                        </span>
                                        <button
                                            type="button"
                                            className={styles.removeBtn}
                                            onClick={() => remove(d.id)}
                                            aria-label={`Remove ${d.label ?? "device"}`}
                                        >
                                            <i className="ph ph-trash" aria-hidden/>
                                        </button>
                                    </li>
                                ))}
                            </ul>
                        </section>
                    )}
                </div>
            </div>
        </div>
    );
};

export default NotificationsDialog;
