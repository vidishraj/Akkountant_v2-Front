import React, {useCallback, useEffect, useRef, useState} from "react";
import {useMessage} from "../../contexts/MessageContext.tsx";
import {useAppResume} from "../../hooks/useAppResume.ts";
import {
    cancelJob,
    fetchBackupOverview,
    rebaselineEvents,
    requestBackup,
    startJob,
    updateBackupDevice,
} from "../../services/backupService.ts";
import {
    agentLine,
    agoText,
    type BackupDevice,
    type BackupOverview,
    commandOutcome,
    deviceActions,
    deviceHeadline,
    DOW_LABEL,
    draftFor,
    errorText,
    historyOutcome,
    lastOutcome,
    istText,
    jobPhase,
    lastGoodText,
    OVERDUE_RANGE,
    pollMs,
    progressText,
    readBackupOverview,
    reasonText,
    scheduleText,
    settingsPatch,
    stateText,
    stepIndex,
    STEPS,
    type DeviceSettingsDraft,
    LABEL_MAX,
    needsRebaseline,
} from "../../utils/backups.ts";
import BackupConfirm, {type ConfirmCopy} from "./BackupConfirm.tsx";
import ShortcutTokens from "./ShortcutTokens.tsx";
import style from "./Backups.module.scss";

/**
 * ak-ey6z (ak-yxre slice C): iPhone backups. Reads the server's mirror of
 * the backup PC (GET /backups/overview), so it works while the PC is off and
 * says how old the picture is. Polls every 5 s while a backup is moving and
 * every 60 s otherwise, only while the tab is visible. Buttons: Back up now
 * (no job going), Start (job ready: the phone asks for its passcode ~10 s
 * later, so the user must be holding it), Cancel (any unfinished job; the
 * last good backup is never touched). No host, address or token is shown.
 */

type Load = "loading" | "ready" | "failed";
type Busy = {deviceId: string; kind: "backup" | "go" | "cancel"} | null;

