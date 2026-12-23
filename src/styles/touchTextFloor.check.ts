// Checks for ak-cgxj P3-2: no text under 11px on touch screens. No test runner:
//   npx esbuild src/styles/touchTextFloor.check.ts --bundle --platform=node --format=esm \
//     --outfile=/tmp/touchTextFloor.check.mjs && node /tmp/touchTextFloor.check.mjs
// Run from the repo root. A size under 11px must be written
// max(<size>, var(--touch-text-floor, 0px)); desktop keeps the design size.
import {readdirSync, readFileSync} from "node:fs";
import {join} from "node:path";

let failures = 0;
const check = (label: string, ok: boolean, detail = ""): void => {
    if (ok) { console.log(`ok   ${label}`); return; }
    failures += 1;
    console.log(`FAIL ${label}${detail ? `\n${detail}` : ""}`);
};

const walk = (dir: string): string[] => readdirSync(dir, {withFileTypes: true}).flatMap((e) => {
    const p = join(dir, e.name);
    if (e.isDirectory()) return walk(p);
    return /\.(s?css|tsx)$/.test(e.name) ? [p] : [];
});
const px = (v: number, unit: string): number => (unit === "px" ? v : v * 16);

const bare: string[] = [];
let floored = 0;
for (const file of walk("src")) {
    const src = readFileSync(file, "utf8");
    const lines = src.split("\n");
    lines.forEach((line, i) => {
        // CSS `font-size: 10px` and inline `fontSize: "10px"` / `fontSize: 10`.
        const re = /(?:font-size:\s*|fontSize:\s*["']?)([0-9.]+)(px|rem|em)?\b/g;
        for (const m of line.matchAll(re)) {
            const unit = m[2] ?? (file.endsWith(".tsx") ? "px" : "");
            if (!unit) continue;
            if (px(Number(m[1]), unit) >= 11) continue;
            if (file.endsWith("DocumentSigner.tsx")) continue; // PDF text-box size, not UI text
            bare.push(`  ${file}:${i + 1}: ${line.trim()}`);
        }
        floored += (line.match(/max\([0-9.]+(?:px|rem|em), var\(--touch-text-floor, 0px\)\)/g) ?? []).length;
    });
}
check("no bare font size under 11px", bare.length === 0, bare.join("\n"));
check("the floored sizes are in place (46 at ak-cgxj)", floored >= 46, `found ${floored}`);

const css = readFileSync("src/styles/nocturne.css", "utf8");
check("floor is 0 by default", /:root\s*\{\s*--touch-text-floor:\s*0px;\s*\}/.test(css));
check("floor is 11px on touch", /@media \(pointer: coarse\)\s*\{\s*:root\s*\{\s*--touch-text-floor:\s*11px;\s*\}\s*\}/.test(css));

if (failures > 0) {
    console.log(`\n${failures} touchTextFloor check(s) FAILED`);
    process.exit(1);
}
console.log("\nAll touchTextFloor checks passed");
