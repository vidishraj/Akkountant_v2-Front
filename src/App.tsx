import './App.css'
import Login from "./pages/Login.tsx";
import {Route, Routes} from 'react-router-dom';
import {setupAxiosInterceptors} from "./services/AxiosConfig.tsx";
import Home from "./pages/Home/Home.tsx";
import Transactions from "./pages/Transactions/Transactions.tsx";
import PrivateRoute from "./utils/PrivateRoute.tsx";
import Investments from './pages/Investments/Investments.tsx';
import InvestmentsLanding from './pages/Investments/InvestmentsLanding.tsx';
import InvestmentDetail from './pages/Investments/InvestmentDetail.tsx';
import Freelance from './pages/Freelance/Freelance.tsx';
import Files from './pages/Files/Files.tsx';
import WealthDigest from './pages/WealthDigest/WealthDigest.tsx';

import {useLoading} from "./contexts/LoadingContext.tsx";
import {getAuth, onAuthStateChanged} from "firebase/auth";
import {useEffect} from "react";
import {generateKiteSession, syncKiteHoldings} from "./services/investmentService.ts";
import {useMessage} from "./contexts/MessageContext.tsx";
import {useKite} from "./contexts/KiteContext.tsx";
import {useNavigate} from "react-router-dom";
import Hero from './pages/Hero/Hero.tsx';
import NotFound from "./pages/NotFound/NotFound.tsx";
import AppLoading from "./components/AppLoading/AppLoading.tsx";

function App() {

    setupAxiosInterceptors();
    const {loading, setLoading} = useLoading();
    const {setPayload} = useMessage();
    // ak-u60: KiteContext dispatch is reached from here so the OAuth
    // callback can CLEAR_RECONNECT immediately on handshake success —
    // otherwise the header pill stays visible until the next organic
    // Kite op (fetchHoldings/sync via context) succeeds.
    const {dispatch: kiteDispatch} = useKite();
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

    // Handle Kite callback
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

                    // Sync holdings
                    await syncKiteHoldings();

                    setPayload({
                        type: 'success',
                        message: 'Holdings synced successfully!'
                    });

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
                    {/* ak-063w: catch-all 404 (there was none). */}
                    <Route path="*" element={<NotFound/>}/>
                </>
            }
        </Routes>
    )
}

export default App;