const Backups: React.FC = () => {
    const {setPayload} = useMessage();
    const [overview, setOverview] = useState<BackupOverview | null>(null);
    const [load, setLoad] = useState<Load>("loading");
    const [now, setNow] = useState(() => Date.now());
    const [busy, setBusy] = useState<Busy>(null);
    const [confirm, setConfirm] = useState<{copy: ConfirmCopy; run: () => Promise<void>} | null>(null);
    const [confirmBusy, setConfirmBusy] = useState(false);
    const seq = useRef(0);
    const timer = useRef<number | null>(null);
    const overviewRef = useRef<BackupOverview | null>(null);
    // One "couldn't refresh" toast per run of failures, not one per poll.
    const failing = useRef(false);

    const refresh = useCallback(async () => {
        const s = ++seq.current;
        const {status, data} = await fetchBackupOverview();
        if (s !== seq.current) return;
        const o = status === 200 ? readBackupOverview(data) : null;
        setNow(Date.now());
        if (!o) {
            // Keep the last good picture on screen; only a first load fails the page.
            setLoad((prev) => (prev === "ready" ? prev : "failed"));
            if (overviewRef.current && !failing.current) setPayload({type: "error", message: "Couldn't refresh backups. Showing the last update."});
            failing.current = true;
            return;
        }
        failing.current = false;
        overviewRef.current = o;
        setOverview(o);
        setLoad("ready");
    }, [setPayload]);

    // Poll: 5 s while busy, 60 s idle; paused while the tab is hidden.
    useEffect(() => {
        let stopped = false;
        const schedule = () => {
            if (timer.current !== null) window.clearTimeout(timer.current);
            if (stopped || document.hidden) return;
            timer.current = window.setTimeout(async () => {
                await refresh();
                schedule();
            }, pollMs(overviewRef.current));
        };
        void refresh().then(schedule);
        const onVisible = () => {
            if (document.hidden) {
                if (timer.current !== null) window.clearTimeout(timer.current);
                return;
            }
            void refresh().then(schedule);
        };
        document.addEventListener("visibilitychange", onVisible);
        return () => {
            stopped = true;
            document.removeEventListener("visibilitychange", onVisible);
            if (timer.current !== null) window.clearTimeout(timer.current);
        };
    }, [refresh]);
    useAppResume(() => { void refresh(); });

    const act = async (d: BackupDevice, kind: "backup" | "go" | "cancel") => {
        if (busy) return;
        if (kind !== "backup" && !d.job) return;
        setBusy({deviceId: d.id, kind});
        const res = kind === "backup" ? await requestBackup(d.id)
            : kind === "go" ? await startJob(d.job!.id)
                : await cancelJob(d.job!.id);
        setBusy(null);
        const out = commandOutcome(kind, res.status, res.data);
        setPayload({type: out.tone, message: out.message});
        await refresh();
    };

    const askCancel = (d: BackupDevice) => setConfirm({
        copy: {
            heading: `Cancel ${d.label}'s backup?`,
            body: "The backup in progress is discarded. The last good backup is kept as it is.",
            confirm: "Cancel backup",
            keep: "Keep going",
            danger: true,
        },
        run: () => act(d, "cancel"),
    });

    const askRebaseline = () => setConfirm({
        copy: {
            heading: "Re-read the backup PC's events?",
            body: "Use this only after the backup PC's data was restored or replaced. Akkountant starts counting its events again from the beginning; nothing on the PC or the phone is changed.",
            confirm: "Re-read events",
            keep: "Not now",
        },
        run: async () => {
            const {status} = await rebaselineEvents();
            setPayload(status !== null && status >= 200 && status < 300
                ? {type: "success", message: "Events will be re-read on the next check."}
                : {type: "error", message: "Couldn't re-read events. Try again."});
            await refresh();
        },
    });

    const runConfirm = async () => {
        if (!confirm || confirmBusy) return;
        setConfirmBusy(true);
        try {
            await confirm.run();
        } finally {
            setConfirmBusy(false);
            setConfirm(null);
        }
    };

    return (
        <div className={style.page}>
            <header className={style.header}>
                <div>
                    <h2 className={style.title}>iPhone backups</h2>
                    {overview && <p className={style.subtitle} role="status">{agentLine(overview, now)}</p>}
                </div>
                <button type="button" className="btn btn-secondary" onClick={() => void refresh()} aria-label="Refresh backups">
                    <i className="ph ph-arrow-clockwise" aria-hidden/> Refresh
                </button>
            </header>

            {load === "loading" && <p className={style.muted}>Loading…</p>}
            {load === "failed" && (
                <div className={style.inlineError} role="alert">
                    Couldn't load your backups.
                    <button type="button" className="btn btn-secondary" onClick={() => void refresh()}>Retry</button>
                </div>
            )}

            {overview && (
                <>
                    <Banners overview={overview} now={now} onRebaseline={askRebaseline}/>

                    <section className={style.section} aria-labelledby="bk-devices">
                        <h3 id="bk-devices" className={style.sectionTitle}>iPhones</h3>
                        {overview.devices.length === 0 && (
                            <p className={style.muted}>
                                {overview.configured ? "No iPhone is paired with the backup PC yet." : "Backups aren't set up yet."}
                            </p>
                        )}
                        <div className={style.deviceGrid}>
                            {overview.devices.map((d) => (
                                <DeviceCard
                                    key={d.id}
                                    device={d}
                                    overview={overview}
                                    now={now}
                                    busy={busy}
                                    onBackup={() => act(d, "backup")}
                                    onStart={() => act(d, "go")}
                                    onCancel={() => askCancel(d)}
                                />
                            ))}
                        </div>
                    </section>

                    <History overview={overview}/>

                    <section className={style.section} aria-labelledby="bk-settings">
                        <h3 id="bk-settings" className={style.sectionTitle}>Schedule</h3>
                        {overview.devices.length === 0
                            ? <p className={style.muted}>Nothing to schedule yet.</p>
                            : overview.devices.map((d) => <DeviceSettings key={d.id} device={d} onSaved={refresh}/>)}
                    </section>

                    {overview.configured && <ShortcutTokens devices={overview.devices}/>}
                </>
            )}

            <BackupConfirm
                copy={confirm?.copy ?? null}
                busy={confirmBusy}
                onConfirm={() => void runConfirm()}
                onCancel={() => setConfirm(null)}
            />
        </div>
    );
};

