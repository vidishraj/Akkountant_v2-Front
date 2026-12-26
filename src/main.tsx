import {createRoot} from "react-dom/client";
// Nocturne primitives — MUST come before any other stylesheet so :root tokens
// are available before anything reads them (ak-abic, FE-0). nocturne.css is
// byte-identical to the upstream `_ds/nocturne-*/styles.css` so a design-
// system refresh is a straight recopy. nocturne-root.css adds the `.nocturne`
// wrapper class that re-applies the body-level base at a scoped selector so
// the legacy `.layout` ancestor doesn't mask Nocturne's dark ground.
import "./styles/nocturne.css";
import "./styles/nocturne-root.css";
// Phosphor icon fonts — classes `ph ph-<name>` / `ph-fill ph-<name>`. Both
// regular and fill weights are imported so Nocturne markup copied verbatim
// from the .dc.html artifacts renders without per-screen extras.
import "@phosphor-icons/web/regular";
import "@phosphor-icons/web/fill";
import "./index.css";
// ak-9d0l (mobile S-A): phone/touch baseline overrides; after index.css so
// they win over the legacy Vite defaults.
import "./styles/mobile-baseline.css";
import App from "./App.tsx";
import {AuthProvider} from "./contexts/AuthContext.tsx";
import {LoadingProvider} from "./contexts/LoadingContext.tsx";
import {UserProvider} from "./contexts/GlobalContext.tsx";

import {BrowserRouter as Router} from "react-router-dom";
import {FilterProvider} from "./contexts/FilterContext.tsx";
import {FileFilterProvider} from "./contexts/FileFilterContext.tsx";
import Header from "./components/Header/Header.tsx";
import {MSNProvider} from "./contexts/MSNContext.tsx";
import {MessageProvider} from "./contexts/MessageContext.tsx";
import {AgentChatBridgeProvider} from "./contexts/AgentChatBridgeContext.tsx";
import MainAssistant from "./components/AgentChat/MainAssistant.tsx";
import PushBridge from "./components/Push/PushBridge.tsx";
import AppResume from "./components/AppResume/AppResume.tsx";
import {WealthDigestProvider} from "./contexts/WealthDigestContext.tsx";
import {KiteProvider} from "./contexts/KiteContext.tsx";
import {PrivacyProvider} from "./contexts/PrivacyContext.tsx";
import RouteFocus, {MAIN_CONTENT_ID} from "./components/RouteFocus/RouteFocus.tsx";
import {guardedReload, installChunkReload} from "./utils/chunkReload.ts";
import {installConnectivityListeners} from "./utils/connectivity.ts";
import ConnectivityBanner from "./components/ConnectivityBanner/ConnectivityBanner.tsx";
import {clearLegacyOAuthKeysFromBrowser} from "./utils/legacyStorage.ts";

// ak-glom (M5): reload once when a lazy chunk from an older deploy is gone.
// ak-eivx: ...but never while offline / unreachable (reloads on reconnect).
installChunkReload();
installConnectivityListeners(guardedReload);
// ak-n18d: drop the old browser-side Google OAuth config (incl. the client secret).
clearLegacyOAuthKeysFromBrowser();
import NotificationMessage from "./components/NotificationBanner/NotificationBanner.tsx";
import ErrorBoundary from "./components/ErrorBoundary.tsx";
import SessionExpiredDialog from "./components/SessionExpiredDialog/SessionExpiredDialog.tsx";
import TapTipLayer from "./components/TapTip/TapTipLayer.tsx";

// fkqi F49: opt into the v7 behaviour now (silences the two future-flag
// warnings on every page). The only splat route is NotFound, with no
// relative links, so v7_relativeSplatPath changes nothing here.
const ROUTER_FUTURE = {v7_startTransition: true, v7_relativeSplatPath: true} as const;

createRoot(document.getElementById("root")!).render(
    <Router future={ROUTER_FUTURE}>
        <AgentChatBridgeProvider>
        <MessageProvider>
            <LoadingProvider>
                <AuthProvider>
                    <UserProvider>
                        <FilterProvider>
                            <FileFilterProvider>
                                <MSNProvider>
                                    <KiteProvider>
                                        <WealthDigestProvider>
                                        <PrivacyProvider>
                                        <NotificationMessage>
                                        <div className="layout">
                                            {/* ak-glom a11y: skip link + focus/announce on route change. */}
                                            <a className="skip-link" href={`#${MAIN_CONTENT_ID}`}>Skip to content</a>
                                            <RouteFocus/>
                                            <div className="header"><Header/></div>
                                            <div className="content">
                                                {/* ak-eivx: one app-wide offline / can't-reach notice. */}
                                                <ConnectivityBanner/>
                                                <ErrorBoundary>
                                                    {/* Nocturne root wrapper (FE-0): background + text
                                                        defaults flip to Nocturne tokens for the App
                                                        subtree. Header/footer keep the legacy chrome
                                                        until FE-1 moves them under this wrapper. */}
                                                    <div className="nocturne" id={MAIN_CONTENT_ID} tabIndex={-1}>
                                                        <App/>
                                                        {/* ak-8yzz: the app-wide main Assistant drawer. */}
                                                        <MainAssistant/>
                                                        {/* ak-w1o4: notification taps + push re-registration. */}
                                                        <PushBridge/>
                                                        {/* ak-84mp: refetch on resume + "Update ready" prompt. */}
                                                        <AppResume/>
                                                        {/* ak-p612: app-wide re-auth prompt. */}
                                                        <SessionExpiredDialog/>
                                                        {/* ak-xhhw: tap equivalent for hover-only info. */}
                                                        <TapTipLayer/>
                                                    </div>
                                                </ErrorBoundary>
                                                {/* ak-c2f9 (A12): footer in the page flow at the end of
                                                    the content (design), not pinned over the viewport. */}
                                                <footer className="footer">© {new Date().getFullYear()} Akkountant</footer>
                                            </div>
                                        </div>
                                    </NotificationMessage>
                                        </PrivacyProvider>
                                    </WealthDigestProvider>
                                    </KiteProvider>
                                </MSNProvider>
                            </FileFilterProvider>
                        </FilterProvider>
                    </UserProvider>
                </AuthProvider>
            </LoadingProvider>
        </MessageProvider>
        </AgentChatBridgeProvider>
    </Router>
);
