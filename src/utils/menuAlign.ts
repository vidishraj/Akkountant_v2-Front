// ak-7fre: which edge a dropdown panel anchors to. Right-aligned (under the
// trigger's right edge) by default; when that would push the panel past the
// viewport's left edge (the trigger wrapped to the start of its row: the
// Transactions Add menu at 740x360 / 768 sat at x -115..85), align it to the
// trigger's left edge instead.

export type MenuAlign = "end" | "start";

export function menuAlign(triggerLeft: number, triggerRight: number, panelWidth: number, viewportWidth: number, margin = 8): MenuAlign {
    if (![triggerLeft, triggerRight, panelWidth, viewportWidth].every(Number.isFinite)) return "end";
    const fitsEnd = triggerRight - panelWidth >= margin;
    if (fitsEnd) return "end";
    const fitsStart = triggerLeft + panelWidth <= viewportWidth - margin;
    // Neither fits: keep whichever overflows less.
    if (fitsStart) return "start";
    return margin - (triggerRight - panelWidth) < triggerLeft + panelWidth - (viewportWidth - margin) ? "end" : "start";
}
