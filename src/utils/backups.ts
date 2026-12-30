// ak-ey6z (ak-yxre slice C): iPhone backups. Pure helpers for the Backups
// page: the one adapter over GET /backups/overview (+ Shortcut tokens), the
// agent's job states and error codes as text, and which buttons a device
// shows. No fetching, no logging. The agent host, its address and every
// token stay server-side; nothing here reads or renders them. A Shortcut
// token is shown once (from the POST response) and never stored.
//
// Agent facts mirrored (agent API v1.0, design v4 s1-s6):
// - states: queued → waiting_for_phone → duplicating → ready →
//   waiting_passcode → running → verifying → promoting → succeeded; failure
//   paths retry_wait (between attempts, still active), ready_expired, failed,
//   cancelled.
// - error_code is a fixed enum and non-null does NOT mean failed: only the
//   terminal states are an outcome (a retry_wait carries the last attempt's
//   code while it will retry).
// - bytes_written is a progress signal, not the backup's size (no %).

export type JobState =
    | "queued" | "waiting_for_phone" | "duplicating" | "ready" | "waiting_passcode"
    | "running" | "verifying" | "promoting" | "succeeded"
    | "retry_wait" | "ready_expired" | "failed" | "cancelled";

export const JOB_STATES: readonly JobState[] = [
    "queued", "waiting_for_phone", "duplicating", "ready", "waiting_passcode",
    "running", "verifying", "promoting", "succeeded",
    "retry_wait", "ready_expired", "failed", "cancelled",
];

export type ErrorCode =
    | "PHONE_UNREACHABLE" | "PHONE_OFF_WIFI" | "PASSCODE_TIMEOUT" | "CONNECTION_DROPPED"
    | "STALLED_30MIN" | "VERIFY_FAILED" | "DUPLICATE_FAILED" | "PROMOTE_FAILED" | "DISK_LOW"
    | "DEVICE_ERROR" | "READY_EXPIRED" | "CANCELLED" | "AGENT_ERROR" | "UNKNOWN";

const ERROR_TEXT: Record<ErrorCode, string> = {
    PHONE_UNREACHABLE: "The iPhone didn't answer. Check it's on the home Wi-Fi and unlocked.",
    PHONE_OFF_WIFI: "The iPhone isn't on the home Wi-Fi.",
    PASSCODE_TIMEOUT: "The passcode prompt on the iPhone wasn't answered in time.",
    CONNECTION_DROPPED: "The connection to the iPhone dropped.",
    STALLED_30MIN: "The backup stopped making progress.",
    VERIFY_FAILED: "The backup finished but couldn't be verified.",
    DUPLICATE_FAILED: "Couldn't prepare a working copy of the last good backup.",
    PROMOTE_FAILED: "The backup finished but couldn't replace the last good one.",
    DISK_LOW: "Not enough free space for the backup.",
    DEVICE_ERROR: "The iPhone refused the backup.",
    READY_EXPIRED: "Nobody pressed Start in time, so this backup was skipped.",
    CANCELLED: "Cancelled. The last good backup is untouched.",
    AGENT_ERROR: "The backup PC hit an error.",
    UNKNOWN: "The backup failed for an unknown reason.",
};

const isErrorCode = (v: unknown): v is ErrorCode => typeof v === "string" && v in ERROR_TEXT;

/** Plain text for an agent error code ("" for none). Unknown codes read as UNKNOWN. */
export function errorText(code: string | null | undefined, deviceErrorCode?: number | null): string {
    if (!code) return "";
    const c: ErrorCode = isErrorCode(code) ? code : "UNKNOWN";
    const base = ERROR_TEXT[c];
    return c === "DEVICE_ERROR" && typeof deviceErrorCode === "number" ? `${base} (code ${deviceErrorCode})` : base;
}

const STATE_TEXT: Record<JobState, string> = {
    queued: "Queued",
    waiting_for_phone: "Waiting for the iPhone",
    duplicating: "Preparing",
    ready: "Ready to start",
    waiting_passcode: "Unlock your iPhone",
    running: "Backing up",
    verifying: "Verifying",
    promoting: "Saving",
    succeeded: "Backed up",
    retry_wait: "Retrying soon",
    ready_expired: "Skipped",
    failed: "Failed",
    cancelled: "Cancelled",
};

export const isJobState = (v: unknown): v is JobState =>
    typeof v === "string" && (JOB_STATES as readonly string[]).includes(v);

