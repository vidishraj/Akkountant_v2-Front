/**
 * ak-n18d (review m1): Google sign-in used to run in the browser, and the old
 * code kept the OAuth client config, including the client SECRET, in
 * localStorage. The exchange now runs on the server, so nothing reads these
 * keys; this removes them from browsers that still hold them. It runs at every
 * boot (removeItem is idempotent and cheap), so there is no "done" flag to get
 * wrong.
 */
export const LEGACY_OAUTH_KEYS = ["client_secret", "client_id", "oauth_uri", "redirect_uri"] as const;

export interface RemovableStorage {
    removeItem(key: string): void;
}

/** Returns how many removals were attempted (a blocked storage gives 0). */
export function clearLegacyOAuthKeys(storage: RemovableStorage | null | undefined): number {
    if (!storage) return 0;
    let n = 0;
    for (const key of LEGACY_OAUTH_KEYS) {
        try {
            storage.removeItem(key);
            n += 1;
        } catch {
            // Private mode / blocked storage: nothing to clean.
        }
    }
    return n;
}

/** Browser entry point: window.localStorage can itself throw when blocked. */
export function clearLegacyOAuthKeysFromBrowser(): void {
    try {
        clearLegacyOAuthKeys(typeof window === "undefined" ? null : window.localStorage);
    } catch {
        // Accessing localStorage threw: nothing to clean.
    }
}
