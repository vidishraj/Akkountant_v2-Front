import {useEffect} from "react";
import {useNavigate} from "react-router-dom";
import {useAuth} from "../../contexts/AuthContext";
import {forgetPushHere, pushApisAvailable, resyncPushHere, storedDeviceId} from "../../services/pushService";
import {safeAppPath} from "../../utils/push";

/**
 * ak-w1o4 (push S-E): the app side of public/sw.js. Renders nothing.
 * - "akk-navigate": a notification was tapped while the app is open →
 *   route in place (same-origin allow-listed paths only).
 * - "akk-push-resync": the browser rotated the push subscription →
 *   re-register this device. Also runs once per sign-in.
 * Only touches the service worker when push was turned on here.
 */
const PushBridge = () => {
    const navigate = useNavigate();
    const {currentUser, loading} = useAuth();
    const signedIn = currentUser != null;

    // Review m1: signed out by any route (expired session, another tab) →
    // stop pushes here too. The Header's Sign out already removed the server
    // row; without a session only the browser side can be undone.
    useEffect(() => {
        if (loading || signedIn || storedDeviceId() === null) return;
        void forgetPushHere({server: false}).catch(() => undefined);
    }, [loading, signedIn]);

    useEffect(() => {
        if (!signedIn || !pushApisAvailable()) return;
        const onMessage = (e: MessageEvent) => {
            const d = e.data as {type?: unknown; url?: unknown} | null;
            if (!d || typeof d !== "object") return;
            if (d.type === "akk-navigate") navigate(safeAppPath(d.url, window.location.origin));
            else if (d.type === "akk-push-resync") void resyncPushHere().catch(() => undefined);
        };
        navigator.serviceWorker.addEventListener("message", onMessage);
        navigator.serviceWorker.startMessages?.();
        if (storedDeviceId() !== null) void resyncPushHere().catch(() => undefined);
        return () => navigator.serviceWorker.removeEventListener("message", onMessage);
    }, [signedIn, navigate]);

    return null;
};

export default PushBridge;