export function stateText(s: JobState): string {
    return STATE_TEXT[s];
}

export type JobPhase = "active" | "ready" | "succeeded" | "failed";

/** Where a job is: still going, paused for Start, or one of the two outcomes. */
export function jobPhase(s: JobState): JobPhase {
    if (s === "ready") return "ready";
    if (s === "succeeded") return "succeeded";
    if (s === "failed" || s === "ready_expired" || s === "cancelled") return "failed";
    return "active";
}

/** The progress steps shown while a job runs (retry_wait sits on its step). */
export const STEPS: {key: string; label: string; states: JobState[]}[] = [
    {key: "wait", label: "Find iPhone", states: ["queued", "waiting_for_phone"]},
    {key: "prep", label: "Prepare", states: ["duplicating"]},
    {key: "start", label: "Start", states: ["ready", "waiting_passcode"]},
    {key: "copy", label: "Back up", states: ["running", "retry_wait"]},
    {key: "check", label: "Verify", states: ["verifying", "promoting"]},
];

/** Index into STEPS for a job state; -1 for a finished job. */
export function stepIndex(s: JobState): number {
    return STEPS.findIndex((st) => st.states.includes(s));
}

// ── The overview (one adapter; the BE contract on ak-k5la) ─────────────────

export interface LastGood {
    at: string;
    bytes: number | null;
    files: number | null;
}

export interface BackupJob {
    id: string;
    state: JobState;
    attempt: number | null;
    maxAttempts: number | null;
    bytesWritten: number | null;
    files: number | null;
    errorCode: string | null;
    deviceErrorCode: number | null;
    reason: string | null;
    startedAt: string | null;
    updatedAt: string | null;
    /** The go-window deadline of a `ready` job (UTC ISO). */
    expiresAt: string | null;
}

export interface PendingCommand {
    id: string | null;
    action: "backup" | "go" | "cancel";
    /** The last delivery result (AGENT_OFFLINE = still queued), if any. */
    lastResultCode: string | null;
    createdAt: string | null;
    expiresAt: string | null;
}

export interface BackupDevice {
    id: string;
    label: string;
    model: string | null;
    iosVersion: string | null;
    enabled: boolean;
    staleSince: string | null;
    /** 0 = Monday … 6 = Sunday (design default 6). */
    scheduleDow: number;
    /** "HH:MM", IST. */
    scheduleTimeIst: string;
    overdueDays: number;
    overdue: boolean;
    lastGood: LastGood | null;
    job: BackupJob | null;
    pendingCommand: PendingCommand | null;
}

export interface HistoryEntry {
    id: string;
    deviceId: string;
    reason: string | null;
    state: JobState;
    startedAt: string | null;
    finishedAt: string | null;
    bytesWritten: number | null;
    files: number | null;
    errorCode: string | null;
    deviceErrorCode: number | null;
}

export interface AgentStatus {
    online: boolean;
    phoneReachable: boolean | null;
    diskFreePct: number | null;
    offlineSince: string | null;
    seqResetAt: string | null;
    cursorAheadAt: string | null;
}

export interface BackupOverview {
    configured: boolean;
    /** When the mirror was last refreshed from the agent (UTC ISO), if ever. */
    asOf: string | null;
    agent: AgentStatus;
    devices: BackupDevice[];
    history: HistoryEntry[];
}

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => !!v && typeof v === "object" && !Array.isArray(v);
const str = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v : null);
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const int = (v: unknown): number | null => (typeof v === "number" && Number.isInteger(v) ? v : null);
const pick = (o: Obj, ...keys: string[]): unknown => {
    for (const k of keys) if (k in o) return o[k];
    return undefined;
};
/** ak-k5la / ak-9te8 ids are ints; kept as strings in the page, else null. */
const intId = (v: unknown): string | null =>
    typeof v === "number" && Number.isSafeInteger(v) && v >= 0 ? String(v)
        : typeof v === "string" && /^\d+$/.test(v) ? v : null;
const isoTime = (v: unknown): string | null => {
    const s = str(v);
    return s && !Number.isNaN(Date.parse(s)) ? s : null;
};

function readLastGood(v: unknown): LastGood | null {
    if (!isObj(v)) return null;
    const at = isoTime(v.at);
    return at ? {at, bytes: num(v.bytes), files: int(v.files)} : null;
}

