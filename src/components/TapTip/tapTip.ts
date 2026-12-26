// ak-xhhw (cgxj P3-B B1): info that lived only in `title=` (hover) had no tap
// equivalent on phones. Elements marked `data-tap-tip` show that text in a
// bubble when tapped on a touch screen; the mouse keeps the native tooltip.
// Only put the attribute on NON-interactive elements: the tap is consumed.

export const TAP_TIP_ATTR = "data-tap-tip";

/** The tip text: the attribute's own value, else the element's title. */
export function tapTipText(el: {getAttribute(name: string): string | null}): string {
    const own = el.getAttribute(TAP_TIP_ATTR)?.trim();
    if (own) return own;
    return el.getAttribute("title")?.trim() ?? "";
}

export interface Box {
    left: number;
    top: number;
    width: number;
    height: number;
}

export const TIP_GAP = 8;
export const TIP_MARGIN = 12;

/**
 * Where the bubble goes: below the target when it fits, else above; centred
 * on it horizontally and kept TIP_MARGIN inside the viewport.
 */
export function placeTapTip(
    target: Box,
    tip: {width: number; height: number},
    viewport: {width: number; height: number},
): {left: number; top: number} {
    const maxLeft = Math.max(TIP_MARGIN, viewport.width - TIP_MARGIN - tip.width);
    const centred = target.left + target.width / 2 - tip.width / 2;
    const left = Math.min(Math.max(centred, TIP_MARGIN), maxLeft);

    const below = target.top + target.height + TIP_GAP;
    const above = target.top - TIP_GAP - tip.height;
    const fitsBelow = below + tip.height <= viewport.height - TIP_MARGIN;
    const top = fitsBelow || above < TIP_MARGIN ? below : above;
    return {left, top};
}

/**
 * Review n3: decide per tap from the event's own pointer, not the device's
 * primary pointer, so a mouse on a tablet is never swallowed and a finger on
 * a touch laptop gets the tip. `click` is a PointerEvent in current browsers;
 * where it is not (pointerType undefined), the last pointerdown's type stands
 * in. A keyboard click reports "" and keeps the native behaviour, even after
 * an earlier finger tap. Pens count as touch: iPadOS shows no title tooltip
 * for them either.
 */
export const isTouchTap = (pointerType: string | undefined): boolean =>
    pointerType === "touch" || pointerType === "pen";

interface TipTarget {
    getAttribute(name: string): string | null;
}

export interface TapClick {
    target: {closest?: (sel: string) => TipTarget | null} | null;
    pointerType?: string;
    stopPropagation(): void;
    preventDefault(): void;
}

/**
 * The layer's click handler, DOM-free so the check can drive it.
 * show(text, el) opens/toggles, close() closes; isOpen() tells whether a tip
 * is up; lastPointerType() is the fallback for non-PointerEvent clicks.
 */
export function makeTapTipClick<T extends TipTarget>(opts: {
    lastPointerType: () => string | undefined;
    isOpen: () => boolean;
    show: (text: string, el: T) => void;
    close: () => void;
}): (e: TapClick) => void {
    return (e) => {
        const type = e.pointerType ?? opts.lastPointerType();
        if (!isTouchTap(type)) return;
        const el = e.target?.closest?.(`[${TAP_TIP_ATTR}]`) as T | null | undefined;
        if (!el) {
            if (opts.isOpen()) opts.close();
            return;
        }
        const text = tapTipText(el);
        if (!text) return;
        e.stopPropagation();
        e.preventDefault();
        opts.show(text, el);
    };
}
