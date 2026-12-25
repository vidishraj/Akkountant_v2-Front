// ak-95hg: the header row fits at 1241-1600px with the Kite reconnect chip and
// the Investments Ask input. Static checks on the shipped SCSS; no test runner:
//   npx esbuild src/components/Header/headerFit.check.ts --bundle --platform=node --format=esm \
//     --outfile=node_modules/.cache/headerFit.check.mjs && node node_modules/.cache/headerFit.check.mjs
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

const scss = readFileSync("src/components/Header/Header.module.scss", "utf8");
const block = (selector: string): string => {
    const at = scss.search(new RegExp(`^${selector.replace(".", "\\.")}\\s*\\{`, "m"));
    if (at < 0) return "";
    let depth = 0;
    for (let i = scss.indexOf("{", at); i < scss.length; i += 1) {
        if (scss[i] === "{") depth += 1;
        if (scss[i] === "}" && --depth === 0) return scss.slice(at, i + 1);
    }
    return "";
};
const mq = (body: string, px: number): string => {
    const m = new RegExp(`@media[^{]*\\(max-width:\\s*${px}px\\)\\s*\\{([^{}]*(?:\\{[^{}]*\\}[^{}]*)*)\\}`).exec(body);
    return m?.[1] ?? "";
};
const iconOnly = (body: string, guard: string): boolean => {
    const g = guard.replace(/[.()]/g, (c) => `\\${c}`);
    return new RegExp(`${g} & span\\s*\\{\\s*display: none;`).test(body)
        && new RegExp(`${g} & \\.pillIconWide\\s*\\{\\s*display: none;`).test(body)
        && new RegExp(`${g} & \\.pillIconNarrow\\s*\\{\\s*display: inline;`).test(body);
};

const host = block(".agentInputHost");
check("Ask input floor is the design's 160px", /\n\s+min-width: 160px;/.test(host) && !/\n\s+min-width: 0;/.test(host));
check("Ask input keeps the design's 280px basis", /flex: 0 1 280px;/.test(host));
check("Ask input hidden below the design's 1320px (askWide)", /display: none;/.test(mq(host, 1319)));
check("Ask input hidden ≤1390px while the Kite chip is in the row",
    /\.header:has\(\.kiteReconnectPill\) &\s*\{\s*display: none;/.test(mq(host, 1390)));
check("shared 1240px collapse rule still there", /display: none;/.test(mq(host, 1240)));

const pill = block(".assistantPill");
check("pills icon-only ≤1440px with the Kite chip", iconOnly(mq(pill, 1440), ".header:has(.kiteReconnectPill)"));
check("pills icon-only ≤1600px with the Kite chip and the Ask input",
    iconOnly(mq(pill, 1600), ".header:has(.kiteReconnectPill):has(.agentInputHost)"));
check("ak-dxx5 rule (Ask input alone) icon-only ≤1400px", iconOnly(mq(pill, 1400), ".header:has(.agentInputHost)"));
// n1: the input is display:none below 1320 but still matches :has(), so the
// dxx5 rule must start where the input shows, or labels go for nothing.
check("n1 dxx5 rule starts at the input's 1320px (labels kept at 1241-1319)",
    /@media \(min-width: 1320px\) and \(max-width: 1400px\) \{\s*\.header:has\(\.agentInputHost\) & span/.test(pill));
check("n1 no bare ≤1400px input rule left", !/@media \(max-width: 1400px\) \{\s*\.header:has\(\.agentInputHost\)/.test(pill));

const tsx = readFileSync("src/components/Header/Header.tsx", "utf8");
check("Kite chip class is the one the :has() guards name", /className=\{styles\.kiteReconnectPill\}/.test(tsx));

if (failures > 0) {
    console.log(`\n${failures} headerFit check(s) FAILED`);
    process.exit(1);
}
console.log("\nAll headerFit checks passed");
