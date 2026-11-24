// Checks for services/authHold.ts (ak-ev73). No test runner; run:
//   npx esbuild src/services/authHold.check.ts --bundle --platform=node --format=esm \
//     --outfile=node_modules/.cache/authHold.check.mjs && node node_modules/.cache/authHold.check.mjs
import {AUTH_NULL_GRACE_MS, consumeExplicitSignOut, decideOnNull, markExplicitSignOut} from "./authHold.ts";

let failures = 0;
const check = (label: string, actual: unknown, expected: unknown): void => {
    if (JSON.stringify(actual) === JSON.stringify(expected)) {
        console.log(`ok   ${label}`);
        return;
    }
    failures += 1;
    console.log(`FAIL ${label}: got ${JSON.stringify(actual)}, want ${JSON.stringify(expected)}`);
};

check("grace is 1.5 s", AUTH_NULL_GRACE_MS, 1500);
check("first load, no user → commit (go to /login at once)", decideOnNull(false, false), "commit");
check("signed in, unexpected null → hold", decideOnNull(true, false), "hold");
check("signed in, explicit sign-out → commit", decideOnNull(true, true), "commit");
check("flag starts clear", consumeExplicitSignOut(), false);
markExplicitSignOut();
check("flag set by markExplicitSignOut", consumeExplicitSignOut(), true);
check("flag is consumed once (a later unexpected null holds again)", consumeExplicitSignOut(), false);

// The AuthContext state machine, simulated with the same rules.
type Ev = {t: number; user: boolean} | {t: number; explicit: true};
function simulate(events: Ev[], until: number): {redirectAt: number | null} {
    let had = false;
    let shown: boolean | null = null; // null = loading
    let timer: number | null = null;
    let redirectAt: number | null = null;
    const evs = [...events].sort((a, b) => a.t - b.t);
    for (let now = 0; now <= until; now += 50) {
        if (timer !== null && now >= timer) {
            timer = null;
            had = false;
            shown = false;
            if (redirectAt === null) redirectAt = now;
        }
        for (const e of evs.filter((x) => x.t === now)) {
            if ("explicit" in e) { markExplicitSignOut(); continue; }
            timer = null;
            if (e.user) { had = true; shown = true; continue; }
            if (decideOnNull(had, consumeExplicitSignOut()) === "hold") { timer = now + AUTH_NULL_GRACE_MS; continue; }
            had = false;
            shown = false;
            if (redirectAt === null) redirectAt = now;
        }
    }
    void shown;
    return {redirectAt};
}
check("transient null for 400 ms → no redirect", simulate([{t: 0, user: true}, {t: 1000, user: false}, {t: 1400, user: true}], 5000).redirectAt, null);
check("real loss → redirect after the grace", simulate([{t: 0, user: true}, {t: 1000, user: false}], 5000).redirectAt, 2500);
check("explicit sign-out → redirect immediately", simulate([{t: 0, user: true}, {t: 1000, explicit: true}, {t: 1000, user: false}], 5000).redirectAt, 1000);
check("signed-out first load → immediate", simulate([{t: 0, user: false}], 5000).redirectAt, 0);
check("flapping null/user twice → no redirect", simulate([{t: 0, user: true}, {t: 500, user: false}, {t: 800, user: true}, {t: 2000, user: false}, {t: 2100, user: true}], 6000).redirectAt, null);

if (failures > 0) {
    console.log(`\n${failures} authHold check(s) FAILED`);
    process.exit(1);
}
console.log("\nAll authHold checks passed");
