// Checks for utils/push.ts + the push keys in readUserSettings (ak-w1o4). No test runner:
//   npx esbuild src/utils/push.check.ts --bundle --platform=node --format=esm \
//     --outfile=/tmp/push.check.mjs && node /tmp/push.check.mjs
import {
    deviceLabel, isIOS, parseWholeNumber, pushState, readDevices, readPushPrefs, safeAppPath, vapidKeyBytes,
    CAP_RANGE, THRESHOLD_RANGE, sameServerKey, type PushStateInput,
} from "./push.ts";
import {readUserSettings} from "./userSettings.ts";

let failures = 0;
const check = (label: string, actual: unknown, expected: unknown): void => {
    if (JSON.stringify(actual) === JSON.stringify(expected)) {
        console.log(`ok   ${label}`);
        return;
    }
    failures += 1;
    console.log(`FAIL ${label}: got ${JSON.stringify(actual)}, want ${JSON.stringify(expected)}`);
};
const O = "https://app.example.test";

// safeAppPath: only allow-listed same-origin paths.
check("contract paths pass", ["/home", "/wealth-digest", "/investments", "/freelance", "/transactions"].map((p) => safeAppPath(p, O)),
    ["/home", "/wealth-digest", "/investments", "/freelance", "/transactions"]);
check("sub-path + query kept", safeAppPath("/investments/stocks?tab=x", O), "/investments/stocks?tab=x");
check("off-origin / protocol-relative / backslash → /home",
    ["https://evil.test/home", "//evil.test/home", "/\\evil.test", "javascript:alert(1)"].map((p) => safeAppPath(p, O)),
    ["/home", "/home", "/home", "/home"]);
check("unknown in-app path → /home", [safeAppPath("/files", O), safeAppPath("/homework", O), safeAppPath("/login", O)], ["/home", "/home", "/home"]);
check("non-strings → /home", [safeAppPath(undefined, O), safeAppPath(42, O), safeAppPath(null, O)], ["/home", "/home", "/home"]);
check("dot segments can't escape the allow-list", safeAppPath("/home/../files", O), "/home");

