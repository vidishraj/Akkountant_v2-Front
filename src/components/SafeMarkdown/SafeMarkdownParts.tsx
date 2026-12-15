import {createContext, useContext} from "react";
import type {Components} from "react-markdown";
import {SAFE_LINK_REL, blockedImageLabel, linkKind, safeHttpUrl} from "./safeMarkdownRules.ts";

// ak-umgl: an image inside a link would render <a> inside <a> (invalid HTML,
// and the inner link's target wins unpredictably). Links mark their subtree.
const InsideLink = createContext(false);

export const SafeImage: NonNullable<Components["img"]> = ({src, alt}) => {
    const insideLink = useContext(InsideLink);
    const href = safeHttpUrl(src);
    const label = blockedImageLabel(alt);
    if (insideLink || !href) return <span>[{label}]</span>;
    return (
        <a href={href} target="_blank" rel={SAFE_LINK_REL} title="Image not loaded automatically. Open it in a new tab.">
            [{label}]
        </a>
    );
};

export const SafeLink: NonNullable<Components["a"]> = ({href, children}) => {
    const kind = linkKind(href);
    if (kind === "none") return <span>{children}</span>;
    return (
        <InsideLink.Provider value={true}>
            {kind === "anchor" ? (
                <a href={href}>{children}</a>
            ) : (
                <a href={href} target="_blank" rel={SAFE_LINK_REL}>
                    {children}
                </a>
            )}
        </InsideLink.Provider>
    );
};
