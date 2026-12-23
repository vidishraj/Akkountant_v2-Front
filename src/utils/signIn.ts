/**
 * ak-5tbv (audit ak-5pas): Sign-in helpers, pure so signIn.check.ts can pin them.
 */

const DEFAULT_PATH = '/home';

/**
 * Where to go after signing in. `raw` is the `returnUrl` search param, which
 * useSearchParams has ALREADY decoded once (it used to be decoded a second
 * time). Only same-app paths are allowed: one leading "/", no "//" or "/\"
 * (protocol-relative), no scheme, no control characters. Anything else, and
 * the sign-in page itself, falls back to /home.
 */
export function safeReturnPath(raw: string | null | undefined): string {
    if (!raw) return DEFAULT_PATH;
    const path = raw.trim();
    if (!path.startsWith('/')) return DEFAULT_PATH;
    if (path.startsWith('//') || path.startsWith('/\\')) return DEFAULT_PATH;
    // eslint-disable-next-line no-control-regex
    if (/[\u0000-\u001f\u007f]/.test(path)) return DEFAULT_PATH;
    if (/^\/login(?:[/?#]|$)/i.test(path)) return DEFAULT_PATH;
    return path;
}

/** Plain-language text for a Firebase sign-in error (never the raw SDK message). */
export function signInErrorMessage(err: unknown): string {
    const code = (err as {code?: unknown} | null)?.code;
    switch (code) {
        case 'auth/invalid-credential':
        case 'auth/invalid-login-credentials':
        case 'auth/wrong-password':
        case 'auth/user-not-found':
            return "That email and password don't match. Try again.";
        case 'auth/invalid-email':
            return "That doesn't look like an email address.";
        case 'auth/too-many-requests':
            return 'Too many attempts. Wait a few minutes, then try again.';
        case 'auth/network-request-failed':
            return "Couldn't reach the sign-in service. Check your connection and try again.";
        case 'auth/user-disabled':
            return 'This account is disabled.';
        default:
            return "Couldn't sign you in. Try again.";
    }
}
