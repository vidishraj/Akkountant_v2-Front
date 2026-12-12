// Checks for utils/chunkReload.ts (ak-glom review M5). No test runner:
//   npx esbuild src/utils/chunkReload.check.ts --bundle --platform=node --format=esm \
//     --outfile=node_modules/.cache/chunkReload.check.mjs && node node_modules/.cache/chunkReload.check.mjs
import {GUARD_MS, isChunkLoadError, reloadOnce} from "./chunkReload.ts";

let failures = 0;
const check = (label: string, actual: unknown, expected: unknown): void => {
    if (JSON.stringify(actual) === JSON.stringify(expected)) {
        console.log(`ok   ${label}`);
        return;
    }
    failures += 1;
    console.log(`FAIL ${label}: got ${JSON.stringify(actual)}, want ${JSON.stringify(expected)}`);
};

check("Chrome / Safari / Firefox chunk errors recognised", [
    new TypeError("Failed to fetch dynamically imported module: https://x/assets/Home-abc.js"),
    new TypeError("Importing a module script failed."),
    new Error("error loading dynamically imported module"),
    "Unable to preload CSS for /assets/x.css",
].map(isChunkLoadError), [true, true, true, true]);
check("other errors are not", [new Error("Network Error"), new TypeError("x is undefined"), null, undefined, 42].map(isChunkLoadError),
    [false, false, false, false, false]);

const store = () => {
    const m = new Map<string, string>();
    return {getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v)};
};
let reloads = 0;
const s = store();
check("first failure reloads", reloadOnce(s, () => reloads++, 1_000_000), true);
check("a second failure within the guard does NOT reload (no loop)", reloadOnce(s, () => reloads++, 1_000_000 + GUARD_MS - 1), false);
check("after the guard window it may reload again", reloadOnce(s, () => reloads++, 1_000_000 + GUARD_MS + 1), true);
check("reload count", reloads, 2);
// Review m1: without a usable guard, never auto-reload (it would loop); the
// boundary shows a manual Reload button instead.
check("blocked storage → no auto-reload", reloadOnce({getItem: () => { throw new Error("blocked"); }, setItem: () => {}}, () => reloads++, 5), false);
check("no storage at all → no auto-reload", reloadOnce(null, () => reloads++, 5), false);
check("a storage that drops writes → no auto-reload", reloadOnce({getItem: () => null, setItem: () => {}}, () => reloads++, 5), false);
check("still only the 2 guarded reloads happened", reloads, 2);

if (failures > 0) {
    console.log(`\n${failures} chunkReload check(s) FAILED`);
    process.exit(1);
}
console.log("\nAll chunkReload checks passed");
