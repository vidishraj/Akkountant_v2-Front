import React, {
  createContext,
  useContext,
  useState,
  useEffect,
  useCallback,
  ReactNode,
} from "react";
import { auth } from "../components/FirebaseConfig";
import { onAuthStateChanged } from "firebase/auth";
import {
  WealthDigest,
  WealthDigestError,
  fetchLatestDigest,
} from "../services/wealthDigestService";
import { digestAfterLoadError, digestKey, digestUnread } from "../utils/digestRead.ts";
import { useAppResume } from "../hooks/useAppResume";

/**
 * Bootstraps and holds the *latest* wealth digest for nav-badge purposes and
 * for the WealthDigest page to consume without a duplicate initial fetch.
 *
 * Fetch lifecycle:
 * - On auth-ready (signed-in user): kick one `fetchLatestDigest`. Cache the
 *   result until the user reloads the page (~SPA session).
 * - On sign-out: clear everything.
 * - `refresh()` re-fetches on demand — the page uses this after a successful
 *   mark-read to keep the shared record in sync.
 *
 * We deliberately do NOT poll here. The digest is generated once per day; a
 * page reload catches any newly-arrived digest, and this is a "check once at
 * app-boot" surface, not a live feed.
 */
interface WealthDigestContextType {
  digest: WealthDigest | null;
  loading: boolean;
  error: WealthDigestError | null;
  /** True when there's a digest and the user hasn't read it yet. Nav uses this. */
  hasUnread: boolean;
  /** Re-fetch the latest digest (used after mark-read to sync state). */
  refresh: () => Promise<void>;
  /**
   * Locally suppress the badge until the next fetch — useful for optimistic
   * mark-read so the badge disappears immediately even before the POST returns.
   */
  markReadLocal: () => void;
}

const WealthDigestContext = createContext<WealthDigestContextType | undefined>(
  undefined
);

interface WealthDigestProviderProps {
  children: ReactNode;
}

export const WealthDigestProvider: React.FC<WealthDigestProviderProps> = ({
  children,
}) => {
  const [digest, setDigest] = useState<WealthDigest | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<WealthDigestError | null>(null);
  // ak-alg5 W2: the local mark-read is keyed to that digest, so a newer one shows unread again.
  const [locallyReadKey, setLocallyReadKey] = useState<string | null>(null);

  // `soft` (ak-84mp resume refetch): keep the digest on screen while it
  // loads and if the refetch fails; a flaky resume mustn't blank the page.
  const load = useCallback(async (soft = false) => {
    if (!soft) {
      setLoading(true);
      setError(null);
    }
    try {
      const d = await fetchLatestDigest();
      setDigest(d);
    } catch (err) {
      if (soft) return;
      // Coerce anything unexpected into a transient error so the UI still
      // has a discriminated code to render against.
      const e = err instanceof WealthDigestError ? err : new WealthDigestError(0, "transient", String(err));
      setError(e);
      // ak-alg5 W7: a transient failure (e.g. the refresh after mark-read)
      // keeps the digest on screen under the retry banner; only a definitive
      // "no digest" answer clears it.
      setDigest((prev) => digestAfterLoadError(prev, e.code));
    } finally {
      if (!soft) setLoading(false);
    }
  }, []);

  const refresh = useCallback(async () => {
    // Do NOT reset locallyReadKey before the fetch resolves — otherwise the
    // badge briefly re-appears while the request is in flight (nav-dot
    // flicker after mark-read). The fetched digest's read_at carries the
    // truth (utils/digestRead: read only when read_at >= generated_at); the
    // local key only suppresses the dot for the digest it was set on, so a
    // newer digest shows unread again (ak-alg5 W2).
    await load();
  }, [load]);

  const markReadLocal = useCallback(() => setLocallyReadKey(digest ? digestKey(digest) : null), [digest]);

  // ak-84mp: a warm app refetches when it comes back (badge + page).
  useAppResume(() => {
    if (auth.currentUser) void load(true);
  });

  // Fetch once on auth-ready; clear on sign-out.
  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (user) => {
      if (user) {
        void load();
      } else {
        setDigest(null);
        setError(null);
        setLocallyReadKey(null);
      }
    });
    return unsubscribe;
  }, [load]);

  const hasUnread = digestUnread(digest, locallyReadKey);

  return (
    <WealthDigestContext.Provider
      value={{ digest, loading, error, hasUnread, refresh, markReadLocal }}
    >
      {children}
    </WealthDigestContext.Provider>
  );
};

export const useWealthDigest = (): WealthDigestContextType => {
  const ctx = useContext(WealthDigestContext);
  if (!ctx) {
    throw new Error(
      "useWealthDigest must be used within a WealthDigestProvider"
    );
  }
  return ctx;
};