function readJob(v: unknown): BackupJob | null {
    if (!isObj(v)) return null;
    const id = intId(v.id);
    const state = v.state;
    if (!id || !isJobState(state)) return null;
    return {
        id,
        state,
        attempt: int(v.attempt),
        maxAttempts: int(pick(v, "maxAttempts", "max_attempts")),
        bytesWritten: num(pick(v, "bytesWritten", "bytes_written")),
        files: int(v.files),
        errorCode: str(pick(v, "errorCode", "error_code")),
        deviceErrorCode: int(pick(v, "deviceErrorCode", "device_error_code")),
        reason: str(v.reason),
        startedAt: isoTime(pick(v, "startedAt", "started_at")),
        updatedAt: isoTime(pick(v, "updatedAt", "updated_at")),
        expiresAt: isoTime(pick(v, "expiresAt", "expires_at")),
    };
}

function readPending(v: unknown): PendingCommand | null {
    if (!isObj(v)) return null;
    const a = v.action;
    if (a !== "backup" && a !== "go" && a !== "cancel") return null;
    return {id: str(v.id), action: a, lastResultCode: str(pick(v, "lastResultCode", "last_result_code")), createdAt: isoTime(pick(v, "createdAt", "created_at")), expiresAt: isoTime(pick(v, "expiresAt", "expires_at"))};
}

const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

function readDevice(v: unknown): BackupDevice | null {
    if (!isObj(v)) return null;
    const id = intId(v.id);
    if (!id) return null;
    const dow = int(pick(v, "scheduleDow", "schedule_dow"));
    const time = str(pick(v, "scheduleTimeIst", "schedule_time_ist"));
    const overdueDays = int(pick(v, "overdueDays", "overdue_days"));
    return {
        id,
        label: str(v.label) ?? str(v.name) ?? "iPhone",
        model: str(v.model),
        iosVersion: str(pick(v, "iosVersion", "ios_version")),
        enabled: v.enabled !== false,
        staleSince: isoTime(pick(v, "staleSince", "stale_since")),
        scheduleDow: dow !== null && dow >= 0 && dow <= 6 ? dow : 6,
        scheduleTimeIst: time && TIME_RE.test(time.slice(0, 5)) ? time.slice(0, 5) : "10:00",
        overdueDays: overdueDays !== null && overdueDays > 0 ? overdueDays : 8,
        overdue: v.overdue === true,
        lastGood: readLastGood(pick(v, "lastGood", "last_good")),
        job: readJob(v.job),
        pendingCommand: readPending(pick(v, "pendingCommand", "pending_command")),
    };
}

function readHistory(v: unknown): HistoryEntry | null {
    if (!isObj(v)) return null;
    const id = intId(v.id);
    const deviceId = intId(pick(v, "deviceId", "device_id"));
    if (!id || !deviceId || !isJobState(v.state)) return null;
    return {
        id,
        deviceId,
        reason: str(v.reason),
        state: v.state,
        startedAt: isoTime(pick(v, "startedAt", "started_at")),
        finishedAt: isoTime(pick(v, "finishedAt", "finished_at")),
        bytesWritten: num(pick(v, "bytesWritten", "bytes_written")),
        files: int(v.files),
        errorCode: str(pick(v, "errorCode", "error_code")),
        deviceErrorCode: int(pick(v, "deviceErrorCode", "device_error_code")),
    };
}

/**
 * GET /backups/overview → the page model, or null for a body that isn't the
 * contract shape (the page then shows "Couldn't load", never an empty list).
 * Entries that don't parse are dropped one by one, not the whole page.
 */
export function readBackupOverview(raw: unknown): BackupOverview | null {
    if (!isObj(raw)) return null;
    if (typeof raw.configured !== "boolean" || !Array.isArray(raw.devices)) return null;
    const agent = isObj(raw.agent) ? raw.agent : {};
    return {
        configured: raw.configured,
        asOf: isoTime(pick(raw, "asOf", "as_of")),
        agent: {
            online: agent.online === true,
            phoneReachable: typeof pick(agent, "phoneReachable", "phone_reachable") === "boolean" ? pick(agent, "phoneReachable", "phone_reachable") as boolean : null,
            diskFreePct: num(pick(agent, "diskFreePct", "disk_free_pct")),
            offlineSince: isoTime(pick(agent, "offlineSince", "offline_since")),
            seqResetAt: isoTime(pick(agent, "seqResetAt", "seq_reset_at")),
            cursorAheadAt: isoTime(pick(agent, "cursorAheadAt", "cursor_ahead_at")),
        },
        devices: raw.devices.map(readDevice).filter((d): d is BackupDevice => d !== null),
        history: (Array.isArray(raw.history) ? raw.history : []).map(readHistory).filter((h): h is HistoryEntry => h !== null),
    };
}

