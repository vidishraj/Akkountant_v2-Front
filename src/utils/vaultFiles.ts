/**
 * ak-5tbv: pure rules for the Files (vault) page, kept free of React so
 * vaultFiles.check.ts can pin them.
 */

export const VAULT_ALLOWED_EXTENSIONS = ['pdf', 'png', 'jpg', 'jpeg', 'gif', 'bmp', 'webp', 'zip'];
export const VAULT_MAX_BYTES = 10 * 1024 * 1024;

export interface SkippedUpload {
    name: string;
    reason: 'type' | 'size';
}

/**
 * Split picked files into the ones we can upload and the ones we can't, so a
 * folder pick reports what it left out instead of dropping files silently.
 */
export function partitionUploads<T extends {name: string; size: number}>(
    files: T[],
    allowed: string[] = VAULT_ALLOWED_EXTENSIONS,
    maxBytes: number = VAULT_MAX_BYTES,
): {accepted: T[]; skipped: SkippedUpload[]} {
    const accepted: T[] = [];
    const skipped: SkippedUpload[] = [];
    for (const f of files) {
        const dot = f.name.lastIndexOf('.');
        const ext = dot > 0 ? f.name.slice(dot + 1).toLowerCase() : '';
        if (!allowed.includes(ext)) skipped.push({name: f.name, reason: 'type'});
        else if (f.size > maxBytes) skipped.push({name: f.name, reason: 'size'});
        else accepted.push(f);
    }
    return {accepted, skipped};
}

/** One line describing skipped files, e.g. "Skipped 3: 2 too large, 1 unsupported type." */
export function skippedSummary(skipped: SkippedUpload[]): string {
    if (skipped.length === 0) return '';
    const size = skipped.filter((s) => s.reason === 'size').length;
    const type = skipped.length - size;
    const parts: string[] = [];
    if (size) parts.push(`${size} over 10 MB`);
    if (type) parts.push(`${type} unsupported type${type > 1 ? 's' : ''}`);
    return `Skipped ${skipped.length}: ${parts.join(', ')}.`;
}

/** The BE's `{error: "..."}` text from an axios error, else the fallback. */
export function uploadErrorText(err: unknown, fallback = 'Upload failed'): string {
    const msg = (err as {response?: {data?: {error?: unknown}}})?.response?.data?.error;
    return typeof msg === 'string' && msg.trim() ? msg.trim() : fallback;
}

/**
 * Keep a fixed-position menu fully inside the viewport. `x`/`y` is the
 * anchor (tap point or trigger corner); the menu flips left/up when it
 * would overflow, then clamps to `margin` from every edge.
 */
export function clampMenuPosition(
    x: number,
    y: number,
    menuW: number,
    menuH: number,
    viewW: number,
    viewH: number,
    margin = 8,
): {left: number; top: number} {
    let left = x + menuW + margin > viewW ? x - menuW : x;
    let top = y + menuH + margin > viewH ? y - menuH : y;
    left = Math.min(Math.max(left, margin), Math.max(margin, viewW - menuW - margin));
    top = Math.min(Math.max(top, margin), Math.max(margin, viewH - menuH - margin));
    return {left, top};
}

/**
 * Permanent delete gate: type this word (any case) instead of the file's
 * UUID, which can't be typed on a phone keyboard. The BE still receives the
 * file id as confirm_id.
 */
export const HARD_DELETE_WORD = 'delete';

export function hardDeleteConfirmed(input: string): boolean {
    return input.trim().toLowerCase() === HARD_DELETE_WORD;
}

export interface FolderNode {
    id: string;
    name: string;
}

export interface FolderOption {
    id: string;
    /** "Tax / 2025" style path from the root. */
    path: string;
    depth: number;
}

/**
 * Every folder in the vault, depth-first under its parent, for the Move
 * dialog (it used to list only top-level folders). The BE lists one level
 * per call, so this walks the tree with `listChildren`; `limit` caps the
 * number of calls.
 */
export async function collectFolderTree(
    listChildren: (parentId: string | null) => Promise<FolderNode[]>,
    limit = 200,
): Promise<FolderOption[]> {
    const out: FolderOption[] = [];
    let calls = 0;
    const walk = async (parentId: string | null, prefix: string, depth: number): Promise<void> => {
        if (calls >= limit) return;
        calls++;
        const children = await listChildren(parentId);
        for (const c of children) {
            const path = prefix ? `${prefix} / ${c.name}` : c.name;
            out.push({id: c.id, path, depth});
            await walk(c.id, path, depth + 1);
        }
    };
    await walk(null, '', 0);
    return out;
}

/**
 * ak-gowv (X2): the MIME type a vault preview is rendered with. The served
 * type is whatever was declared at upload, so an HTML-typed file shown in an
 * iframe ran script on the app origin. The preview now re-wraps the bytes
 * with a fixed type taken from the extension: PDF for the iframe, raster
 * images for <img>, nothing else (no preview; Download still works).
 * Chrome won't render a PDF in a sandboxed iframe, so pinning the type is the
 * guard; a PDF-typed blob never runs as a page.
 */
const PREVIEW_TYPES: Record<string, string> = {
    pdf: 'application/pdf',
    png: 'image/png',
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    gif: 'image/gif',
    bmp: 'image/bmp',
    webp: 'image/webp',
};

export function vaultPreviewType(file: {file_extension?: string | null; original_filename?: string | null}): string | null {
    const fromName = /\.([a-z0-9]+)$/i.exec(file.original_filename ?? '')?.[1] ?? '';
    const ext = (file.file_extension || fromName).replace(/^\./, '').toLowerCase();
    return Object.prototype.hasOwnProperty.call(PREVIEW_TYPES, ext) ? PREVIEW_TYPES[ext] : null;
}
