import {useEffect, useRef} from "react";

/**
 * ak-t2ps (ak-yr1w #8): run `load` once per change. It runs on mount, again
 * whenever `load` (its captured filters) or `trigger` changes, and again when
 * the tab becomes active. Two effects (one on the filters, one on isActive)
 * used to both fire on mount and on every filter change while the tab was
 * active: two requests, and two identical error toasts when the server failed.
 */
export function useLoadWhenActive(load: () => unknown, isActive: boolean | undefined, trigger?: unknown): void {
    const last = useRef<{load: () => unknown; trigger: unknown; active: boolean} | null>(null);
    useEffect(() => {
        const next = {load, trigger, active: isActive !== false};
        const run = shouldLoad(last.current, next);
        last.current = next;
        if (run) void load();
    }, [load, trigger, isActive]);
}

/** Pure form of the decision above, for the checks. */
export function shouldLoad(
    prev: {load: unknown; trigger: unknown; active: boolean} | null,
    next: {load: unknown; trigger: unknown; active: boolean},
): boolean {
    return !prev || prev.load !== next.load || prev.trigger !== next.trigger || (next.active && !prev.active);
}
