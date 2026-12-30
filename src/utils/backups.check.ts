// Checks for utils/backups.ts (ak-ey6z; contracts ak-k5la user API v1 and
// ak-9te8 Shortcut tokens). Synthetic data only. Run:
//   scripts/run-checks src/utils/backups.check.ts
import {readFileSync} from "node:fs";
import {
    agentLine,
    commandOutcome,
    deviceActions,
    deviceHeadline,
    draftFor,
    errorText,
    historyOutcome,
    jobPhase,
    JOB_STATES,
    lastOutcome,
    pendingText,
    pollMs,
    progressText,
    readBackupOverview,
    readCreatedToken,
    readShortcutTokens,
    scheduleText,
    settingsPatch,
    sizeText,
    stepIndex,
    tokenErrorText,
    tokenLabel,
    wireId,
    authHeaderValue,
    needsRebaseline,
    type BackupDevice,
} from "./backups.ts";

let failures = 0;
const check = (label: string, actual: unknown, expected: unknown): void => {
    if (JSON.stringify(actual) === JSON.stringify(expected)) {
        console.log(`ok   ${label}`);
        return;
    }
    failures += 1;
    console.log(`FAIL ${label}: got ${JSON.stringify(actual)}, want ${JSON.stringify(expected)}`);
};

const NOW = Date.parse("2026-12-30T12:00:00Z");
const ago = (ms: number) => new Date(NOW - ms).toISOString();
const DAY = 86_400_000;

// A synthetic overview in the ak-k5la v1 shape (int ids, ISO Z times).
const body = {
    configured: true,
    asOf: ago(30_000),
    agent: {online: true, offlineSince: null, seqResetAt: null, cursorAheadAt: null, phoneReachable: true, diskFreePct: 41.6},
    devices: [
        {
            id: 1, label: "Test Phone A", name: "iPhone", model: "iPhone 15", iosVersion: "18.2", enabled: true, staleSince: null,
            scheduleDow: 6, scheduleTimeIst: "10:00", overdueDays: 8, overdue: false,
            lastGood: {at: ago(3 * DAY), bytes: 77 * 1024 ** 3, files: 120000},
            job: {id: 41, state: "running", attempt: 2, maxAttempts: 10, bytesWritten: 70 * 1024 ** 2, files: 1841,
                errorCode: "CONNECTION_DROPPED", deviceErrorCode: null, reason: "manual", startedAt: ago(600_000), updatedAt: ago(5_000), expiresAt: null},
            pendingCommand: null,
        },
        {
            id: 2, label: null, name: "Synthetic iPhone", model: null, iosVersion: null, enabled: false, staleSince: null,
            scheduleDow: 2, scheduleTimeIst: "21:30", overdueDays: 10, overdue: false, lastGood: null, job: null,
            pendingCommand: {id: "c-1", action: "backup", createdAt: ago(60_000), expiresAt: null, lastResultCode: "AGENT_OFFLINE"},
        },
        {id: "x"},              // no usable id → dropped
        "junk",
    ],
    history: [
        {id: 40, deviceId: 1, reason: "schedule", state: "failed", startedAt: ago(2 * DAY), finishedAt: ago(2 * DAY - 60_000), bytesWritten: 0, files: 0, errorCode: "PASSCODE_TIMEOUT"},
        {id: 39, deviceId: 1, reason: "manual", state: "succeeded", startedAt: ago(3 * DAY), finishedAt: ago(3 * DAY), bytesWritten: 5 * 1024 ** 3, files: 10, errorCode: null},
        {id: 38, deviceId: 1, state: "exploded"},   // unknown state → dropped
    ],
};

const o = readBackupOverview(body)!;
check("overview parses", o !== null, true);
check("devices: bad rows dropped", o.devices.map((d) => d.id), ["1", "2"]);
check("label null falls back to name", o.devices[1].label, "Synthetic iPhone");
check("history: unknown state dropped", o.history.map((h) => h.id), ["40", "39"]);
check("agent extras", [o.agent.phoneReachable, o.agent.diskFreePct], [true, 41.6]);
check("pending command read", o.devices[1].pendingCommand, {id: "c-1", action: "backup", lastResultCode: "AGENT_OFFLINE", createdAt: ago(60_000), expiresAt: null});
check("not the contract → null", [readBackupOverview(null), readBackupOverview({}), readBackupOverview({configured: true}), readBackupOverview([])], [null, null, null, null]);
check("not configured: agent null, empty lists", readBackupOverview({configured: false, asOf: null, agent: null, devices: [], history: []})?.agent.online, false);
check("bad schedule values fall back to the design defaults",
    (() => { const d = readBackupOverview({configured: true, devices: [{id: 3, scheduleDow: 9, scheduleTimeIst: "25:00", overdueDays: -1}]})!.devices[0]; return [d.scheduleDow, d.scheduleTimeIst, d.overdueDays]; })(),
    [6, "10:00", 8]);

