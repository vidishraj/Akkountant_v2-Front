import './App.css'
import Login from "./pages/Login.tsx";
import {Route, Routes} from 'react-router-dom';
import {setupAxiosInterceptors} from "./services/AxiosConfig.tsx";
import PrivateRoute from "./utils/PrivateRoute.tsx";

import {useLoading} from "./contexts/LoadingContext.tsx";
import {getAuth, onAuthStateChanged} from "firebase/auth";
import {lazy, Suspense, useEffect} from "react";
import {generateKiteSession} from "./services/investmentService.ts";
import {useMessage} from "./contexts/MessageContext.tsx";
import {useKite} from "./contexts/KiteContext.tsx";
import {useNavigate} from "react-router-dom";
import Hero from './pages/Hero/Hero.tsx';
import NotFound from "./pages/NotFound/NotFound.tsx";
import AppLoading from "./components/AppLoading/AppLoading.tsx";
import {useAmountsHidden} from "./contexts/PrivacyContext.tsx";
import {alreadyUsedOutcome, parseOAuthReturn} from "./utils/oauthReturn.ts";
import {getGoogleConnection} from "./services/googleAuthService.ts";

// ak-glom: every signed-in page is its own chunk (the main bundle was 3.1 MB
// because all pages, pdf-lib, the signer and the chat drawer shipped up
// front). The public Hero / Login / NotFound stay in the entry chunk.
const Home = lazy(() => import("./pages/Home/Home.tsx"));
const Transactions = lazy(() => import("./pages/Transactions/Transactions.tsx"));
const Investments = lazy(() => import("./pages/Investments/Investments.tsx"));
const InvestmentsLanding = lazy(() => import("./pages/Investments/InvestmentsLanding.tsx"));
const InvestmentDetail = lazy(() => import("./pages/Investments/InvestmentDetail.tsx"));
const Freelance = lazy(() => import("./pages/Freelance/Freelance.tsx"));
const Files = lazy(() => import("./pages/Files/Files.tsx"));
const WealthDigest = lazy(() => import("./pages/WealthDigest/WealthDigest.tsx"));
const Backups = lazy(() => import("./pages/Backups/Backups.tsx"));