// ── What a device can do ───────────────────────────────────────────────────

export interface DeviceActions {
    backUpNow: boolean;
    start: boolean;
    cancel: boolean;
    /** Why "Back up now" is off, when it is. */
    blockedReason: string | null;
}

/**
 * "Back up now" while no job is going for the phone, no command is open and
 * no other iPhone's backup runs; "Start" only on a `ready` job; "Cancel" on
 * any unfinished job. An offline backup PC doesn't block: the request queues
 * (AGENT_OFFLINE) and is delivered when the PC is back (ak-k5la).
 */
export function deviceActions(d: BackupDevice, configured: boolean, all: BackupDevice[] = [d]): DeviceActions {
    const phase = d.job ? jobPhase(d.job.state) : null;
    const going = phase === "active" || phase === "ready";
    const open = d.pendingCommand !== null;
    // The agent backs up one iPhone at a time (409 BUSY otherwise).
    const otherBusy = all.some((o) => o.id !== d.id && o.job !== null && jobPhase(o.job.state) !== "succeeded" && jobPhase(o.job.state) !== "failed");
    let blockedReason: string | null = null;
    if (!configured) blockedReason = "Backups aren't set up on the server yet.";
    else if (d.staleSince) blockedReason = "This iPhone is no longer paired with the backup PC.";
    else if (going) blockedReason = "A backup is already in progress.";
    else if (open) blockedReason = "A request is already waiting for the backup PC.";
    else if (otherBusy) blockedReason = "Another iPhone's backup is running. Try again when it finishes.";
    return {
        backUpNow: blockedReason === null,
        start: !!d.job && d.job.state === "ready" && configured,
        cancel: !!d.job && going && configured,
        blockedReason,
    };
}

/** While anything is moving the page polls fast (design s2: 5 s active, 60 s idle). */
export function pollMs(o: BackupOverview | null): number {
    if (!o) return 60_000;
    const busy = o.devices.some((d) => d.pendingCommand !== null || (d.job !== null && (jobPhase(d.job.state) === "active" || jobPhase(d.job.state) === "ready")));
    return busy ? 5_000 : 60_000;
}

// ── Text ───────────────────────────────────────────────────────────────────

export const DOW_LABEL = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"] as const;

/** "Sundays at 10:00 IST" / "Off". */
export function scheduleText(d: Pick<BackupDevice, "enabled" | "scheduleDow" | "scheduleTimeIst">): string {
    if (!d.enabled) return "Scheduled backups off";
    return `${DOW_LABEL[d.scheduleDow]}s at ${d.scheduleTimeIst} IST`;
}

/** "1.2 GB" etc.; "" when unknown. Sizes are not money (Hide amounts doesn't apply). */
export function sizeText(n: number | null | undefined): string {
    if (typeof n !== "number" || !Number.isFinite(n) || n < 0) return "";
    const u = ["B", "KB", "MB", "GB", "TB"];
    let v = n;
    let i = 0;
    while (v >= 1024 && i < u.length - 1) {
        v /= 1024;
        i++;
    }
    return i === 0 ? `${v} B` : `${v.toFixed(v >= 100 ? 0 : 1)} ${u[i]}`;
}

/** "Attempt 2 of 10 · 70.0 MB · 1,841 files" (only the parts known). */
export function progressText(j: Pick<BackupJob, "attempt" | "maxAttempts" | "bytesWritten" | "files">): string {
    const parts: string[] = [];
    if (j.attempt !== null && j.maxAttempts !== null && j.maxAttempts > 1) parts.push(`Attempt ${j.attempt} of ${j.maxAttempts}`);
    const size = sizeText(j.bytesWritten);
    if (size && (j.bytesWritten ?? 0) > 0) parts.push(`${size} written`);
    if (j.files !== null && j.files > 0) parts.push(`${j.files.toLocaleString("en-IN")} ${j.files === 1 ? "file" : "files"}`);
    return parts.join(" · ");
}

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

