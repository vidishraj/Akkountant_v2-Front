import {useCallback, useEffect, useRef, useState} from "react";
import {useAuth} from "../../contexts/AuthContext";
import {
    APP_RESUME_EVENT,
    entryFromHtml,
    entryName,
    isNewBuild,
    resumeDetail,
    VERSION_POLL_MS,
} from "../../utils/appResume.ts";
import {applyUpdate, checkWorkerUpdate, registerAppWorker} from "../../utils/swUpdate.ts";
import styles from "./AppResume.module.scss";

/** The entry chunk this page booted from (null on the dev server). */
function runningEntry(): string | null {
    const scripts = document.querySelectorAll<HTMLScriptElement>('script[type="module"][src]');
    for (const s of Array.from(scripts)) {
        const name = entryName(s.getAttribute("src"));
        if (name) return name;
    }
    return null;
}

/**
 * ak-84mp (ak-cgxj b3 P2-1/2/3). Renders only the "Update ready" bar.
 * - Back from a long hide (or past 06:00 IST): fires APP_RESUME_EVENT so the
 *   mounted page and KiteContext refetch (hooks/useAppResume).
 * - On that resume, and every VERSION_POLL_MS while visible: fetches
 *   index.html uncached and compares its entry chunk with the running one.
 *   A different one offers Reload. Never reloads by itself: a half-filled
 *   form or an assistant reply in progress stays until the user chooses.
 * - ak-kw2c: registers the app-shell service worker; Reload first hands over
 *   to a waiting worker (utils/swUpdate), so the new code and its cache
 *   arrive together.
 */
const AppResume = () => {
    const {currentUser} = useAuth();
    const signedIn = currentUser != null;
    const signedInRef = useRef(signedIn);
    useEffect(() => {
        signedInRef.current = signedIn;
    }, [signedIn]);

    const [deployed, setDeployed] = useState<string | null>(null);
    const [dismissed, setDismissed] = useState<string | null>(null);
    const checking = useRef(false);

    const checkVersion = useCallback(async () => {
        const running = runningEntry();
        if (!running || checking.current) return;
        checking.current = true;
        try {
            const res = await fetch(import.meta.env.BASE_URL || "/", {
                cache: "no-store",
                credentials: "same-origin",
                headers: {Accept: "text/html"},
            });
            if (!res.ok) return;
            const next = entryFromHtml(await res.text());
            if (isNewBuild(running, next)) setDeployed(next);
        } catch {
            // Offline / blocked: try again on the next resume or poll.
        } finally {
            checking.current = false;
        }
    }, []);

    // ak-kw2c: the app-shell worker (offline cold launch), production only.
    useEffect(() => {
        registerAppWorker();
    }, []);

    useEffect(() => {
        let hiddenAt: number | null = document.hidden ? Date.now() : null;
        const onVisibility = () => {
            if (document.hidden) {
                hiddenAt = Date.now();
                return;
            }
            const detail = resumeDetail(hiddenAt, Date.now());
            hiddenAt = null;
            if (!detail) return;
            if (signedInRef.current) window.dispatchEvent(new CustomEvent(APP_RESUME_EVENT, {detail}));
            void checkVersion();
            checkWorkerUpdate();
        };
        document.addEventListener("visibilitychange", onVisibility);
        const poll = window.setInterval(() => {
            if (!document.hidden) void checkVersion();
        }, VERSION_POLL_MS);
        return () => {
            document.removeEventListener("visibilitychange", onVisibility);
            window.clearInterval(poll);
        };
    }, [checkVersion]);

    if (!deployed || dismissed === deployed) return null;
    return (
        <div className={styles.bar} role="status" aria-live="polite">
            <span className={styles.text}>
                <i className="ph ph-arrow-clockwise" aria-hidden="true"/>
                Update ready
            </span>
            <button type="button" className="btn btn-primary" onClick={() => void applyUpdate()}>
                Reload
            </button>
            <button
                type="button"
                className={`btn btn-ghost btn-icon ${styles.close}`}
                aria-label="Not now"
                onClick={() => setDismissed(deployed)}
            >
                <i className="ph ph-x" aria-hidden="true"/>
            </button>
        </div>
    );
};

export default AppResume;
