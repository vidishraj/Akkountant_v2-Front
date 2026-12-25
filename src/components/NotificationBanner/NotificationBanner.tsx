import React, {useCallback, useEffect, useRef, useState} from "react";
import {useMessage} from "../../contexts/MessageContext.tsx";
import styles from "./NotificationBanner.module.scss";
import {suppressNetworkToast} from "../../utils/connectivity.ts";
import {addLabel, loadFailureMessage} from "../../utils/loadFailureToast.ts";

/**
 * ak-7n5n: global toast per the design (every *.dc.html: a bottom-left
 * surface toast with a status icon; Files.dc.html adds an optional Undo).
 * Replaces react-toastify (top-right, raw hex).
 *
 * API unchanged for the ~190 call sites: `setPayload({type, message})`.
 * New and optional: `onUndo` / `undoLabel` render an Undo button.
 *
 * Timing follows the design (2.6 s), longer for things the user must read
 * or act on: errors / warnings / undo-able toasts stay 5 s, and any toast
 * pauses while hovered or focused. Up to 3 stack (newest at the bottom) so
 * a burst of messages doesn't swallow an error.
 */

type Tone = "success" | "error" | "warning" | "info";

interface ToastItem {
    id: number;
    tone: Tone;
    message: string;
    onUndo?: () => void;
    undoLabel: string;
    group?: string;
    groupLabels?: string[];
    /** Bumped when a same-group toast merges in; restarts the timer. */
    bump?: number;
}

const MAX_VISIBLE = 3;
const SHORT_MS = 2600;
const LONG_MS = 5000;

const ICON: Record<Tone, string> = {
    success: "ph-fill ph-check-circle",
    error: "ph-fill ph-warning-circle",
    warning: "ph-fill ph-warning",
    info: "ph-fill ph-info",
};

const toneOf = (type: string): Tone =>
    type === "success" || type === "error" || type === "warning" ? type : "info";

const Toast: React.FC<{item: ToastItem; onDone: (id: number) => void}> = ({item, onDone}) => {
    const [paused, setPaused] = useState(false);
    const fullMs = item.tone === "error" || item.tone === "warning" || item.onUndo ? LONG_MS : SHORT_MS;
    const remaining = useRef(fullMs);
    const startedAt = useRef(0);
    const seenBump = useRef(item.bump ?? 0);

    useEffect(() => {
        // ak-woby review n2: a merged-in failure gets the full read time again.
        if ((item.bump ?? 0) !== seenBump.current) {
            seenBump.current = item.bump ?? 0;
            remaining.current = fullMs;
        }
        if (paused) return;
        startedAt.current = Date.now();
        const t = window.setTimeout(() => onDone(item.id), remaining.current);
        return () => {
            window.clearTimeout(t);
            remaining.current = Math.max(800, remaining.current - (Date.now() - startedAt.current));
        };
    }, [paused, item.id, item.bump, fullMs, onDone]);

    const urgent = item.tone === "error";
    return (
        <div
            className={`${styles.toast} ${styles[item.tone]}`}
            role={urgent ? "alert" : "status"}
            aria-live={urgent ? "assertive" : "polite"}
            onMouseEnter={() => setPaused(true)}
            onMouseLeave={() => setPaused(false)}
            onFocus={() => setPaused(true)}
            onBlur={() => setPaused(false)}
        >
            <i className={`${ICON[item.tone]} ${styles.icon}`} aria-hidden="true"/>
            <span className={styles.message}>{item.message}</span>
            {item.onUndo && (
                <button
                    type="button"
                    className={`btn btn-ghost ${styles.undo}`}
                    onClick={() => {
                        item.onUndo?.();
                        onDone(item.id);
                    }}
                >
                    {item.undoLabel}
                </button>
            )}
            {(urgent || item.tone === "warning") && (
                <button
                    type="button"
                    className={`btn btn-icon ${styles.close}`}
                    aria-label="Dismiss"
                    onClick={() => onDone(item.id)}
                >
                    <i className="ph ph-x" aria-hidden="true"/>
                </button>
            )}
        </div>
    );
};

const NotificationMessage: React.FC<{children?: React.ReactNode}> = ({children}) => {
    const {payload} = useMessage();
    const [items, setItems] = useState<ToastItem[]>([]);
    const nextId = useRef(1);

    // Same trigger as before: every new payload object with a message.
    useEffect(() => {
        if (!payload || !payload.message) return;
        // ak-eivx (cgxj b3 P1-3): an error/warning right after a network
        // failure is a symptom; the connectivity banner already says so.
        if (suppressNetworkToast(toneOf(payload.type))) return;
        const tone = toneOf(payload.type);
        const {group, groupLabel} = payload;
        setItems((prev) => {
            // ak-woby (yr1w G3): merge into a visible toast of the same group.
            const same = group && groupLabel ? prev.find((t) => t.group === group && t.tone === tone) : undefined;
            if (same && groupLabel) {
                const groupLabels = addLabel(same.groupLabels ?? [], groupLabel);
                return prev.map((t) => (t.id === same.id ? {...t, groupLabels, message: loadFailureMessage(groupLabels), bump: (t.bump ?? 0) + 1} : t));
            }
            const groupLabels = group && groupLabel ? [groupLabel] : undefined;
            const item: ToastItem = {
                id: nextId.current++,
                tone,
                message: groupLabels ? loadFailureMessage(groupLabels) : payload.message,
                onUndo: payload.onUndo,
                undoLabel: payload.undoLabel || "Undo",
                group,
                groupLabels,
            };
            // Two loads failing together used to stack the same error twice; a
            // toast already on screen with the same text isn't repeated.
            if (!item.onUndo && prev.some((t) => t.tone === item.tone && t.message === item.message)) return prev;
            return [...prev, item].slice(-MAX_VISIBLE);
        });
    }, [payload]);

    const remove = useCallback((id: number) => setItems((prev) => prev.filter((t) => t.id !== id)), []);

    return (
        <>
            {children}
            <div className={styles.region} aria-label="Notifications">
                {items.map((item) => (
                    <Toast key={item.id} item={item} onDone={remove}/>
                ))}
            </div>
        </>
    );
};

export default NotificationMessage;
