import {useEffect, useRef} from "react";
import {APP_RESUME_EVENT, ResumeDetail} from "../utils/appResume.ts";

/**
 * ak-84mp: run `refresh` when the app comes back after a long hide (or the
 * 06:00 IST Kite reset passed meanwhile). components/AppResume fires the
 * event; the latest `refresh` is always used.
 */
export function useAppResume(refresh: (detail: ResumeDetail) => void): void {
    const latest = useRef(refresh);
    useEffect(() => {
        latest.current = refresh;
    }, [refresh]);
    useEffect(() => {
        const onResume = (e: Event) => {
            const detail = (e as CustomEvent<ResumeDetail>).detail;
            latest.current(detail ?? {hiddenMs: 0, kiteReset: false});
        };
        window.addEventListener(APP_RESUME_EVENT, onResume);
        return () => window.removeEventListener(APP_RESUME_EVENT, onResume);
    }, []);
}
