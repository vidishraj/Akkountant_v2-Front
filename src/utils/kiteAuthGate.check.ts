// Checks for utils/kiteAuthGate.ts + its KiteContext wiring (ak-3rr4). No test runner; run:
//   npx esbuild src/utils/kiteAuthGate.check.ts --bundle --platform=node --format=esm \
//     --outfile=node_modules/.cache/kiteAuthGate.check.mjs && node node_modules/.cache/kiteAuthGate.check.mjs
// Run from the repo root (reads KiteContext.tsx). All data synthetic.
import {readFileSync} from "node:fs";
import {canCheckKite} from "./kiteAuthGate.ts";

let failures = 0;
const check = (label: string, actual: unknown, expected: unknown): void => {
    if (JSON.stringify(actual) === JSON.stringify(expected)) {
        console.log(`ok   ${label}`);
        return;
    }
    failures += 1;
    console.log(`FAIL ${label}: got ${JSON.stringify(actual)}, want ${JSON.stringify(expected)}`);
};

const user = {uid: "synthetic-uid"};
check("signed out → no check", canCheckKite({currentUser: null, loading: false}, null), false);
check("auth still resolving → no check", canCheckKite({currentUser: null, loading: true}, null), false);
check("held user while loading → no check", canCheckKite({currentUser: user, loading: true}, null), false);
check("signed in → check", canCheckKite({currentUser: user, loading: false}, null), true);
check("signed in but token refresh failed → no check", canCheckKite({currentUser: user, loading: false}, "token_unavailable"), false);
check("signed in but session 401'd → no check", canCheckKite({currentUser: user, loading: false}, "unauthorized"), false);

// Wiring: both automatic refreshStatus calls in KiteProvider are gated.
const src = readFileSync("src/contexts/KiteContext.tsx", "utf8");
const mount = /useEffect\(\(\) => \{\s*if \(!signedInUid\) return;\s*void refreshStatus\(\);\s*\}, \[refreshStatus, signedInUid\]\);/;
check("mount check waits for a signed-in uid (and re-runs on sign-in)", mount.test(src), true);
check("signedInUid comes from the gate + session expiry",
    /const signedInUid = canCheckKite\(auth, currentSessionExpiry\(\)\) \? \(auth\.currentUser\?\.uid \?\? null\) : null;/.test(src), true);
const resume = /useAppResume\(\(\) => \{\s*if \(!canCheckKite\(auth, currentSessionExpiry\(\)\)\) return;\s*void refreshStatus\(true\);\s*\}\);/;
check("resume check is gated", resume.test(src), true);
check("no ungated automatic refreshStatus left", /useEffect\(\(\) => \{\s*void refreshStatus\(/.test(src), false);

if (failures > 0) {
    console.log(`\n${failures} kiteAuthGate check(s) FAILED`);
    process.exit(1);
}
console.log("\nAll kiteAuthGate checks passed");
