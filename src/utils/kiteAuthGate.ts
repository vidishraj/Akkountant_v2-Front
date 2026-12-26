// ak-3rr4: KiteProvider sits outside the login gate (main.tsx), so its
// mount/resume /kite/status check used to go out with no Firebase token when
// signed out, while auth was still resolving, or after a failed token refresh
// (session expired). Only check for a signed-in user with a live session.
export interface AuthGateState {
    currentUser: unknown;
    loading: boolean;
}

/** True only once auth has resolved to a signed-in user and the session hasn't expired. */
export const canCheckKite = (auth: AuthGateState, sessionExpired: unknown): boolean =>
    !auth.loading && !!auth.currentUser && !sessionExpired;