const Banners: React.FC<{overview: BackupOverview; now: number; onRebaseline: () => void}> = ({overview, now, onRebaseline}) => {
    const a = overview.agent;
    if (!overview.configured) {
        return (
            <div className={`${style.banner} ${style.bannerMuted}`} role="status">
                The backup PC isn't connected to Akkountant yet. Once it is, your iPhones and their backups appear here.
            </div>
        );
    }
    return (
        <>
            {!a.online && (
                <div className={`${style.banner} ${style.bannerWarn}`} role="status">
                    <i className="ph ph-plugs" aria-hidden/>
                    <span>
                        The backup PC is offline{a.offlineSince ? ` since ${istText(a.offlineSince)}` : ""}. What you see is
                        its last report{overview.asOf ? ` (${agoText(overview.asOf, now)})` : ""}. Backups resume when it's back on.
                    </span>
                </div>
            )}
            {a.seqResetAt && (
                <div className={`${style.banner} ${style.bannerMuted}`} role="status">
                    <i className="ph ph-info" aria-hidden/>
                    <span>The backup PC started fresh ({istText(a.seqResetAt)}). Akkountant picked up from there.</span>
                </div>
            )}
            {needsRebaseline(a) && (
                <div className={`${style.banner} ${style.bannerBad}`} role="alert">
                    <i className="ph ph-warning" aria-hidden/>
                    <span>
                        The backup PC needs attention: its event history went backwards ({istText(a.cursorAheadAt ?? "")}), so
                        passcode reminders are paused. Status still updates.
                    </span>
                    <button type="button" className="btn btn-secondary" onClick={onRebaseline}>Re-read events…</button>
                </div>
            )}
        </>
    );
};

interface CardProps {
    device: BackupDevice;
    overview: BackupOverview;
    now: number;
    busy: Busy;
    onBackup: () => void;
    onStart: () => void;
    onCancel: () => void;
}

