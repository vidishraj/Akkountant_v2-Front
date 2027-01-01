// Checks for services/authUser.ts (ak-vejn). No test runner, no Firebase:
//   npx esbuild src/services/authUser.check.ts --bundle --platform=node --format=esm \
//     --outfile=node_modules/.cache/authUser.check.mjs && node node_modules/.cache/authUser.check.mjs
import {readFileSync} from "node:fs";
import {currentAuthUser, type AuthLike} from "./authUser.ts";
import {hasSeenUser, markExplicitSignOut, noteSignedIn, noteSignedOut, signedOutExplicitly} from "./authHold.ts";

let failures = 0;
const check = (label: string, actual: unknown, expected: unknown): void => {
    if (JSON.stringify(actual) === JSON.stringify(expected)) {
        console.log(`ok   ${label}`);
        return;
    }
    failures += 1;
    console.log(`FAIL ${label}: got ${JSON.stringify(actual)}, want ${JSON.stringify(expected)}`);
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

type U = {uid: string};

/** A fake Firebase Auth: the initial state lands when `settle` is called. */
function fakeAuth(initial: U | null) {
    let current: U | null = null;
    let ready = false;
    let readyCalls = 0;
    let release!: () => void;
    const readyP = new Promise<void>((r) => { release = r; });
    const listeners = new Set<(u: U | null) => void>();
    const a: AuthLike<U> & {settle(): void; set(u: U | null): void; readyCalls(): number; listeners(): number} = {
        get currentUser() { return current; },
        authStateReady() { readyCalls += 1; return ready ? Promise.resolve() : readyP; },
        onAuthStateChanged(next) {
            listeners.add(next);
            queueMicrotask(() => next(current)); // Firebase also emits the current state first
            return () => { listeners.delete(next); };
        },
        settle() { current = initial; ready = true; release(); },
        set(u) { current = u; listeners.forEach((l) => l(u)); },
        readyCalls: () => readyCalls,
        listeners: () => listeners.size,
    };
    return a;
}

const A: U = {uid: "syn-user-a"};
const B: U = {uid: "syn-user-b"};
const GRACE = 120;
const never = () => false;

(async () => {
    // Cold boot: waits for the initial state, then returns it.
    noteSignedOut();
    const cold = fakeAuth(A);
    const p = currentAuthUser(cold, GRACE, never);
    cold.settle();
    check("cold boot waits for the initial state", await p, A);

    // Signed in: no wait at all.
    noteSignedOut();
    const warm = fakeAuth(A); warm.settle();
    const before = warm.readyCalls();
    check("signed in → current user", await currentAuthUser(warm, GRACE, never), A);
    check("signed in → no authStateReady wait", warm.readyCalls() - before, 0);

    // A different sign-in → the new user (never a memoized first user).
    warm.set(B);
    check("after a new sign-in → the new user", await currentAuthUser(warm, GRACE, never), B);

    // Cold boot signed out → null at once (nothing was ever seen).
    noteSignedOut();
    const out = fakeAuth(null);
    const q = currentAuthUser(out, GRACE, never);
    out.settle();
    let t0 = Date.now();
    check("cold boot signed out → null", await q, null);
    check("cold boot signed out → no grace wait", Date.now() - t0 < GRACE / 2, true);

    // Review m1: transient null mid-session (ak-ev73) → hold, user comes back.
    noteSignedOut();
    const tr = fakeAuth(A); tr.settle();
    await currentAuthUser(tr, GRACE, never); // seen A
    tr.set(null);
    const held = currentAuthUser(tr, GRACE, never);
    await sleep(30);
    tr.set(A);
    check("transient null → waits and returns the user", await held, A);
    check("listener removed after the user returns", tr.listeners(), 0);

    // Transient null that never recovers → null after the grace window.
    tr.set(null);
    t0 = Date.now();
    const lost = await currentAuthUser(tr, GRACE, never);
    const waited = Date.now() - t0;
    check("unrecovered null → null", lost, null);
    check("unrecovered null → waited about the grace window", waited >= GRACE - 10 && waited < GRACE * 4, true);
    check("listener removed after the timeout", tr.listeners(), 0);

    // Deliberate sign-out → null at once, no grace wait (and still no stale user).
    noteSignedOut();
    const so = fakeAuth(A); so.settle();
    await currentAuthUser(so, GRACE, never);
    so.set(null);
    t0 = Date.now();
    check("explicit sign-out → null", await currentAuthUser(so, GRACE, () => true), null);
    check("explicit sign-out → immediate", Date.now() - t0 < GRACE / 2, true);

    // The real sticky flag: set by markExplicitSignOut, cleared by the next sign-in.
    noteSignedOut();
    const real = fakeAuth(A); real.settle();
    await currentAuthUser(real);
    markExplicitSignOut();
    real.set(null);
    t0 = Date.now();
    check("markExplicitSignOut → immediate null (default flag)", await currentAuthUser(real), null);
    check("markExplicitSignOut → no grace wait (default flag)", Date.now() - t0 < 500, true);
    check("flag stays set while signed out", signedOutExplicitly(), true);
    real.set(B);
    check("next sign-in → that user", await currentAuthUser(real), B);
    check("next sign-in clears the sign-out flag", signedOutExplicitly(), false);

    // Review nit: AuthContext saw the user, then a blip BEFORE this page
    // load's first request → the request still waits instead of going headerless.
    noteSignedOut();
    const early = fakeAuth(A); early.settle();
    noteSignedIn(); // what AuthContext does on the user emission
    early.set(null);
    const e = currentAuthUser(early, GRACE, never);
    await sleep(30);
    early.set(A);
    check("blip before the first request → waits and returns the user", await e, A);

    // A committed null (AuthContext noteSignedOut) → requests don't wait.
    noteSignedOut();
    check("committed null clears 'seen'", hasSeenUser(), false);
    early.set(null);
    t0 = Date.now();
    check("after a committed null → immediate null", await currentAuthUser(early, GRACE, never), null);
    check("after a committed null → no grace wait", Date.now() - t0 < GRACE / 2, true);

    // Source pins.
    const src = readFileSync("src/services/AxiosConfig.tsx", "utf8");
    const mod = readFileSync("src/services/authUser.ts", "utf8");
    check("no memoized authReadyPromise", /authReadyPromise/.test(src), false);
    check("header reads currentAuthUser(auth)", src.includes("const user = await currentAuthUser(auth);"), true);
    check("still no raw-uid fallback (ak-p612)", /return\s+user\.uid/.test(src), false);
    check("same hold rule as AuthContext (decideOnNull)", mod.includes("decideOnNull(hasSeenUser(), explicit())"), true);
    const ctx = readFileSync("src/contexts/AuthContext.tsx", "utf8");
    check("AuthContext marks the user emission", /hadUser\.current = true;\s*noteSignedIn\(\);/.test(ctx), true);
    check("AuthContext marks both committed nulls", (ctx.match(/noteSignedOut\(\);/g) ?? []).length, 2);

    if (failures > 0) {
        console.log(`\n${failures} check(s) FAILED`);
        process.exit(1);
    }
    console.log("\nall authUser checks passed");
})();
