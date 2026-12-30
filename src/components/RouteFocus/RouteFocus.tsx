import React, {useEffect, useRef, useState} from "react";
import {useLocation} from "react-router-dom";

/**
 * ak-glom a11y: on client-side navigation, move focus to the page content
 * (#main-content) and announce the page, as a full page load would. Without
 * it, focus stayed on the clicked nav link and screen readers heard nothing.
 * The first render is skipped (the browser handles initial load).
 */

export const MAIN_CONTENT_ID = "main-content";

const PAGE_NAMES: [RegExp, string][] = [
    [/^\/home/, "Home"],
    [/^\/transactions/, "Transactions"],
    [/^\/investments\/[^/]+/, "Investment detail"],
    [/^\/investments/, "Investments"],
    [/^\/freelance/, "Freelance"],
    [/^\/files/, "Files"],
    [/^\/backups/, "Backups"],
    [/^\/wealth-digest/, "Wealth Digest"],
    [/^\/login/, "Sign in"],
    [/^\/$/, "Akkountant"],
];

export function pageNameFor(pathname: string): string {
    return PAGE_NAMES.find(([re]) => re.test(pathname))?.[1] ?? "Page";
}

const RouteFocus: React.FC = () => {
    const {pathname} = useLocation();
    const first = useRef(true);
    const [announcement, setAnnouncement] = useState("");

    useEffect(() => {
        if (first.current) {
            first.current = false;
            return;
        }
        const main = document.getElementById(MAIN_CONTENT_ID);
        main?.focus({preventScroll: true});
        setAnnouncement(`${pageNameFor(pathname)} page`);
    }, [pathname]);

    return (
        <div className="sr-only" role="status" aria-live="polite" aria-atomic="true">
            {announcement}
        </div>
    );
};

export default RouteFocus;
