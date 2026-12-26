// ak-38wg #10 review m2/m3: typed placement (mm) for Sign doc obeys the same
// bounds as dragging in SignaturePlacer, and shows one decimal.
export interface PageMm {
    width: number;
    height: number;
}
export interface SigPos {
    x: number;
    y: number;
    width: number;
    height: number;
}

/** A4 until the preview reports the real page size. */
export const A4_MM: PageMm = {width: 210, height: 297};

/** Same as SignaturePlacer's text drag: x 2..W-10, y 2..H-5. */
export function clampTextPos(x: number, y: number, page: PageMm): {x: number; y: number} {
    return {
        x: Math.max(2, Math.min(x, page.width - 10)),
        y: Math.max(2, Math.min(y, page.height - 5)),
    };
}

/** Same formula as SignaturePlacer's clampPosition. */
export function clampSignaturePos(p: SigPos, page: PageMm): SigPos {
    return {
        x: Math.max(2, Math.min(p.x, page.width - p.width - 2)),
        y: Math.max(2, Math.min(p.y, page.height - p.height - 2)),
        width: Math.max(15, Math.min(p.width, page.width - 4)),
        height: Math.max(5, Math.min(p.height, page.height - 4)),
    };
}

/** One decimal, for display and for typed values (step 0.1). */
export const round1 = (n: number): number => Math.round(n * 10) / 10;
