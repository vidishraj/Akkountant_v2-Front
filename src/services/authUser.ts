/**
 * ak-vejn (ak-t7ax follow-up): the signed-in user for the request header.
 *
 * It used to memoize the FIRST onAuthStateChanged emission for the whole
 * session. After a sign-out mid-session (currentUser null), requests then
 * got the old User back and tried its token. Now the code waits for Firebase's
 * initial auth state only once (authStateReady) and always reads the CURRENT
 * user afterwards, so a sign-out gives null (no header) and a new sign-in
 * gives the new user.
 *
 * Review m1: Firebase can report a TRANSIENT null mid-session (ak-ev73,
 * cross-tab persistence sync). A request made then would go out without a
 * header (401, the assistant send throws). So, with the same rule the
 * AuthContext uses (decideOnNull), a null after a signed-in session that this
 * tab did not ask for waits up to AUTH_NULL_GRACE_MS for the user to come
 * back. A deliberate sign-out (markExplicitSignOut) and a cold boot with no
 * user give null at once.
 */
import {AUTH_NULL_GRACE_MS, decideOnNull, hasSeenUser, noteSignedIn, signedOutExplicitly} from "./authHold";

export interface AuthLike<U> {
    readonly currentUser: U | null;
    /** Firebase Auth: resolves once the initial auth state is known. */
    authStateReady(): Promise<void>;
    /** Firebase Auth: subscribe to sign-in state; returns the unsubscribe. */
    onAuthStateChanged(next: (user: U | null) => void): () => void;
}

// "A user was seen" is shared with AuthContext (authHold), so a blip before
// this page load's first request still gets the grace wait.
function seen<U>(u: U): U {
    noteSignedIn();
    return u;
}

/** The next non-null user within `ms`, else null. */
function nextUser<U>(a: AuthLike<U>, ms: number): Promise<U | null> {
    return new Promise((resolve) => {
        let done = false;
        let unsub: (() => void) | null = null;
        const finish = (v: U | null) => {
            if (done) return;
            done = true;
            clearTimeout(timer);
            if (unsub) unsub();
            resolve(v);
        };
        const timer = setTimeout(() => finish(null), ms);
        unsub = a.onAuthStateChanged((u) => {
            if (u) finish(u);
        });
        // The listener may have fired synchronously before `unsub` was set.
        if (done && unsub) unsub();
    });
}

export async function currentAuthUser<U>(
    a: AuthLike<U>,
    graceMs: number = AUTH_NULL_GRACE_MS,
    explicit: () => boolean = signedOutExplicitly,
): Promise<U | null> {
    if (a.currentUser) return seen(a.currentUser);
    await a.authStateReady();
    if (a.currentUser) return seen(a.currentUser);
    if (decideOnNull(hasSeenUser(), explicit()) === "commit") return null;
    const u = await nextUser(a, graceMs);
    return u ? seen(u) : null;
}
