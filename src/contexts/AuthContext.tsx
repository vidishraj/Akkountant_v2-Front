import { createContext, useState, useContext, useEffect, useRef, ReactNode } from 'react';
import { getAuth, onAuthStateChanged, User } from 'firebase/auth';
import { AUTH_NULL_GRACE_MS, consumeExplicitSignOut, decideOnNull, noteSignedIn, noteSignedOut } from '../services/authHold';
import { clearRequestCache } from '../services/AxiosConfig';
import { resetWealthDigestCache } from '../services/wealthDigestService';

/** fkqi F45 + review B-m1: every in-memory cache of the signed-in user's data. */
function clearSessionCaches(): void {
    void clearRequestCache();
    resetWealthDigestCache();
}

interface AuthContextType {
    currentUser: User | null;
    loading: boolean;
}

const AuthContext = createContext<AuthContextType>({ currentUser: null, loading: true });

export const AuthProvider = ({ children }: { children: ReactNode }) => {
    const [currentUser, setCurrentUser] = useState<User | null>(null);
    const [loading, setLoading] = useState(true);
    const auth = getAuth();
    // ak-ev73: a transient null (e.g. cross-tab persistence sync) used to
    // bounce a signed-in page to /login and back, losing page state. Hold the
    // previous user for AUTH_NULL_GRACE_MS unless the sign-out was explicit.
    const hadUser = useRef(false);
    const holdTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

    useEffect(() => {
        const clearHold = () => {
            if (holdTimer.current) {
                clearTimeout(holdTimer.current);
                holdTimer.current = null;
            }
        };
        const unsubscribe = onAuthStateChanged(auth, (user) => {
            clearHold();
            if (user) {
                hadUser.current = true;
                noteSignedIn(); // ak-vejn: the request header's grace wait knows too
                setCurrentUser(user);
                setLoading(false);
                return;
            }
            if (decideOnNull(hadUser.current, consumeExplicitSignOut()) === 'hold') {
                holdTimer.current = setTimeout(() => {
                    holdTimer.current = null;
                    hadUser.current = false;
                    clearSessionCaches();
                    setCurrentUser(null);
                    noteSignedOut(); // ak-vejn: committed; requests stop waiting
                }, AUTH_NULL_GRACE_MS);
                return;
            }
            // fkqi F45: a real sign-out (explicit, or the grace hold above
            // ran out) drops the in-memory GET cache.
            if (hadUser.current) clearSessionCaches();
            hadUser.current = false;
            setCurrentUser(null);
            setLoading(false);
            noteSignedOut();
        });

        return () => {
            clearHold();
            unsubscribe();
        };
    }, [auth]);

    return (
        <AuthContext.Provider value={{ currentUser, loading }}>
            {children}
        </AuthContext.Provider>
    );
};

export const useAuth = () => useContext(AuthContext);
