// Checks for ak-cgxj P2-2 (Files header at 360px). No test runner:
//   npx esbuild src/pages/Files/filesHeader.check.ts --bundle --platform=node --format=esm \
//     --outfile=/tmp/filesHeader.check.mjs && node /tmp/filesHeader.check.mjs
// Run from the repo root. Render evidence (headless 360/390/768) is on the bead.
import {readFileSync} from "node:fs";

let failures = 0;
const check = (label: string, ok: boolean): void => {
    if (ok) { console.log(`ok   ${label}`); return; }
    failures += 1;
    console.log(`FAIL ${label}`);
};
const scss = readFileSync("src/pages/Files/Files.module.scss", "utf8");
const tsx = readFileSync("src/pages/Files/Files.tsx", "utf8");

/** Declarations of every top-level `<selector> {` block, in file order (merged as the cascade would). */
const decls = (sel: string): Record<string, string> => {
    const out: Record<string, string> = {};
    const re = new RegExp(`^${sel.replace(".", "\\.")}\\s*\\{([^}]*)\\}`, "gm");
    for (const m of scss.matchAll(re)) {
        for (const d of m[1].split(";")) {
            const i = d.indexOf(":");
            if (i > 0) out[d.slice(0, i).replace(/\/\*[\s\S]*?\*\//g, "").trim()] = d.slice(i + 1).trim();
        }
    }
    return out;
};

const left = decls(".headerLeft");
const basis = (left.flex ?? "").split(/\s+/)[2] ?? (left["flex-basis"] ?? "");
check("title block has a content-sized flex basis (a 0 basis never lets the row wrap)", basis === "auto" || left["flex-basis"] === "auto");
check("title block can still shrink when alone on its row", (left["min-width"] ?? "") === "0");
check("hero row wraps", (decls(".heroRow")["flex-wrap"] ?? "") === "wrap");
check("actions keep their size (wrap as a group, not squeezed)", (decls(".headerActions")["flex-shrink"] ?? "") === "0");
check("title and actions are siblings in the hero row",
    /className=\{style\.heroRow\}>\s*<div className=\{style\.headerLeft\}>[\s\S]*?<div className=\{style\.headerActions\}>/.test(tsx));

if (failures > 0) {
    console.log(`\n${failures} filesHeader check(s) FAILED`);
    process.exit(1);
}
console.log("\nAll filesHeader checks passed");
