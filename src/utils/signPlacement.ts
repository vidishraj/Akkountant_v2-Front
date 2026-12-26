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

/** Smallest signature box (mm), as in SignaturePlacer's resize. */
export const SIG_MIN_W = 15;
export const SIG_MIN_H = 5;
/** Smallest X/Y (mm) for the signature and for text. */
export const POS_MIN = 2;

/**
 * Same bounds as SignaturePlacer's clampPosition. Review m2b: the size is
 * clamped to its floor/ceiling FIRST and x/y use the clamped size, so one
 * pass is final (clamping the result again changes nothing).
 */
export function clampSignaturePos(p: SigPos, page: PageMm): SigPos {
    const width = Math.max(SIG_MIN_W, Math.min(p.width, page.width - 4));
    const height = Math.max(SIG_MIN_H, Math.min(p.height, page.height - 4));
    return {
        x: Math.max(POS_MIN, Math.min(p.x, page.width - width - 2)),
        y: Math.max(POS_MIN, Math.min(p.y, page.height - height - 2)),
        width,
        height,
    };
}

/** One decimal, for display and for typed values (step 0.1). */
export const round1 = (n: number): number => Math.round(n * 10) / 10;

/**
 * Review m3b: a typed mm field shows its draft text while it is being edited
 * (so it can be emptied, or hold "19" on the way to "190"), else the value at
 * one decimal.
 */
export const fieldText = (draft: string | undefined, value: number): string =>
    draft ?? String(round1(value));

/** A typed value at one decimal, or null when it isn't a number yet. */
export function parseTyped(raw: string): number | null {
    const n = parseFloat(raw);
    return Number.isFinite(n) ? round1(n) : null;
}
