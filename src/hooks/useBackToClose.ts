import {useEffect, useId, useRef} from "react";
import {overlayHistory} from "../utils/overlayHistory.ts";

/**
 * ak-n18d: while `open`, the phone back button (or browser Back) calls
 * `onClose` instead of leaving the page. Closing from the UI removes the
 * history entry again. Pass enabled=false for non-modal surfaces (the docked
 * assistant drawer at wide widths) so they never touch history. Overlays that
 * replace each other (the assistant drawers) share a `group`, so the one
 * opening takes over the other's history entry instead of stacking on it.
 */
export function useBackToClose(
    open: boolean,
    onClose: (() => void) | undefined,
    enabled = true,
    group?: string,
): void {
    const id = useId();
    const onCloseRef = useRef(onClose);
    useEffect(() => {
        onCloseRef.current = onClose;
    }, [onClose]);

    const active = open && enabled && onClose !== undefined;
    useEffect(() => {
        if (!active) return;
        const overlays = overlayHistory();
        overlays.push(id, () => onCloseRef.current?.(), group);
        return () => overlays.release(id);
    }, [active, id, group]);
}

export default useBackToClose;