/** "just now" / "12 min ago" / "3 h ago" / "4 days ago". */
export function agoText(iso: string | null, now: number): string {
    if (!iso) return "";
    const t = Date.parse(iso);
    if (Number.isNaN(t)) return "";
    const d = Math.max(0, now - t);
    if (d < MIN) return "just now";
    if (d < HOUR) return `${Math.floor(d / MIN)} min ago`;
    if (d < DAY) return `${Math.floor(d / HOUR)} h ago`;
    const days = Math.floor(d / DAY);
    return `${days} ${days === 1 ? "day" : "days"} ago`;
}

/** An instant in IST: "Sun 28 Dec, 10:04". */
export function istText(iso: string | null): string {
    if (!iso) return "";
    const t = Date.parse(iso);
    if (Number.isNaN(t)) return "";
    return new Intl.DateTimeFormat("en-IN", {
        timeZone: "Asia/Kolkata", weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hour12: false,
    }).format(t);
}

/** "Last good backup 3 days ago · 72.1 GB" / "No good backup yet". */
export function lastGoodText(g: LastGood | null, now: number): string {
    if (!g) return "No good backup yet";
    const size = sizeText(g.bytes);
    return `Last good backup ${agoText(g.at, now)}${size ? ` · ${size}` : ""}`;
}

/** The status line under the page title. */
export function agentLine(o: BackupOverview, now: number): string {
    if (!o.configured) return "Not set up yet";
    if (!o.agent.online && !o.agent.offlineSince && !o.asOf) return "Backup PC not reached yet";
    if (!o.agent.online) {
        const since = o.agent.offlineSince ? ` since ${istText(o.agent.offlineSince)}` : "";
        const asOf = o.asOf ? ` · showing what it last reported (${agoText(o.asOf, now)})` : "";
        return `Backup PC offline${since}${asOf}`;
    }
    const parts = ["Backup PC online"];
    if (o.agent.diskFreePct !== null) parts.push(`${Math.round(o.agent.diskFreePct)}% disk free`);
    if (o.agent.phoneReachable === false) parts.push("no iPhone in reach");
    if (o.asOf) parts.push(`updated ${agoText(o.asOf, now)}`);
    return parts.join(" · ");
}

const REASON_TEXT: Record<string, string> = {schedule: "Scheduled", shortcut: "Shortcut", manual: "Back up now"};
export function reasonText(r: string | null): string {
    return r ? REASON_TEXT[r] ?? "" : "";
}

/** The outcome line for a history row. */
export function historyOutcome(h: HistoryEntry): string {
    if (h.state === "succeeded") {
        const size = sizeText(h.bytesWritten);
        return size && (h.bytesWritten ?? 0) > 0 ? `Backed up · ${size}` : "Backed up";
    }
    if (jobPhase(h.state) === "failed") return errorText(h.errorCode ?? (h.state === "cancelled" ? "CANCELLED" : h.state === "ready_expired" ? "READY_EXPIRED" : "UNKNOWN"), h.deviceErrorCode);
    return stateText(h.state);
}

/** The headline for a device card: what's happening, or the last result. */
export function deviceHeadline(d: BackupDevice, now: number): {text: string; tone: "ok" | "warn" | "bad" | "busy" | "muted"} {
    if (d.staleSince) return {text: "No longer paired with the backup PC", tone: "muted"};
    const j = d.job;
    if (j) {
        const phase = jobPhase(j.state);
        if (phase === "ready") return {text: "Ready: press Start with the iPhone in your hand", tone: "busy"};
        if (j.state === "waiting_passcode") return {text: "Unlock your iPhone and enter the passcode", tone: "warn"};
        if (j.state === "retry_wait") return {text: "Retrying soon", tone: "busy"};
        if (phase === "active") return {text: `${stateText(j.state)}…`, tone: "busy"};
    }
    if (d.pendingCommand) return {text: pendingText(d.pendingCommand), tone: "busy"};
    if (d.overdue) return {text: `Overdue: no good backup in ${d.overdueDays} days`, tone: "bad"};
    if (!d.lastGood) return {text: "No good backup yet", tone: "warn"};
    return {text: lastGoodText(d.lastGood, now), tone: "ok"};
}

// ── Answers to the buttons ─────────────────────────────────────────────────

const CONFLICT_TEXT: Record<string, string> = {
    ALREADY_PENDING: "A request for this iPhone is already waiting for the backup PC.",
    BUSY: "Another iPhone's backup is running. Try again when it finishes.",
    DEVICE_STALE: "This iPhone is no longer paired with the backup PC.",
    NOT_READY: "This backup isn't waiting for Start any more.",
    NOT_ACTIVE: "That backup has already finished.",
    AGENT_REFUSED: "The backup PC refused. The page is refreshing.",
};

