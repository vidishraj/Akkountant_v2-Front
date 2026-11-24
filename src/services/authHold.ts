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

/** Call immediately BEFORE a user-initiated signOut(). */
export function markExplicitSignOut(): void {
    explicitSignOut = true;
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
