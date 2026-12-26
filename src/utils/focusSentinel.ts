// ak-38wg #10 review m1b: the focus sentinel after the email-body iframe.
// Key events inside the iframe never reach the viewer's Tab trap, so Tab out
// of the iframe lands on the sentinel, which sends focus to the first control
// (Close). The trap's own Shift+Tab wrap from Close ALSO lands on the
// sentinel (it is the last tab stop), and must continue backwards instead of
// bouncing to Close again.

/** Tab stops inside a panel, in DOM order. */
export const SENTINEL_TAB_STOPS =
    "a[href], button:not([disabled]), input:not([disabled]):not([type='hidden']), select:not([disabled]), textarea:not([disabled]), iframe, [tabindex]:not([tabindex='-1'])";

/**
 * Where focus goes when the sentinel receives it. `stops` are the panel's
 * tab stops WITHOUT the sentinel. Coming from the first stop means Shift+Tab
 * wrapped backwards: go to the last stop (the iframe). Anything else (the
 * iframe, or nothing) is a forward Tab: go to the first stop.
 */
export function sentinelTarget<T>(relatedTarget: unknown, stops: readonly T[]): T | undefined {
    if (stops.length === 0) return undefined;
    return relatedTarget === stops[0] ? stops[stops.length - 1] : stops[0];
}
