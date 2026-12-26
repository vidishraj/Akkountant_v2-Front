// ak-2n75: "Hide amounts" for markdown-rendered assistant text.
//
// Masking the markdown SOURCE misses values that the markup splits: in
// "₹**4500**" no rule sees "₹4500" (the "**" sits between), so the rendered
// bold "4500" showed; and it masked digits inside link URLs. This rehype
// plugin masks the RENDERED text instead: per block (paragraph, list item,
// table cell, heading, code block …) it joins the text of the inline nodes
// (strong / em / code / a / del …) exactly as they read, finds the money
// regions with the same rules as maskAmountsInText, and rewrites the text
// nodes: the mask goes where a region starts, the rest of the region is
// dropped. Elements, attributes (link hrefs) and the markdown structure are
// untouched. The model still receives full values; this is display only.
// Image alt text is shown as a "[Image: <alt>]" label (SafeImage), so an
// img's alt is masked too (on its own, like a block).

import {maskAmountRegions, maskByRegions, MONEY_MASK} from "./maskAmounts.ts";

/** The slice of a hast node this plugin reads (no hast dependency needed). */
export interface HastLike {
    type: string;
    value?: string;
    tagName?: string;
    properties?: Record<string, unknown>;
    children?: HastLike[];
}

/** Inline elements: their text joins the surrounding block's text. */
const INLINE = new Set([
    "a", "abbr", "b", "bdi", "bdo", "cite", "code", "data", "del", "dfn", "em", "i", "ins", "kbd", "mark",
    "q", "s", "samp", "small", "span", "strong", "sub", "sup", "time", "u", "var",
]);

// Stands in for a line break or a nested block edge: not whitespace, not
// a word or number character, so no rule matches across it and two masks on
// either side never collapse into one (which would blank the second line).
const BREAK = "\u0000";

interface Seg {
    node: HastLike;
    start: number;
}

function maskBlock(block: HastLike): void {
    const segs: Seg[] = [];
    let text = "";
    const walk = (nodes: HastLike[] | undefined): void => {
        for (const n of nodes ?? []) {
            if (n.type === "text" && typeof n.value === "string") {
                segs.push({node: n, start: text.length});
                text += n.value;
            } else if (n.type === "element" && n.tagName === "br") {
                text += BREAK;
            } else if (n.type === "element" && n.tagName === "img") {
                // Rendered as a "[Image: <alt>]" label: mask the alt on its own.
                const alt = n.properties?.alt;
                if (typeof alt === "string" && n.properties) n.properties.alt = maskByRegions(alt);
                text += BREAK;
            } else if (n.type === "element" && n.tagName && INLINE.has(n.tagName)) {
                walk(n.children);
            } else if (n.children) {
                // A nested block reads on its own; keep its neighbours apart.
                maskBlock(n);
                text += BREAK;
            }
        }
    };
    walk(block.children);
    const regions = maskAmountRegions(text);
    if (regions.length === 0) return;
    const emitted = new Set<number>();
    let r = 0;
    for (const {node, start} of segs) {
        const value = node.value as string;
        let out = "";
        for (let i = 0; i < value.length; i++) {
            const at = start + i;
            while (r < regions.length && regions[r][1] <= at) r++;
            if (r < regions.length && regions[r][0] <= at) {
                if (!emitted.has(r)) {
                    out += MONEY_MASK;
                    emitted.add(r);
                }
                continue;
            }
            out += value[i];
        }
        node.value = out;
    }
}

/** Mask money in a hast tree's text in place (exported for checks). */
export function maskHastAmounts(tree: HastLike): void {
    maskBlock(tree);
}

/** rehype plugin: `rehypePlugins={amountsHidden ? [rehypeMaskAmounts] : []}`. */
export default function rehypeMaskAmounts() {
    return (tree: HastLike): void => maskHastAmounts(tree);
}