// States: only terminal states are an outcome; retry_wait is active.
check("every state has a phase", JOB_STATES.map(jobPhase), ["active", "active", "active", "ready", "active", "active", "active", "active", "succeeded", "active", "failed", "failed", "failed"]);
check("retry_wait is NOT a failure (contract note)", jobPhase("retry_wait"), "active");
check("steps", ["queued", "duplicating", "ready", "waiting_passcode", "running", "retry_wait", "verifying", "promoting", "succeeded"].map((s) => stepIndex(s as never)), [0, 1, 2, 2, 3, 3, 4, 4, -1]);

// Error text: enum, device code, unknown codes.
check("error text", [errorText("PASSCODE_TIMEOUT"), errorText(null), errorText("SOMETHING_NEW")],
    ["The passcode prompt on the iPhone wasn't answered in time.", "", "The backup failed for an unknown reason."]);
check("device error code appended", errorText("DEVICE_ERROR", 208), "The iPhone refused the backup. (code 208)");

// Actions.
const [a, b] = o.devices;
check("running phone: Cancel only", deviceActions(a, true, o.devices), {backUpNow: false, start: false, cancel: true, blockedReason: "A backup is already in progress."});
check("other phone while one runs: BUSY blocks", deviceActions(b, true, o.devices).backUpNow, false);
check("a pending command blocks a second request", deviceActions(b, true, [b]).blockedReason, "A request is already waiting for the backup PC.");
const ready: BackupDevice = {...a, job: {...a.job!, state: "ready", expiresAt: ago(-3600_000)}};
check("ready: Start + Cancel", deviceActions(ready, true, [ready]), {backUpNow: false, start: true, cancel: true, blockedReason: "A backup is already in progress."});
const idle: BackupDevice = {...a, job: null};
check("idle: Back up now", deviceActions(idle, true, [idle]), {backUpNow: true, start: false, cancel: false, blockedReason: null});
check("offline PC doesn't block (the request queues)", deviceActions(idle, true, [idle]).backUpNow, true);
check("stale phone blocked", deviceActions({...idle, staleSince: ago(DAY)}, true, [idle]).backUpNow, false);
// E3: another iPhone's unfinished job blocks with the BUSY reason; a finished one doesn't.
const freeB: BackupDevice = {...b, pendingCommand: null};
check("E3 other phone running: BUSY reason", deviceActions(freeB, true, [a, freeB]), {backUpNow: false, start: false, cancel: false, blockedReason: "Another iPhone's backup is running. Try again when it finishes."});
check("E3 other phone ready also blocks", deviceActions(freeB, true, [{...a, job: {...a.job!, state: "ready"}}, freeB]).blockedReason, "Another iPhone's backup is running. Try again when it finishes.");
check("E3 other phone finished doesn't block", [deviceActions(freeB, true, [{...a, job: {...a.job!, state: "succeeded"}}, freeB]), deviceActions(freeB, true, [{...a, job: {...a.job!, state: "failed"}}, freeB]), deviceActions(freeB, true, [idle, freeB])].map((x) => x.blockedReason), [null, null, null]);
check("not configured blocks everything", deviceActions(ready, false, [ready]), {backUpNow: false, start: false, cancel: false, blockedReason: "Backups aren't set up on the server yet."});

// Polling.
check("poll fast while busy, slow when idle", [pollMs(o), pollMs({...o, devices: [idle]}), pollMs(null)], [5000, 60000, 60000]);

// Text.
check("progress text", progressText(a.job!), "Attempt 2 of 10 · 70.0 MB written · 1,841 files");
check("sizes", [sizeText(0), sizeText(1536), sizeText(77 * 1024 ** 3), sizeText(null), sizeText(-1)], ["0 B", "1.5 KB", "77.0 GB", "", ""]);
check("schedule", [scheduleText(a), scheduleText(b)], ["Sundays at 10:00 IST", "Scheduled backups off"]);
check("agent line online", agentLine(o, NOW), "Backup PC online · 42% disk free · updated just now");
check("agent line offline keeps the last picture",
    agentLine({...o, agent: {...o.agent, online: false, offlineSince: "2026-12-30T06:00:00Z"}}, NOW),
    "Backup PC offline since Wed, 30 Dec, 11:30 · showing what it last reported (just now)");