// vapidKeyBytes: 65-byte uncompressed P-256 point.
const point = new Uint8Array(65);
point[0] = 4;
for (let i = 1; i < 65; i++) point[i] = i;
const b64url = Buffer.from(point).toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const got = vapidKeyBytes(b64url);
check("valid key → 65 bytes, 0x04 first", got ? [got.length, got[0], got[64]] : null, [65, 4, 64]);
check("padded form accepted too", vapidKeyBytes(Buffer.from(point).toString("base64").replace(/\+/g, "-").replace(/\//g, "_"))?.length, 65);
check("wrong length / prefix / junk → null",
    [vapidKeyBytes(b64url.slice(0, 40)), vapidKeyBytes(Buffer.from(new Uint8Array(65)).toString("base64url")), vapidKeyBytes("not a key!"), vapidKeyBytes(null)],
    [null, null, null, null]);

// sameServerKey (review m2): re-subscribe when the VAPID key rotated.
const k1 = vapidKeyBytes(b64url)!;
const other = new Uint8Array(k1);
other[64] = 0;
check("same key (ArrayBuffer, as PushSubscriptionOptions gives it) → true", sameServerKey(k1.slice().buffer, k1), true);
check("same key as a view → true", sameServerKey(new Uint8Array(k1), k1), true);
check("rotated key / shorter / missing → false",
    [sameServerKey(other.buffer, k1), sameServerKey(k1.slice(0, 64).buffer, k1), sameServerKey(null, k1), sameServerKey(undefined, k1)],
    [false, false, false, false]);

// Device labels + iOS detection (no names, ≤60 chars).
const UA = {
    iphone: "Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1",
    ipad: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Safari/605.1.15",
    android: "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36",
    mac: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
    win: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0",
    ff: "Mozilla/5.0 (X11; Linux x86_64; rv:133.0) Gecko/20100101 Firefox/133.0",
};
check("labels", [
    deviceLabel({userAgent: UA.iphone, maxTouchPoints: 5}),
    deviceLabel({userAgent: UA.ipad, maxTouchPoints: 5}),
    deviceLabel({userAgent: UA.android, maxTouchPoints: 5}),
    deviceLabel({userAgent: UA.mac, maxTouchPoints: 0}),
    deviceLabel({userAgent: UA.win, maxTouchPoints: 0}),
    deviceLabel({userAgent: UA.ff, maxTouchPoints: 0}),
], ["iPhone · Safari", "iPad · Safari", "Android · Chrome", "Mac · Chrome", "Windows · Edge", "Linux · Firefox"]);
check("isIOS: iPhone, iPadOS-as-Mac with touch; not a Mac / Android",
    [isIOS({userAgent: UA.iphone, maxTouchPoints: 5}), isIOS({userAgent: UA.ipad, maxTouchPoints: 5}),
        isIOS({userAgent: UA.mac, maxTouchPoints: 0}), isIOS({userAgent: UA.android, maxTouchPoints: 5})],
    [true, true, false, false]);

// pushState: the "This device" row.
const base: PushStateInput = {hasApis: true, ios: false, standalone: false, permission: "default", serverSupported: true, subscribed: false};
check("states", [
    pushState({...base, ios: true, hasApis: false}),                 // iOS Safari tab: install first
    pushState({...base, ios: true, standalone: true}),               // iOS Home Screen app: can turn on
    pushState({...base, hasApis: false}),
    pushState({...base, serverSupported: null}),
    pushState({...base, serverSupported: false}),
    pushState({...base, permission: "denied"}),
    pushState(base),
    pushState({...base, permission: "granted", subscribed: true}),
    pushState({...base, permission: "default", subscribed: true}),   // permission reset → not on
], ["ios-install", "off", "unsupported", "loading", "server-off", "blocked", "off", "on", "off"]);

// readPushPrefs: all keys with the right types, else null (no guessed defaults).
const full = {
    include_liabilities: false, push_digest: true, push_needs_you: true, push_invoices: false, push_large_debit: true,
    push_large_debit_threshold: 25000, push_overdue_weekly: true, push_daily_cap: 10,
};
check("full prefs read", readPushPrefs(full), {
    push_digest: true, push_needs_you: true, push_invoices: false, push_large_debit: true,
    push_large_debit_threshold: 25000, push_overdue_weekly: true, push_daily_cap: 10,
});
check("pre-ak-nzm7 server (no push keys) → null", readPushPrefs({include_liabilities: true}), null);
check("wrong types / out of range → null", [
    readPushPrefs({...full, push_digest: 1}),
    readPushPrefs({...full, push_large_debit_threshold: 0}),
    readPushPrefs({...full, push_large_debit_threshold: 2.5}),
    readPushPrefs({...full, push_daily_cap: 51}),
], [null, null, null, null]);
check("readUserSettings carries push keys when present", readUserSettings(full)?.push_large_debit_threshold, 25000);
check("readUserSettings without push keys stays as before", readUserSettings({include_liabilities: true}), {include_liabilities: true});

// parseWholeNumber: what the threshold / cap inputs accept.
check("threshold parse", [
    parseWholeNumber("25,000", THRESHOLD_RANGE, "T"),
    parseWholeNumber(" ₹1 00 000 ", THRESHOLD_RANGE, "T"),
    parseWholeNumber("100000000", THRESHOLD_RANGE, "T"),
].map((r) => (r.ok ? r.value : r.message)), [25000, 100000, 100000000]);
check("threshold rejects", [
    parseWholeNumber("0", THRESHOLD_RANGE, "T").ok,
    parseWholeNumber("100000001", THRESHOLD_RANGE, "T").ok,
    parseWholeNumber("2.5", THRESHOLD_RANGE, "T").ok,
    parseWholeNumber("-5", THRESHOLD_RANGE, "T").ok,
    parseWholeNumber("", THRESHOLD_RANGE, "T").ok,
    parseWholeNumber("1e5", THRESHOLD_RANGE, "T").ok,
], [false, false, false, false, false, false]);
check("cap range 1..50", [parseWholeNumber("1", CAP_RANGE, "C").ok, parseWholeNumber("50", CAP_RANGE, "C").ok, parseWholeNumber("51", CAP_RANGE, "C").ok], [true, true, false]);
const msg = parseWholeNumber("x", CAP_RANGE, "The daily limit");
check("error names the range", msg.ok ? null : msg.message, "The daily limit must be a whole number from 1 to 50.");

// readDevices
check("devices read, bad rows dropped", readDevices([
    {id: 3, label: "iPhone · Safari", createdAt: "2026-12-23T09:00:00Z", lastSuccessAt: null, disabled: false},
    {id: "4", label: "x", disabled: false},
    {id: 5, label: "  ", createdAt: null, lastSuccessAt: "2026-12-23T10:00:00Z", disabled: true},
    null,
]), [
    {id: 3, label: "iPhone · Safari", createdAt: "2026-12-23T09:00:00Z", lastSuccessAt: null, disabled: false},
    {id: 5, label: null, createdAt: null, lastSuccessAt: "2026-12-23T10:00:00Z", disabled: true},
]);
check("non-array → null", readDevices({}), null);

if (failures > 0) {
    console.log(`\n${failures} push check(s) FAILED`);
    process.exit(1);
}
console.log("\nAll push checks passed");
