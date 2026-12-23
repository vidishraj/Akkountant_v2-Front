// Checks for the ak-71dv css-purge: the Vite template rules must not come back
// into index.css, where they override Nocturne on every page. No test runner:
//   npx esbuild src/styles/cssPurge.check.ts --bundle --platform=node --format=esm \
//     --outfile=node_modules/.cache/cssPurge.check.mjs && node node_modules/.cache/cssPurge.check.mjs
import {readFileSync} from "node:fs";

let failures = 0;
const check = (label: string, ok: boolean): void => {
    if (ok) {
        console.log(`ok   ${label}`);
        return;
    }
    failures += 1;
    console.log(`FAIL ${label}`);
};

// Comments mention the removed values on purpose; judge the rules only.
const css = readFileSync("src/index.css", "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
const rule = (selector: RegExp): string[] => {
    const out: string[] = [];
    const re = new RegExp(`(^|[},])\\s*${selector.source}\\s*\\{([^}]*)\\}`, "gm");
    for (let m = re.exec(css); m; m = re.exec(css)) out.push(m[2]);
    return out;
};

check("no button:hover rule (beat every .btn-* hover)", rule(/button:hover/).length === 0);
check("no button:focus outline (ring after a mouse click)", rule(/button:focus(,\s*button:focus-visible)?/).length === 0);
check("no template link colours (#646cff / #535bf2)", !/#646cff|#535bf2/i.test(css));
check("no h1 3.2em override of the Nocturne scale", rule(/h1/).length === 0);
check("no hard-coded MUI tooltip overrides", !/MuiChartsTooltip|MuiTooltip-tooltip/.test(css));
check(".layout ground is the bg token, not #121C24", /\.layout\s*\{[^}]*background:\s*var\(--color-bg\)/.test(css) && !/#121c24/i.test(css));

const button = rule(/button/);
check("bare button reset is transparent and inherits", button.some((b) =>
    /background:\s*transparent/.test(b) && /color:\s*inherit/.test(b) && /font:\s*inherit/.test(b)));
check("keyboard focus ring still comes from nocturne.css :focus-visible",
    /:focus-visible\s*\{\s*outline:\s*2px solid var\(--color-accent\)/.test(readFileSync("src/styles/nocturne.css", "utf8")));

if (failures > 0) {
    console.log(`\n${failures} cssPurge check(s) FAILED`);
    process.exit(1);
}
console.log("\nAll cssPurge checks passed");
