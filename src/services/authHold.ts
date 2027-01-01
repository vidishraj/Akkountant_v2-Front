// ak-ev73: a logged-in page briefly showed the Sign-in card
// (/login?returnUrl=…) and then recovered on its own, losing tab state.
// The only path to /login is PrivateRoute on currentUser === null, and
// Login bounces back when the user reappears, so the cause is a TRANSIENT
// null from onAuthStateChanged (most plausibly cross-tab persistence sync:
// every agent and the Overseer share one browser profile).
//
// Fix: when an already signed-in user turns null WITHOUT an explicit
// sign-out from this tab, hold the previous user for AUTH_NULL_GRACE_MS.
// If the user comes back inside the window nothing happens; if not, the
// null is committed and the usual redirect runs. A deliberate sign-out
// (Header, session-expired dialog) is marked first and commits at once.
// Pure + tiny so it can be checked without Firebase.

export const AUTH_NULL_GRACE_MS = 1500;

let explicitSignOut = false;
// ak-vejn: the same fact, but sticky until the next sign-in, for the request
// header (AuthContext consumes the one-shot flag above before requests read it).
let signedOutByUser = false;
// ak-vejn: a signed-in user was seen this page load (AuthContext's emission or
// a request), so a later null may be a transient blip worth waiting out.
let userSeen = false;

/** Call immediately BEFORE a user-initiated signOut(). */
export function markExplicitSignOut(): void {
    explicitSignOut = true;
    signedOutByUser = true;
}

/** True after a deliberate sign-out, until a user is seen again. */
export function signedOutExplicitly(): boolean {
    return signedOutByUser;
}

/** A signed-in user was seen: a later null is no longer a deliberate sign-out. */
export function noteSignedIn(): void {
    userSeen = true;
    signedOutByUser = false;
}

/** The null was committed (sign-out, or the grace hold ran out). */
export function noteSignedOut(): void {
    userSeen = false;
}

/** True when a signed-in user was seen and no null has been committed since. */
export function hasSeenUser(): boolean {
    return userSeen;
}

/** Read-and-clear: true once after markExplicitSignOut(). */
export function consumeExplicitSignOut(): boolean {
    const v = explicitSignOut;
    explicitSignOut = false;
    return v;
}

/**
 * What to do when onAuthStateChanged reports null.
 * - "hold": a signed-in session saw a null it didn't ask for → wait.
 * - "commit": first load (never signed in) or an explicit sign-out → now.
 */
export function decideOnNull(hadUser: boolean, explicit: boolean): "hold" | "commit" {
    return hadUser && !explicit ? "hold" : "commit";
}