check("agent never reached", agentLine({...o, asOf: null, agent: {...o.agent, online: false, offlineSince: null}}, NOW), "Backup PC not reached yet");
check("not set up", agentLine({...o, configured: false}, NOW), "Not set up yet");
check("headlines", [deviceHeadline(a, NOW).text, deviceHeadline(b, NOW).text, deviceHeadline(idle, NOW).text, deviceHeadline({...idle, overdue: true}, NOW).text],
    ["Backing up…", "Backup request is waiting for the backup PC to come back on.", "Last good backup 3 days ago · 77.0 GB", "Overdue: no good backup in 8 days"]);
check("passcode headline", deviceHeadline({...a, job: {...a.job!, state: "waiting_passcode"}}, NOW).text, "Unlock your iPhone and enter the passcode");
check("pending text", pendingText({id: null, action: "go", lastResultCode: null, createdAt: null, expiresAt: null}), "Start is on its way to the backup PC.");
check("last outcome = newest history row for the device", lastOutcome("1", o.history)?.id, "40");
check("history outcomes", o.history.map(historyOutcome), ["The passcode prompt on the iPhone wasn't answered in time.", "Backed up · 5.0 GB"]);
check("cancelled / expired rows read as such", [
    historyOutcome({...o.history[0], state: "cancelled", errorCode: null}),
    historyOutcome({...o.history[0], state: "ready_expired", errorCode: null}),
], ["Cancelled. The last good backup is untouched.", "Nobody pressed Start in time, so this backup was skipped."]);

// Command answers (ak-k5la 202 {commandId, resultCode}).
check("202 accepted", commandOutcome("backup", 202, {commandId: "c", jobId: 1, resultCode: null}).tone, "success");
check("202 AGENT_OFFLINE = queued", commandOutcome("backup", 202, {commandId: "c", jobId: null, resultCode: "AGENT_OFFLINE"}),
    {tone: "info", message: "The backup PC is offline. The request waits and starts when it's back on."});
check("202 with a job code = that outcome", commandOutcome("backup", 202, {resultCode: "PHONE_UNREACHABLE"}).message, errorText("PHONE_UNREACHABLE"));
check("409 codes", ["ALREADY_PENDING", "BUSY", "DEVICE_STALE", "NOT_READY", "NOT_ACTIVE", "AGENT_REFUSED"].map((c) => commandOutcome("go", 409, {error_code: c}).message), [
    "A request for this iPhone is already waiting for the backup PC.",
    "Another iPhone's backup is running. Try again when it finishes.",
    "This iPhone is no longer paired with the backup PC.",
    "This backup isn't waiting for Start any more.",
    "That backup has already finished.",
    "The backup PC refused. The page is refreshing.",
]);
check("503 / no response", [commandOutcome("cancel", 503, {error_code: "NOT_CONFIGURED"}).message, commandOutcome("cancel", null, null).message],
    ["Backups aren't set up on the server yet.", "Couldn't cancel. Try again."]);

// Settings PATCH: only what changed, validated like the BE (label 1-40, overdue 1-60).
check("no change → empty patch", settingsPatch(a, draftFor(a)), {ok: true, patch: {}});
check("changed fields only", settingsPatch(a, {...draftFor(a), label: "  Renamed  ", scheduleDow: 0, overdueDays: "14"}), {ok: true, patch: {label: "Renamed", scheduleDow: 0, overdueDays: 14}});
check("bad values rejected", [
    settingsPatch(a, {...draftFor(a), label: "  "}).ok,
    settingsPatch(a, {...draftFor(a), label: "x".repeat(41)}).ok,
    settingsPatch(a, {...draftFor(a), scheduleTimeIst: "24:00"}).ok,
    settingsPatch(a, {...draftFor(a), overdueDays: "0"}).ok,
    settingsPatch(a, {...draftFor(a), overdueDays: "61"}).ok,
    settingsPatch(a, {...draftFor(a), overdueDays: "1.5"}).ok,
], [false, false, false, false, false, false]);