const DeviceCard: React.FC<CardProps> = ({device: d, overview, now, busy, onBackup, onStart, onCancel}) => {
    const actions = deviceActions(d, overview.configured, overview.devices);
    const head = deviceHeadline(d, now);
    const j = d.job;
    const phase = j ? jobPhase(j.state) : null;
    const going = phase === "active" || phase === "ready";
    const mine = busy?.deviceId === d.id;
    const step = j && going ? stepIndex(j.state) : -1;
    const detail = j && going ? progressText(j) : "";
    const retryNote = j && j.state === "retry_wait" && j.errorCode ? errorText(j.errorCode, j.deviceErrorCode) : "";
    // ak-k5la: job = the ACTIVE job only; the last finished one is in history.
    const last = lastOutcome(d.id, overview.history);
    const lastFailed = last && jobPhase(last.state) === "failed" && (!d.lastGood || Date.parse(last.finishedAt ?? last.startedAt ?? "") > Date.parse(d.lastGood.at))
        ? historyOutcome(last) : "";

    return (
        <article className={`${style.card} ${d.staleSince ? style.cardStale : ""}`} aria-labelledby={`bk-dev-${d.id}`}>
            <div className={style.cardHead}>
                <i className="ph ph-device-mobile" aria-hidden/>
                <div className={style.cardName}>
                    <h4 id={`bk-dev-${d.id}`}>{d.label}</h4>
                    <span className={style.muted}>{[d.model, d.iosVersion ? `iOS ${d.iosVersion}` : null].filter(Boolean).join(" · ")}</span>
                </div>
            </div>

            <p className={`${style.headline} ${style[`tone_${head.tone}`]}`}>{head.text}</p>

            {going && j && (
                <div className={style.progress}>
                    <ol className={style.steps} aria-label="Backup progress">
                        {STEPS.map((s, i) => (
                            <li key={s.key}
                                className={i < step ? style.stepDone : i === step ? style.stepNow : undefined}
                                aria-current={i === step ? "step" : undefined}>
                                {s.label}
                            </li>
                        ))}
                    </ol>
                    <div className={style.bar} role="progressbar" aria-label={stateText(j.state)} aria-valuetext={stateText(j.state)}>
                        <span className={phase === "ready" ? style.barPaused : style.barMoving}/>
                    </div>
                    {detail && <p className={style.muted}>{detail}</p>}
                    {retryNote && <p className={style.muted}>Last try: {retryNote}</p>}
                    {phase === "ready" && j.expiresAt && (
                        <p className={style.muted}>Waiting for Start until {istText(j.expiresAt)}. The iPhone asks for its passcode about 10 seconds after you press Start.</p>
                    )}
                </div>
            )}

            {!going && lastFailed && <p className={style.lastFailed}>Last backup: {lastFailed}</p>}
            {!going && d.lastGood && head.tone !== "ok" && <p className={style.muted}>{lastGoodText(d.lastGood, now)}</p>}
            <p className={style.muted}>{d.staleSince ? `Not seen since ${istText(d.staleSince)}` : scheduleText(d)}</p>

            <div className={style.cardActions}>
                {actions.start && (
                    <button type="button" className="btn btn-primary" onClick={onStart} disabled={mine} aria-busy={mine && busy?.kind === "go"}>
                        {mine && busy?.kind === "go" ? "Starting…" : "Start"}
                    </button>
                )}
                {!going && (
                    <button type="button" className="btn btn-primary" onClick={onBackup}
                            disabled={!actions.backUpNow || mine}
                            aria-busy={mine && busy?.kind === "backup"}
                            title={actions.blockedReason ?? undefined}>
                        {mine && busy?.kind === "backup" ? "Requesting…" : "Back up now"}
                    </button>
                )}
                {actions.cancel && (
                    <button type="button" className="btn btn-secondary" onClick={onCancel} disabled={mine}>
                        Cancel
                    </button>
                )}
            </div>
            {!going && actions.blockedReason && !d.staleSince && <p className={style.muted}>{actions.blockedReason}</p>}
        </article>
    );
};

const History: React.FC<{overview: BackupOverview}> = ({overview}) => {
    const name = (id: string) => overview.devices.find((d) => d.id === id)?.label ?? "iPhone";
    return (
        <section className={style.section} aria-labelledby="bk-history">
            <h3 id="bk-history" className={style.sectionTitle}>History</h3>
            {overview.history.length === 0 ? (
                <p className={style.muted}>No backups yet.</p>
            ) : (
                <ul className={style.history}>
                    {overview.history.map((h) => {
                        const ok = h.state === "succeeded";
                        const failed = jobPhase(h.state) === "failed";
                        return (
                            <li key={h.id} className={style.historyRow}>
                                <i className={`ph ${ok ? "ph-check-circle" : failed ? "ph-x-circle" : "ph-clock"} ${ok ? style.tone_ok : failed ? style.tone_bad : style.tone_busy}`} aria-hidden/>
                                <div className={style.historyMain}>
                                    <span>{name(h.deviceId)}{reasonText(h.reason) ? ` · ${reasonText(h.reason)}` : ""}</span>
                                    <span className={style.muted}>{historyOutcome(h)}</span>
                                </div>
                                <time className={style.muted} dateTime={h.finishedAt ?? h.startedAt ?? undefined}>
                                    {istText(h.finishedAt ?? h.startedAt)}
                                </time>
                            </li>
                        );
                    })}
                </ul>
            )}
        </section>
    );
};

