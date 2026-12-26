import React, {useEffect, useLayoutEffect, useRef, useState} from "react";
import styles from "./TapTip.module.scss";
import {makeTapTipClick, placeTapTip} from "./tapTip.ts";

/**
 * ak-xhhw (cgxj P3-B B1): app-wide tap equivalent for hover-only `title=`
 * info. A finger tap (per event, review n3) on an element marked `data-tap-tip` shows
 * its text in a bubble (and does not reach the element's ancestors, so a
 * tag inside an expandable row shows its note instead of toggling the row).
 * The next tap anywhere, a scroll, a resize, Escape or 6s closes it. Mouse
 * users keep the native tooltip; this listener does nothing for them.
 *
 * The text is read from the element at tap time, so it is whatever the
 * page rendered: amounts in it are masked while "Hide amounts" is on.
 */
const AUTO_HIDE_MS = 6000;

interface Tip {
    text: string;
    target: Element;
}

const TapTipLayer: React.FC = () => {
    const [tip, setTip] = useState<Tip | null>(null);
    const [pos, setPos] = useState<{left: number; top: number} | null>(null);
    const bubbleRef = useRef<HTMLDivElement>(null);
    const tipRef = useRef<Tip | null>(null);
    tipRef.current = tip;

    useEffect(() => {
        let lastPointer: string | undefined;
        const onPointerDown = (e: PointerEvent) => {
            lastPointer = e.pointerType;
        };
        const handle = makeTapTipClick<Element>({
            lastPointerType: () => lastPointer,
            isOpen: () => !!tipRef.current,
            show: (text, el) => {
                const open = tipRef.current;
                setTip(open && open.target === el ? null : {text, target: el});
            },
            close: () => setTip(null),
        });
        const onClick = (e: MouseEvent) => handle({
            target: e.target as Element | null,
            pointerType: (e as PointerEvent).pointerType,
            stopPropagation: () => e.stopPropagation(),
            preventDefault: () => e.preventDefault(),
        });
        const close = () => {
            if (tipRef.current) setTip(null);
        };
        const onKey = (e: KeyboardEvent) => {
            if (e.key === "Escape") close();
        };
        // Capture: runs before React's root listeners, so stopPropagation
        // keeps the tap from the row/button the tip element sits in.
        document.addEventListener("pointerdown", onPointerDown, true);
        document.addEventListener("click", onClick, true);
        window.addEventListener("scroll", close, {capture: true, passive: true});
        window.addEventListener("resize", close);
        document.addEventListener("keydown", onKey);
        return () => {
            document.removeEventListener("pointerdown", onPointerDown, true);
            document.removeEventListener("click", onClick, true);
            window.removeEventListener("scroll", close, {capture: true});
            window.removeEventListener("resize", close);
            document.removeEventListener("keydown", onKey);
        };
    }, []);

    useEffect(() => {
        if (!tip) return;
        const t = window.setTimeout(() => setTip(null), AUTO_HIDE_MS);
        return () => window.clearTimeout(t);
    }, [tip]);

    useLayoutEffect(() => {
        if (!tip || !bubbleRef.current) {
            setPos(null);
            return;
        }
        const r = tip.target.getBoundingClientRect();
        const b = bubbleRef.current.getBoundingClientRect();
        setPos(placeTapTip(
            {left: r.left, top: r.top, width: r.width, height: r.height},
            {width: b.width, height: b.height},
            {width: window.innerWidth, height: window.innerHeight},
        ));
    }, [tip]);

    if (!tip) return null;
    return (
        <div
            ref={bubbleRef}
            className={styles.bubble}
            role="status"
            style={pos ? {left: pos.left, top: pos.top} : {visibility: "hidden"}}
        >
            {tip.text}
        </div>
    );
};

export default TapTipLayer;