/**
 * POST /backups/devices/<id>/backup, /jobs/<id>/go, /jobs/<id>/cancel
 * (ak-k5la: 202 {commandId, resultCode}) → a toast. resultCode null =
 * accepted; AGENT_OFFLINE = queued until the PC is back; a job code = the
 * agent ended it at once.
 */
export function commandOutcome(kind: "backup" | "go" | "cancel", status: number | null, body: unknown): {tone: "success" | "info" | "error"; message: string} {
    const b = isObj(body) ? body : {};
    if (status !== null && status >= 200 && status < 300) {
        const rc = str(pick(b, "resultCode", "result_code"));
        if (rc === "AGENT_OFFLINE") {
            return {tone: "info", message: kind === "backup"
                ? "The backup PC is offline. The request waits and starts when it's back on."
                : kind === "go" ? "The backup PC is offline. Start goes through when it's back, if the window is still open."
                    : "The backup PC is offline. Cancel goes through when it's back."};
        }
        if (rc) return {tone: "error", message: errorText(rc)};
        if (kind === "go") return {tone: "success", message: "Started. Keep the iPhone unlocked and in your hand."};
        if (kind === "cancel") return {tone: "info", message: "Cancelling. The last good backup is untouched."};
        return {tone: "success", message: "Backup requested. You'll get a notification when it's ready to start."};
    }
    const code = str(pick(b, "error_code", "errorCode"));
    if (status === 409 && code && CONFLICT_TEXT[code]) return {tone: "info", message: CONFLICT_TEXT[code]};
    if (status === 409) return {tone: "info", message: "That backup has already moved on. The page is refreshing."};
    if (status === 503) return {tone: "error", message: "Backups aren't set up on the server yet."};
    if (status === 404) return {tone: "error", message: kind === "backup" ? "That iPhone is no longer listed." : "That backup is no longer listed."};
    return {tone: "error", message: kind === "cancel" ? "Couldn't cancel. Try again." : kind === "go" ? "Couldn't start. Try again." : "Couldn't request a backup. Try again."};
}

/** A device's newest finished backup (history is newest first), if any. */
export function lastOutcome(deviceId: string, history: HistoryEntry[]): HistoryEntry | null {
    return history.find((h) => h.deviceId === deviceId) ?? null;
}

/** The line for an undelivered command. */
export function pendingText(p: PendingCommand): string {
    const what = p.action === "backup" ? "Backup request" : p.action === "go" ? "Start" : "Cancel";
    return p.lastResultCode === "AGENT_OFFLINE"
        ? `${what} is waiting for the backup PC to come back on.`
        : `${what} is on its way to the backup PC.`;
}

// ── Settings ───────────────────────────────────────────────────────────────

export interface DeviceSettingsDraft {
    label: string;
    enabled: boolean;
    scheduleDow: number;
    scheduleTimeIst: string;
    overdueDays: string;
}

export const OVERDUE_RANGE = {min: 1, max: 60} as const;
export const LABEL_MAX = 40;

export type SettingsPatch = Partial<{label: string; enabled: boolean; scheduleDow: number; scheduleTimeIst: string; overdueDays: number}>;

/** The PATCH body for what changed, or the first problem. */
export function settingsPatch(d: BackupDevice, draft: DeviceSettingsDraft): {ok: true; patch: SettingsPatch} | {ok: false; message: string} {
    const label = draft.label.trim();
    if (!label) return {ok: false, message: "Give the iPhone a name."};
    if (label.length > LABEL_MAX) return {ok: false, message: `Keep the name under ${LABEL_MAX} characters.`};
    if (!TIME_RE.test(draft.scheduleTimeIst)) return {ok: false, message: "Pick a time like 10:00."};
    if (!Number.isInteger(draft.scheduleDow) || draft.scheduleDow < 0 || draft.scheduleDow > 6) return {ok: false, message: "Pick a day."};
    const od = draft.overdueDays.trim();
    const n = /^\d+$/.test(od) ? Number(od) : NaN;
    if (!(n >= OVERDUE_RANGE.min && n <= OVERDUE_RANGE.max)) return {ok: false, message: `Overdue after ${OVERDUE_RANGE.min} to ${OVERDUE_RANGE.max} days.`};
    const patch: SettingsPatch = {};
    if (label !== d.label) patch.label = label;
    if (draft.enabled !== d.enabled) patch.enabled = draft.enabled;
    if (draft.scheduleDow !== d.scheduleDow) patch.scheduleDow = draft.scheduleDow;
    if (draft.scheduleTimeIst !== d.scheduleTimeIst) patch.scheduleTimeIst = draft.scheduleTimeIst;
    if (n !== d.overdueDays) patch.overdueDays = n;
    return {ok: true, patch};
}

