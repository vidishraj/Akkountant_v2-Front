// ak-kw2c (cgxj b3 P2-4, option A): what the service worker precaches so an
// installed app cold-launches offline into its own shell instead of the
// browser's error page. App code only, never data: /api is never cached.
// Pure; vite.config.ts feeds it the built files and injects the result into
// dist/sw.js.

export interface BuiltFile {
    /** Path relative to the build output, "/"-separated (e.g. "assets/index-abc.js"). */
    path: string;
    /** Content hash of the file. */
    hash: string;
}

export interface PrecacheEntry {
    url: string;
    /** null for Vite-hashed files (the URL changes with the content); else a content hash. */
    revision: string | null;
}

export interface PrecacheManifest {
    version: string;
    entries: PrecacheEntry[];
}

/** The marker in public/sw.js that the build replaces with the manifest. */
export const PRECACHE_MARK = "/*__AKK_PRECACHE__*/";

// Vite's hashed output: name-<hash>.ext under assets/.
const HASHED = /^assets\/[^/]+-[\w-]{8,}\.[a-z0-9]+$/i;

/**
 * The app shell: index.html, every JS/CSS chunk, woff2 fonts, the manifest
 * and its icons. Left out (fetched on use, as today): pdf.worker (2 MB, PDF
 * preview only), the legacy Phosphor svg/ttf/woff fonts (browsers load the
 * woff2), images, sw.js itself and host files like _redirects.
 */
export function isShellFile(path: string): boolean {
    if (path === "index.html" || path === "manifest.webmanifest" || path === "Logo.png") return true;
    if (/^icons\/[^/]+\.png$/i.test(path)) return true;
    if (!path.startsWith("assets/")) return false;
    if (/pdf\.worker/i.test(path)) return false;
    return /\.(js|css|woff2)$/i.test(path);
}

/** Small stable string hash (FNV-1a, 32-bit) for the cache version. */
function fnv1a(s: string): string {
    let h = 0x811c9dc5;
    for (let i = 0; i < s.length; i++) {
        h ^= s.charCodeAt(i);
        h = Math.imul(h, 0x01000193) >>> 0;
    }
    return h.toString(16).padStart(8, "0");
}

export function buildPrecache(files: readonly BuiltFile[]): PrecacheManifest {
    const entries = files
        .filter((f) => isShellFile(f.path))
        .map((f) => ({url: `/${f.path}`, revision: HASHED.test(f.path) ? null : f.hash}))
        .sort((a, b) => (a.url < b.url ? -1 : a.url > b.url ? 1 : 0));
    return {version: fnv1a(JSON.stringify(entries)), entries};
}

/** public/sw.js with the manifest in place of the marker's default value. */
export function injectPrecache(swSource: string, manifest: PrecacheManifest): string {
    const at = swSource.indexOf(PRECACHE_MARK);
    if (at < 0) throw new Error("sw.js has no precache marker");
    const end = swSource.indexOf(";", at);
    if (end < 0) throw new Error("sw.js precache marker is not terminated");
    return swSource.slice(0, at) + PRECACHE_MARK + JSON.stringify(manifest) + swSource.slice(end);
}