const DeviceSettings: React.FC<{device: BackupDevice; onSaved: () => Promise<void>}> = ({device: d, onSaved}) => {
    const {setPayload} = useMessage();
    const [draft, setDraft] = useState<DeviceSettingsDraft>(() => draftFor(d));
    const [error, setError] = useState<string | null>(null);
    const [saving, setSaving] = useState(false);
    const [dirty, setDirty] = useState(false);
    // Follow the server while the user hasn't edited.
    useEffect(() => {
        if (!dirty) setDraft(draftFor(d));
    }, [d, dirty]);

    const set = (p: Partial<DeviceSettingsDraft>) => {
        setDraft((x) => ({...x, ...p}));
        setDirty(true);
        setError(null);
    };

    const save = async (e: React.FormEvent) => {
        e.preventDefault();
        if (saving) return;
        const r = settingsPatch(d, draft);
        if (!r.ok) {
            setError(r.message);
            return;
        }
        if (Object.keys(r.patch).length === 0) {
            setDirty(false);
            return;
        }
        setSaving(true);
        const {status} = await updateBackupDevice(d.id, r.patch);
        setSaving(false);
        if (status !== null && status >= 200 && status < 300) {
            setPayload({type: "success", message: `Saved ${draft.label.trim()}.`});
            setDirty(false);
            await onSaved();
        } else {
            setError(status === 404 ? "That iPhone is no longer paired."
                : status === 400 ? "One of these values isn't allowed. Check them and save again."
                    : "Couldn't save. Try again.");
        }
    };

    const base = `bk-set-${d.id}`;
    return (
        <form className={style.settings} onSubmit={save} noValidate aria-labelledby={`${base}-t`}>
            <h4 id={`${base}-t`} className={style.settingsTitle}>{d.label}</h4>
            <div className={style.settingsGrid}>
                <label className={style.field}>
                    <span>Name</span>
                    <input className="input" value={draft.label} maxLength={LABEL_MAX} onChange={(e) => set({label: e.target.value})}/>
                </label>
                <label className={`${style.field} ${style.switchField}`}>
                    <input type="checkbox" checked={draft.enabled} onChange={(e) => set({enabled: e.target.checked})}/>
                    <span>Weekly backup</span>
                </label>
                <label className={style.field}>
                    <span>Day</span>
                    <select className="input" value={draft.scheduleDow} disabled={!draft.enabled}
                            onChange={(e) => set({scheduleDow: Number(e.target.value)})}>
                        {DOW_LABEL.map((l, i) => <option key={l} value={i}>{l}</option>)}
                    </select>
                </label>
                <label className={style.field}>
                    <span>Time (IST)</span>
                    <input className="input" type="time" step={60} value={draft.scheduleTimeIst} disabled={!draft.enabled}
                           onChange={(e) => set({scheduleTimeIst: e.target.value.slice(0, 5)})}/>
                </label>
                <label className={style.field}>
                    <span>Overdue after (days)</span>
                    <input className="input" inputMode="numeric" value={draft.overdueDays}
                           onChange={(e) => set({overdueDays: e.target.value})}
                           aria-describedby={`${base}-od`}/>
                    <small id={`${base}-od`} className={style.muted}>{OVERDUE_RANGE.min} to {OVERDUE_RANGE.max}. You get a reminder once a day after this.</small>
                </label>
            </div>
            {error && <p className={style.fieldError} role="alert">{error}</p>}
            <div className={style.settingsActions}>
                <button type="submit" className="btn btn-primary" disabled={!dirty || saving} aria-busy={saving}>
                    {saving ? "Saving…" : "Save"}
                </button>
                {dirty && !saving && (
                    <button type="button" className="btn btn-ghost" onClick={() => { setDirty(false); setError(null); setDraft(draftFor(d)); }}>
                        Discard
                    </button>
                )}
            </div>
        </form>
    );
};

export default Backups;