// Shortcut tokens (ak-9te8).
const tokens = readShortcutTokens({tokens: [
    {id: 7, deviceId: 1, deviceLabel: "Test Phone A", label: "Home screen", createdAt: ago(DAY), lastUsedAt: null, revokedAt: null},
    {id: 6, deviceId: 2, deviceLabel: null, label: "Old", createdAt: ago(9 * DAY), lastUsedAt: ago(8 * DAY), revokedAt: ago(DAY)},
    {label: "no id"},
]});
check("token list parses; bad rows dropped", tokens?.map((t) => [t.id, t.deviceId, t.deviceLabel]), [["7", "1", "Test Phone A"], ["6", "2", null]]);
check("a token list never carries a secret field", JSON.stringify(tokens).includes("token\""), false);
check("not a list → null", [readShortcutTokens({}), readShortcutTokens(null)], [null, null]);
check("created token: secret + row", readCreatedToken({token: "synthetic-secret-value", id: 8, deviceId: 1, label: "New"}),
    {secret: "synthetic-secret-value", token: {id: "8", deviceId: "1", deviceLabel: null, label: "New", createdAt: null, lastUsedAt: null, revokedAt: null}});
check("created without a token → null", readCreatedToken({id: 8}), null);
check("token label 1-60", [tokenLabel("  ok  "), tokenLabel(""), tokenLabel("x".repeat(61)).ok], [{ok: true, label: "ok"}, {ok: false, message: "Name it in 1 to 60 characters."}, false]);
check("wire ids", [wireId("12"), wireId("x"), wireId("")], [12, null, null]);
check("token errors", ["INVALID_LABEL", "DEVICE_NOT_FOUND", "TOO_MANY_TOKENS", "TOKEN_NOT_FOUND"].map((c) => tokenErrorText(400, {error_code: c})), [
    "Name it in 1 to 60 characters.", "That iPhone is no longer paired.", "This iPhone already has 5 Shortcuts. Revoke one first.", "That Shortcut was already removed.",
]);

// E8: cursorAheadAt (either key style) maps through and turns on "Re-read events…".
const {cursorAheadAt: _drop, ...agentNoCursor} = body.agent;
void _drop;
const ahead = readBackupOverview({...body, agent: {...agentNoCursor, cursor_ahead_at: ago(DAY)}})!;
check("E8 cursor_ahead_at mapped", ahead.agent.cursorAheadAt, ago(DAY));
check("E8 cursorAheadAt mapped", readBackupOverview({...body, agent: {...body.agent, cursorAheadAt: ago(DAY)}})!.agent.cursorAheadAt, ago(DAY));
check("E8 Re-read offered only when the cursor is ahead", [needsRebaseline(ahead.agent), needsRebaseline(o.agent)], [true, false]);
check("E8 page gates Re-read on needsRebaseline", /needsRebaseline\(a\) && \([\s\S]{0,600}Re-read events/.test(readFileSync("src/pages/Backups/Backups.tsx", "utf8")), true);

// m1: Copy gives the full Authorization value (ak-9te8: "Bearer <key>").
check("Bearer header value", [authHeaderValue("SYNTHETIC-KEY"), authHeaderValue(" SYNTHETIC-KEY\n")], ["Bearer SYNTHETIC-KEY", "Bearer SYNTHETIC-KEY"]);
check("Copy writes the Bearer value", readFileSync("src/pages/Backups/ShortcutTokens.tsx", "utf8").includes("writeText(authHeaderValue(secret.value))"), true);
check("copy failure shows + names the full Bearer value", (() => { const t = readFileSync("src/pages/Backups/ShortcutTokens.tsx", "utf8"); return [t.includes(">{authHeaderValue(secret.value)}</code>"), t.includes('starting with \\"Bearer \\"') || t.includes('starting with "Bearer "'), /if \(!navigator\.clipboard\)[\s\S]{0,40}setCopied\("failed"\)/.test(t)]; })(), [true, true, true]);

// Source rules: no secret ever persisted or logged; requests uncached; deep link allowed.
const page = readFileSync("src/pages/Backups/Backups.tsx", "utf8")
    + readFileSync("src/pages/Backups/ShortcutTokens.tsx", "utf8")
    + readFileSync("src/services/backupService.ts", "utf8");
check("no storage / console in the backups code", /localStorage|sessionStorage|console\./.test(page), false);
const svc = readFileSync("src/services/backupService.ts", "utf8");
check("every backups request is uncached", (svc.match(/axios\.(get|post|patch|delete)\(/g) ?? []).length, (svc.match(/NO_CACHE\)\)/g) ?? []).length);
check("rebaseline sends confirm:true", svc.includes("{confirm: true}"), true);
check("push deep link + SW allow /backups", [
    readFileSync("src/utils/push.ts", "utf8").includes('"/backups"'),
    readFileSync("public/sw.js", "utf8").includes('"/backups"'),
], [true, true]);

if (failures > 0) {
    console.log(`\n${failures} backups check(s) FAILED`);
    process.exit(1);
}
console.log("\nAll backups checks passed");
