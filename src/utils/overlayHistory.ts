/**
 * ak-n18d: the phone back button (and browser Back) closes the top drawer or
 * dialog instead of leaving the page.
 *
 * Each open overlay owns one history entry, marked in history.state with
 * {akOverlay: id, akOverlayDepth: n}. The rest of the state (React Router's
 * usr/key/idx) is kept, so the router sees the same location.
 *
 * - push(id, onPop, group?): adds an entry when an overlay opens. The entry on
 *   top is reused with replaceState instead when it belongs to an overlay that
 *   closed in the same tick, or to a still-open overlay of the same group
 *   (the assistant drawers: opening one closes the other a render later).
 * - release(id): the overlay was closed from the UI. Its entry is popped with
 *   history.back(), deferred one tick so a handover can claim it. Nothing is
 *   popped when something else is on top (e.g. a route change from inside the
 *   overlay); that stale entry is stepped over on the next Back.
 * - onPopState(): Back was pressed. Every overlay deeper than the new entry is
 *   closed, innermost first.
 */

export interface HistoryLike {
    readonly state: unknown;
    pushState(data: unknown, unused: string): void;
    replaceState(data: unknown, unused: string): void;
    back(): void;
}

interface OverlayState {
    akOverlay?: string;
    akOverlayDepth?: number;
    [k: string]: unknown;
}

interface Entry {
    depth: number;
    onPop: () => void;
    group?: string;
}

export interface OverlayHistory {
    push(id: string, onPop: () => void, group?: string): void;
    release(id: string): void;
    onPopState(): void;
    isOpen(id: string): boolean;
}

function readState(h: HistoryLike): OverlayState {
    const s = h.state;
    return s && typeof s === "object" ? (s as OverlayState) : {};
}

export function createOverlayHistory(h: HistoryLike, defer: (fn: () => void) => void): OverlayHistory {
    const open = new Map<string, Entry>();
    const closing = new Set<string>();
    let ownBacks = 0;

    const topId = () => {
        const id = readState(h).akOverlay;
        return typeof id === "string" ? id : undefined;
    };
    const topDepth = () => {
        const d = readState(h).akOverlayDepth;
        return typeof d === "number" && Number.isFinite(d) && d > 0 ? d : 0;
    };

    // A reload with an overlay entry on top: nothing owns it any more.
    if (topId() !== undefined) {
        const rest = {...readState(h)};
        delete rest.akOverlay;
        delete rest.akOverlayDepth;
        h.replaceState(rest, "");
    }

    return {
        push(id, onPop, group) {
            if (open.has(id)) return;
            const current = topId();
            const owner = current === undefined ? undefined : open.get(current);
            const sameGroup = group !== undefined && owner !== undefined && owner.group === group;
            if (current !== undefined && (closing.has(current) || sameGroup)) {
                // Take over the top entry; the previous owner's later release is a no-op.
                closing.delete(current);
                open.delete(current);
                const depth = topDepth();
                h.replaceState({...readState(h), akOverlay: id, akOverlayDepth: depth}, "");
                open.set(id, {depth, onPop, group});
                return;
            }
            const depth = topDepth() + 1;
            h.pushState({...readState(h), akOverlay: id, akOverlayDepth: depth}, "");
            open.set(id, {depth, onPop, group});
        },

        release(id) {
            if (!open.delete(id)) return;
            if (topId() !== id) return;
            closing.add(id);
            defer(() => {
                if (!closing.delete(id)) return; // claimed by a handover
                if (topId() === id) {
                    ownBacks += 1;
                    h.back();
                }
            });
        },

        onPopState() {
            const depth = topDepth();
            const popped = [...open.entries()]
                .filter(([, e]) => e.depth > depth)
                .sort((a, b) => b[1].depth - a[1].depth);
            for (const [id, e] of popped) {
                open.delete(id);
                e.onPop();
            }
            if (ownBacks > 0) {
                ownBacks -= 1;
                return;
            }
            const id = topId();
            if (popped.length === 0 && id !== undefined && !open.has(id) && !closing.has(id)) {
                ownBacks += 1;
                h.back();
            }
        },

        isOpen(id) {
            return open.has(id);
        },
    };
}

let shared: OverlayHistory | null = null;

/** The app-wide instance, wired to window.history on first use. */
export function overlayHistory(): OverlayHistory {
    if (shared) return shared;
    const instance = createOverlayHistory(window.history, (fn) => window.setTimeout(fn, 0));
    window.addEventListener("popstate", () => instance.onPopState());
    shared = instance;
    return instance;
}
