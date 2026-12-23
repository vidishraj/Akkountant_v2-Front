// ak-cgxj P3-1: which edges of a sideways-scrolling table hide more columns.
// Drives the edge fade (data-scroll-fade on the scroller; CSS in nocturne.css)
// so a phone user can tell the table scrolls; the scrollbar is often hidden.

export type ScrollFade = "left" | "right" | "both" | null;

/** 1px tolerance: fractional widths on high-DPR screens leave scrollLeft a hair short of the end. */
export function scrollFadeState(scrollLeft: number, clientWidth: number, scrollWidth: number): ScrollFade {
    if (![scrollLeft, clientWidth, scrollWidth].every(Number.isFinite)) return null;
    const hiddenRight = scrollWidth - clientWidth - scrollLeft > 1;
    const hiddenLeft = scrollLeft > 1;
    if (hiddenLeft && hiddenRight) return "both";
    if (hiddenRight) return "right";
    if (hiddenLeft) return "left";
    return null;
}