export function draftFor(d: BackupDevice): DeviceSettingsDraft {
    return {label: d.label, enabled: d.enabled, scheduleDow: d.scheduleDow, scheduleTimeIst: d.scheduleTimeIst, overdueDays: String(d.overdueDays)};
}

// ── Shortcut tokens ────────────────────────────────────────────────────────

export interface ShortcutToken {
    id: string;
    deviceId: string;
    /** The device's label at read time (ak-9te8), null when unknown. */
    deviceLabel: string | null;
    label: string;
    createdAt: string | null;
    lastUsedAt: string | null;
    revokedAt: string | null;
}

function readToken(v: unknown): ShortcutToken | null {
    if (!isObj(v)) return null;
    const id = intId(v.id);
    const deviceId = intId(pick(v, "deviceId", "device_id"));
    if (!id || !deviceId) return null;
    return {
        id,
        deviceId,
        deviceLabel: str(pick(v, "deviceLabel", "device_label")),
        label: str(v.label) ?? "Shortcut",
        createdAt: isoTime(pick(v, "createdAt", "created_at")),
        lastUsedAt: isoTime(pick(v, "lastUsedAt", "last_used_at")),
        revokedAt: isoTime(pick(v, "revokedAt", "revoked_at")),
    };
}

/** GET /backups/shortcut-tokens → the list (never contains a token value), or null. */
export function readShortcutTokens(raw: unknown): ShortcutToken[] | null {
    const list = isObj(raw) ? raw.tokens : raw;
    if (!Array.isArray(list)) return null;
    return list.map(readToken).filter((t): t is ShortcutToken => t !== null);
}

export const TOKEN_LABEL_MAX = 60;

/** A Shortcut name as typed → the POST label, or the problem (ak-9te8: 1-60 chars). */
/** What the Shortcut sends as its Authorization header (ak-9te8 wants "Bearer <key>"). */
export function authHeaderValue(secret: string): string {
    return `Bearer ${secret.trim()}`;
}

/** The agent's event cursor went backwards: offer "Re-read events…" (ak-k5la cursorAheadAt). */
export function needsRebaseline(agent: AgentStatus): boolean {
    return agent.cursorAheadAt !== null;
}

export function tokenLabel(text: string): {ok: true; label: string} | {ok: false; message: string} {
    const t = text.trim();
    return t && t.length <= TOKEN_LABEL_MAX ? {ok: true, label: t} : {ok: false, message: `Name it in 1 to ${TOKEN_LABEL_MAX} characters.`};
}

/** The int id the BE expects back (ids are read as strings); null when not one. */
export function wireId(id: string): number | null {
    return /^\d+$/.test(id) && Number.isSafeInteger(Number(id)) ? Number(id) : null;
}

/** ak-9te8 error codes → text. */
export function tokenErrorText(status: number | null, body: unknown): string {
    const code = isObj(body) ? str(pick(body, "error_code", "errorCode")) : null;
    if (code === "INVALID_LABEL") return `Name it in 1 to ${TOKEN_LABEL_MAX} characters.`;
    if (code === "DEVICE_NOT_FOUND") return "That iPhone is no longer paired.";
    if (code === "TOO_MANY_TOKENS") return "This iPhone already has 5 Shortcuts. Revoke one first.";
    if (code === "TOKEN_NOT_FOUND") return "That Shortcut was already removed.";
    return status === null ? "Couldn't reach the server. Try again." : "Something went wrong. Try again.";
}

/** POST /backups/shortcut-tokens → the once-shown secret + its row; null if absent. */
export function readCreatedToken(raw: unknown): {secret: string; token: ShortcutToken | null} | null {
    if (!isObj(raw)) return null;
    const secret = str(raw.token);
    if (!secret) return null;
    return {secret, token: readToken(isObj(raw.row) ? raw.row : raw)};
}