function App() {
    // ak-glom (review M1): subscribe so a Hide-amounts toggle re-renders the
    // routed page tree IN PLACE (state, forms and the assistant are kept).
    useAmountsHidden();

    setupAxiosInterceptors();
    const {loading, setLoading} = useLoading();
    const {setPayload} = useMessage();
    // ak-u60: KiteContext dispatch is reached from here so the OAuth
    // callback can CLEAR_RECONNECT immediately on handshake success —
    // otherwise the header pill stays visible until the next organic
    // Kite op (fetchHoldings/sync via context) succeeds.
    const {dispatch: kiteDispatch, refreshStatus: refreshKiteStatus, checkConnected: checkKiteConnected} = useKite();
    const navigate = useNavigate();
    const auth = getAuth();

    useEffect(() => {
        // Listen for authentication state changes
        const unsubscribe = onAuthStateChanged(auth, (user) => {
            if (user) {
            } else {
            }
            setLoading(false);
        });

        // Cleanup the listener on unmount
        return () => unsubscribe();
    }, [auth, setLoading]);

    // ak-n18d: the server-side OAuth callback (normal tab) returns with
    // ?kite=connected|error or ?google=connected|error (&reason, &purpose).
    // Toast the outcome, then drop the params without adding a history entry.
    useEffect(() => {
        const ret = parseOAuthReturn(window.location.search);
        if (!ret) return;
        if (ret.reason === 'already_used') {
            // BE ak-n18d r2: a repeated callback; the first one may have
            // connected. Ask the server before showing anything.
            const check: Promise<boolean | null> = ret.provider === 'kite'
                ? checkKiteConnected()
                : ret.purpose
                    ? getGoogleConnection(ret.purpose).then((st) => st.connected)
                    : Promise.resolve(null);
            void check
                .catch(() => null)
                .then((connected) => {
                    const out = alreadyUsedOutcome(ret, connected);
                    setPayload({type: out.ok ? 'success' : 'error', message: out.message});
                });
        } else {
            setPayload({type: ret.ok ? 'success' : 'error', message: ret.message});
            if (ret.provider === 'kite' && ret.ok) {
                kiteDispatch({type: 'CLEAR_RECONNECT'});
                void refreshKiteStatus(true);
            }
        }
        navigate({pathname: window.location.pathname, search: ret.search, hash: window.location.hash}, {replace: true});
        // Once, on the landing.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    // Legacy Kite return (?request_token), kept until the Kite console's
    // redirect URL is switched to the server callback (ak-n18d).
    useEffect(() => {
        const handleKiteCallback = async () => {
            const urlParams = new URLSearchParams(window.location.search);
            const requestToken = urlParams.get('request_token');
            const status = urlParams.get('status');
            
            if (requestToken && status === 'success') {
                try {
                    setLoading(true);
                    
                    // Generate session with request token
                    const sessionResponse = await generateKiteSession(requestToken);
                    
                    setPayload({
                        type: 'success',
                        message: `Kite authentication successful! Welcome ${sessionResponse.user_name}`
                    });

                    // ak-52lq: no automatic holdings sync on login (it used to
                    // overwrite lots, ak-ms4l C2). Syncing is preview → apply
                    // from the Stocks page / Investments card.

                    // ak-u60: handshake succeeded — flip the reconnect
                    // pill off in the same tick so the user sees the
                    // state resolve immediately. KiteContext's
                    // CLEAR_RECONNECT also re-authenticates so the rest
                    // of the app's isAuthenticated-gated UI follows.
                    kiteDispatch({type: 'CLEAR_RECONNECT'});

                    // Clean up URL and redirect to investments
                    window.history.replaceState({}, document.title, window.location.pathname);
                    navigate('/investments');
                    
                } catch (error) {
                    // fkqi F42: the one-time request_token must not stay in
                    // the address bar (or history) after a failed exchange.
                    window.history.replaceState({}, document.title, window.location.pathname);
                    console.error('Error processing Kite callback:', error);
                    setPayload({
                        type: 'error',
                        message: 'Failed to authenticate with Kite. Please try again.'
                    });
                } finally {
                    setLoading(false);
                }
            } else if (status === 'error') {
                setPayload({
                    type: 'error',
                    message: 'Kite authentication failed'
                });
                // Clean up URL
                window.history.replaceState({}, document.title, window.location.pathname);
            }
        };

        handleKiteCallback();
    }, [navigate, setLoading, setPayload, kiteDispatch]);

    // ak-063w: render the loader OUTSIDE <Routes> — a text child inside
    // <Routes> is ignored by React Router, so the old "Loading....." never
    // showed (the page was blank while auth resolved).
    if (loading) return <AppLoading/>;

    return (
        <Suspense fallback={<AppLoading/>}>
        <Routes>
            {
                <>
                    <Route path="/" element={<Hero />} />
                    <Route path="/login" element={<Login/>}/>
                    <Route path="/home" element={<PrivateRoute><Home/></PrivateRoute>}/>
                    <Route path="/transactions" element={<PrivateRoute><Transactions/></PrivateRoute>}/>
                    <Route path="/investments" element={<PrivateRoute><Investments/></PrivateRoute>}>
                        <Route index element={<InvestmentsLanding/>}/>
                        <Route path=":asset" element={<InvestmentDetail/>}/>
                    </Route>
                    <Route path="/freelance" element={<PrivateRoute><Freelance/></PrivateRoute>}/>
                    <Route path="/files" element={<PrivateRoute><Files/></PrivateRoute>}/>
                    <Route path="/wealth-digest" element={<PrivateRoute><WealthDigest/></PrivateRoute>}/>
                    <Route path="/backups" element={<PrivateRoute><Backups/></PrivateRoute>}/>
                    {/* ak-063w: catch-all 404 (there was none). */}
                    <Route path="*" element={<NotFound/>}/>
                </>
            }
        </Routes>
        </Suspense>
    )
}

export default App;
