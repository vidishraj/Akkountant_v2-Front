/**
 * ak-n18d (BE contract ak-n18d): in a normal browser tab the server's OAuth
 * callback sends the app back to
 *   /investments?kite=connected | ?kite=error&reason=<code>
 *   /home?google=connected&purpose=<p> | ?google=error&reason=<code>&purpose=<p>
 * This reads those params into a toast and the URL without them. Reason codes
 * are a closed set; anything else gets the generic message.
 *
 * already_used (BE ak-n18d r2): each signed state works once, so a repeated
 * callback (a double tap, a reload of the callback page) lands here even when
 * the first one connected. App.tsx re-checks the status before showing it;
 * see alreadyUsedOutcome.
 */

export type OAuthProvider = "kite" | "google";
export type GooglePurpose = "gmail" | "gdrive";
export type OAuthReason = "denied" | "bad_state" | "expired" | "exchange_failed" | "not_configured" | "rate_limited" | "already_used";

const REASONS: readonly OAuthReason[] = ["denied", "bad_state", "expired", "exchange_failed", "not_configured", "rate_limited", "already_used"];
const PURPOSES: readonly GooglePurpose[] = ["gmail", "gdrive"];

export interface OAuthReturn {
    provider: OAuthProvider;
    purpose: GooglePurpose | null;
    ok: boolean;
    reason: OAuthReason | null;
    message: string;
    /** The search string with the return params removed ("" or "?a=b"). */
    search: string;
}

export function serviceLabel(provider: OAuthProvider, purpose: GooglePurpose | null): string {
    if (provider === "kite") return "Kite";
    if (purpose === "gmail") return "Gmail";
    if (purpose === "gdrive") return "Google Drive";
    return "Google";
}

export function oauthErrorMessage(label: string, reason: OAuthReason | null): string {
    switch (reason) {
        case "denied":
            return `${label} sign-in was cancelled.`;
        case "bad_state":
        case "expired":
            return `The ${label} sign-in link expired. Try connecting again.`;
        case "exchange_failed":
            return `${label} didn't accept the sign-in. Try connecting again.`;
        case "not_configured":
            return `${label} connection isn't set up on the server.`;
        case "rate_limited":
            return "Too many attempts. Wait a minute and try again.";
        case "already_used":
            return `That ${label} sign-in link was already used. Try connecting again.`;
        default:
            return `Couldn't connect ${label}. Try again.`;
    }
}

export function parseOAuthReturn(search: string): OAuthReturn | null {
    const params = new URLSearchParams(search);
    const provider: OAuthProvider | null = params.has("kite") ? "kite" : params.has("google") ? "google" : null;
    if (provider === null) return null;
    const outcome = params.get(provider);
    if (outcome !== "connected" && outcome !== "error") return null;

    const rawPurpose = params.get("purpose");
    const purpose = provider === "google" && rawPurpose !== null && (PURPOSES as readonly string[]).includes(rawPurpose)
        ? (rawPurpose as GooglePurpose)
        : null;
    const rawReason = params.get("reason");
    const reason = rawReason !== null && (REASONS as readonly string[]).includes(rawReason) ? (rawReason as OAuthReason) : null;
    const label = serviceLabel(provider, purpose);
    const ok = outcome === "connected";

    params.delete(provider);
    params.delete("reason");
    if (provider === "google") params.delete("purpose");
    const rest = params.toString();

    return {
        provider,
        purpose,
        ok,
        reason: ok ? null : reason,
        message: ok ? `${label} connected.` : oauthErrorMessage(label, reason),
        search: rest ? `?${rest}` : "",
    };
}

/**
 * The toast for an already_used return once the status re-check is done.
 * `connected`: true / false from /kite/status or /google/status, null when
 * the check failed or couldn't run (Google return without a purpose).
 */
export function alreadyUsedOutcome(ret: OAuthReturn, connected: boolean | null): {ok: boolean; message: string} {
    const label = serviceLabel(ret.provider, ret.purpose);
    if (connected === true) return {ok: true, message: `${label} connected.`};
    if (connected === false) return {ok: false, message: oauthErrorMessage(label, "already_used")};
    return {ok: false, message: `Couldn't confirm the ${label} connection. Check it and try again if needed.`};
}
