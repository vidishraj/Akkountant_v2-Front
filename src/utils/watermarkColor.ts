// ak-d4id: the watermark stamp's colour comes from the Nocturne --color-accent
// token (read once from the document), not hex / rgb literals that would drift
// if the token changes. pdf-lib wants 0..1 channels; canvas takes the CSS colour.

/** Today's --color-accent; used when the token can't be read or parsed. */
export const WATERMARK_FALLBACK = "#9184d9";

export interface WatermarkColor {
    /** CSS colour for canvas fillStyle ("#rrggbb"). */
    css: string;
    /** Channels in 0..1 for pdf-lib rgb(). */
    r: number;
    g: number;
    b: number;
}

/** "#9184d9" / "#98d" / "rgb(145, 132, 217)" → channels in 0..1; anything else → null. */
export function parseCssColor(value: string | null | undefined): WatermarkColor | null {
    const v = (value ?? "").trim().toLowerCase();
    let rgb: number[] | null = null;
    const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/.exec(v);
    if (hex) {
        const h = hex[1].length === 3 ? hex[1].split("").map((c) => c + c).join("") : hex[1];
        rgb = [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16));
    } else {
        const fn = /^rgba?\(\s*(\d{1,3})\s*,?\s*(\d{1,3})\s*,?\s*(\d{1,3})\s*(?:[,/]\s*[\d.]+%?\s*)?\)$/.exec(v);
        if (fn) rgb = [fn[1], fn[2], fn[3]].map(Number);
    }
    if (!rgb || rgb.some((c) => c > 255)) return null;
    const css = `#${rgb.map((c) => c.toString(16).padStart(2, "0")).join("")}`;
    return {css, r: rgb[0] / 255, g: rgb[1] / 255, b: rgb[2] / 255};
}

let cached: WatermarkColor | null = null;

/** --color-accent, read once via getComputedStyle; the fallback if unreadable. */
export function watermarkColor(): WatermarkColor {
    if (cached) return cached;
    let token = "";
    try {
        token = getComputedStyle(document.documentElement).getPropertyValue("--color-accent");
    } catch {
        // No DOM (tests / SSR): the fallback below.
    }
    cached = parseCssColor(token) ?? (parseCssColor(WATERMARK_FALLBACK) as WatermarkColor);
    return cached;
}
