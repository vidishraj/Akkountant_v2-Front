// ak-tduq / FE-23: Nocturne dark-theme rewrite of the sign-in surface.
// Pre-ak-tduq Login used MUI (Container/Box/TextField/Button + Lottie) on a
// `backgroundColor:'beige'` ground with a white rounded card — a jarring
// handoff into the Nocturne dark app. Rewrite:
//   - MUI + Lottie removed entirely (no runtime deps consumed)
//   - Native HTML form + Nocturne global classes (`field`, `input`,
//     `btn btn-primary btn-block`) from `styles/nocturne.css`
//   - Brand mark (Ak chip + 'Akkountant' wordmark) matches Header's
//     `.brandChip` / `.brandWord` tokens so the sign-in moment uses the
//     same visual vocabulary as the authed app
//   - Radial accent glow on a dark ground mirrors the Home.dc.html
//     top-left-glow pattern (centered here since the Login card itself
//     is centered rather than left-aligned like the Home hero).
//
// Firebase wire UNCHANGED per bead: signInWithEmailAndPassword(auth,
// email, password) → setUser(...) → navigate(returnUrl || '/home');
// errors routed through setPayload with the 'Firebase: ' prefix stripped.
// The authLoading guard + currentUser redirect effect are preserved
// byte-equivalent.
import React, {useEffect, useState} from 'react';
import {signInWithEmailAndPassword} from 'firebase/auth';
import {useNavigate, useSearchParams} from 'react-router-dom';
import {useUser} from '../contexts/GlobalContext';
import {auth} from '../components/FirebaseConfig.tsx';
import {useAuth} from '../contexts/AuthContext';
import style from './Login.module.scss';
import {safeReturnPath, signInErrorMessage} from '../utils/signIn.ts';

// ak-5tbv: autofocus opens the keyboard on load on a phone (and zooms on
// iOS), covering half the card; focus the email field on desktop only.
const finePointer = (): boolean =>
    typeof window !== 'undefined' && window.matchMedia?.('(pointer: fine)').matches === true;

const Login = () => {
    const [email, setEmail] = useState('');
    const [password, setPassword] = useState('');
    const [loading, setLoading] = useState(false);
    // ak-wwo0: design shows sign-in errors inline in the card (was a toast).
    const [error, setError] = useState('');
    const {setUser} = useUser();
    const navigate = useNavigate();
    const {currentUser, loading: authLoading} = useAuth();
    const [searchParams] = useSearchParams();
    // ak-5tbv (audit ak-5pas): useSearchParams already decodes once (it was
    // decoded twice), and only same-app paths are followed.
    const returnPath = safeReturnPath(searchParams.get('returnUrl'));

    const handleLogin = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!email || !password) {
            setError('Enter your email and password.');
            return;
        }
        setError('');
        setLoading(true);
        try {
            const userCredential = await signInWithEmailAndPassword(
                auth,
                email,
                password
            );
            setUser(userCredential.user);
            // replace: Back from the landing page must not return to sign-in.
            navigate(returnPath, {replace: true});
        } catch (error: unknown) {
            setError(signInErrorMessage(error));
        } finally {
            setLoading(false);
        }
    };

    useEffect(() => {
        if (!authLoading && currentUser) {
            setUser(currentUser);
            navigate(returnPath, {replace: true});
        }
    }, [currentUser, authLoading, navigate, returnPath, setUser]);

    // Show the Nocturne-grounded loader while Firebase resolves the
    // persisted session on first paint — prevents the pre-auth flash.
    if (authLoading) {
        return (
            <div className={style.page}>
                <span className={style.loading}>Loading…</span>
            </div>
        );
    }

    // ak-wwo0: "Sign In.dc.html" › Sign in — left-aligned card, design copy,
    // inline error, "Login" CTA and a Back link to the landing. The brand
    // mark lives in the app header (as in the design), not in the card.
    return (
        <div className={style.page}>
            <main className={style.main} data-screen-label="Sign in">
                <form onSubmit={handleLogin} className={style.card} noValidate>
                    <div className={style.headingBlock}>
                        <h2 className={style.heading}>Sign in</h2>
                        <span className={style.sub}>Welcome back. You'll land on Home.</span>
                    </div>
                    <div className="field">
                        <label htmlFor="login-email">Email</label>
                        <input
                            id="login-email"
                            type="email"
                            inputMode="email"
                            autoComplete="username"
                            autoCapitalize="none"
                            autoCorrect="off"
                            spellCheck={false}
                            autoFocus={finePointer()}
                            required
                            className="input"
                            value={email}
                            onChange={(e) => {
                                setEmail(e.target.value);
                                setError('');
                            }}
                        />
                    </div>
                    <div className="field">
                        <label htmlFor="login-password">Password</label>
                        <input
                            id="login-password"
                            type="password"
                            autoComplete="current-password"
                            required
                            className="input"
                            value={password}
                            onChange={(e) => {
                                setPassword(e.target.value);
                                setError('');
                            }}
                        />
                    </div>
                    {error && (
                        <div className={style.error} role="alert">
                            <i className="ph ph-warning-circle" aria-hidden="true"/>
                            <span>{error}</span>
                        </div>
                    )}
                    <button
                        type="submit"
                        disabled={loading}
                        className={`btn btn-primary btn-block ${style.submitBtn}`}
                    >
                        {loading ? 'Signing in…' : 'Login'}
                    </button>
                    <button
                        type="button"
                        onClick={() => navigate('/')}
                        className={`btn btn-ghost ${style.backBtn}`}
                    >
                        <i className="ph ph-arrow-left" aria-hidden="true"/>Back
                    </button>
                </form>
            </main>
        </div>
    );
};

export default Login;
