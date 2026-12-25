// ak-zwp0 F6: the chat composer grows with what is typed (it was a fixed
// box: 90px idle, 44px in short viewports, so a long question showed about
// one clipped line with the keyboard up). The CSS min-height / max-height
// still bound it; past the max it scrolls.

export interface ComposerMetrics {
    /** el.scrollHeight measured with height: auto (content + padding). */
    scrollHeight: number;
    /** Top + bottom border width. */
    borderY: number;
    /** Top + bottom padding. */
    paddingY: number;
    boxSizing: string;
}

/** The inline height that fits the text exactly, in the element's box model. */
export function composerHeightPx(m: ComposerMetrics): number {
    const h = m.boxSizing === "border-box" ? m.scrollHeight + m.borderY : m.scrollHeight - m.paddingY;
    return Math.max(0, Math.ceil(h));
}

/** Read the metrics off a textarea (after setting height to auto). */
export function readComposerMetrics(el: HTMLTextAreaElement, cs: CSSStyleDeclaration): ComposerMetrics {
    const px = (v: string): number => parseFloat(v) || 0;
    return {
        scrollHeight: el.scrollHeight,
        borderY: px(cs.borderTopWidth) + px(cs.borderBottomWidth),
        paddingY: px(cs.paddingTop) + px(cs.paddingBottom),
        boxSizing: cs.boxSizing,
    };
}
