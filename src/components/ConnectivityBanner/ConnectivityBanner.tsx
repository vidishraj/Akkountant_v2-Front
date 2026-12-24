import React, {useEffect, useRef, useState} from "react";
import {checkConnectivity, getConnectivity, subscribeConnectivity, type ConnState} from "../../utils/connectivity.ts";
import {guardedReload} from "../../utils/chunkReload.ts";
import styles from "./ConnectivityBanner.module.scss";

/**
 * ak-eivx (cgxj b3 P1-2 / P1-3): the ONE app-wide connectivity notice.
 * Replaces the 2-4 stacked per-page "Error fetching ..." toasts (those are
 * dropped while this shows, see NotificationBanner) and is where an offline
 * chunk failure lands instead of a reload into the browser's error page.
 *
 * - offline     → "You're offline" · Retry
 * - unreachable → "Can't reach Akkountant" · Retry
 * - back online with a reload pending (the guard refused an auto-reload)
 *               → "Back online" · Reload page
 * While down it re-checks every 20 s (visible tab only), so it clears itself.
 */

export const RECHECK_MS = 20_000;

const useConnectivity = (): ConnState => {
    const [s, setS] = useState<ConnState>(getConnectivity);
    useEffect(() => {
        setS(getConnectivity());
        return subscribeConnectivity(setS);
    }, []);
    return s;
};

const ConnectivityBanner: React.FC = () => {
    const s = useConnectivity();
    const [checking, setChecking] = useState(false);
    const busy = useRef(false);
    const down = s.status !== "online";

    const retry = async () => {
        if (busy.current) return;
        busy.current = true;
        setChecking(true);
        try {
            await checkConnectivity(guardedReload);
        } finally {
            busy.current = false;
            setChecking(false);
        }
    };

    useEffect(() => {
        if (!down) return;
        const t = window.setInterval(() => {
            if (document.visibilityState === "visible" && !busy.current) void checkConnectivity(guardedReload);
        }, RECHECK_MS);
        return () => window.clearInterval(t);
    }, [down]);

    if (!down && !s.pendingReload) return null;

    if (!down) {
        return (
            <div className={`${styles.banner} ${styles.ok}`} role="status" aria-live="polite">
                <i className="ph ph-wifi-high" aria-hidden="true"/>
                <span className={styles.text}>Back online. Reload to finish loading this page.</span>
                <button type="button" className="btn btn-secondary" onClick={() => window.location.reload()}>
                    Reload page
                </button>
            </div>
        );
    }

    const offline = s.status === "offline";
    return (
        <div className={styles.banner} role="status" aria-live="polite">
            <i className={offline ? "ph ph-wifi-slash" : "ph ph-cloud-slash"} aria-hidden="true"/>
            <span className={styles.text}>
                <strong>{offline ? "You're offline." : "Can't reach Akkountant."}</strong>{" "}
                {offline
                    ? "Showing what's already loaded; changes won't save until you're back."
                    : "The server isn't answering; what's on screen may be out of date."}
            </span>
            <button type="button" className="btn btn-secondary" onClick={retry} disabled={checking}>
                {checking ? "Checking…" : "Retry"}
            </button>
        </div>
    );
};

export default ConnectivityBanner;
