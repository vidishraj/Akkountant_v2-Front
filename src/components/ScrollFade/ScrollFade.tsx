import React, {useEffect, useRef} from "react";
import {scrollFadeState} from "../../utils/scrollFade.ts";

/**
 * ak-cgxj P3-1: a sideways-scrolling table wrapper that fades the edge(s)
 * hiding more columns. The wrapper keeps its own className (overflow-x etc.);
 * this only sets data-scroll-fade, which nocturne.css turns into a mask.
 */
const ScrollFade: React.FC<{className?: string; children: React.ReactNode}> = ({className, children}) => {
    const ref = useRef<HTMLDivElement>(null);
    useEffect(() => {
        const el = ref.current;
        if (!el) return;
        const update = () => {
            const fade = scrollFadeState(el.scrollLeft, el.clientWidth, el.scrollWidth);
            if (fade) el.dataset.scrollFade = fade;
            else delete el.dataset.scrollFade;
        };
        update();
        el.addEventListener("scroll", update, {passive: true});
        // Width changes (rotation, drawer) and rows arriving after a fetch.
        const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(update) : null;
        ro?.observe(el);
        const mo = typeof MutationObserver !== "undefined" ? new MutationObserver(update) : null;
        mo?.observe(el, {childList: true, subtree: true});
        return () => {
            el.removeEventListener("scroll", update);
            ro?.disconnect();
            mo?.disconnect();
        };
    }, []);
    return <div ref={ref} className={className}>{children}</div>;
};

export default ScrollFade;
