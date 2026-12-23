// Checks for the mobile S-A baseline (ak-9d0l). No test runner; static checks
// on the shipped files, so a later edit can't silently drop a piece:
//   npx esbuild src/styles/mobileBaseline.check.ts --bundle --platform=node --format=esm \
//     --outfile=node_modules/.cache/mobileBaseline.check.mjs && node node_modules/.cache/mobileBaseline.check.mjs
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
const read = (p: string): string => readFileSync(p, "utf8");

const html = read("index.html");
const viewport = /<meta[^>]*name="viewport"[^>]*>/.exec(html)?.[0] ?? "";
check("viewport: viewport-fit=cover", viewport.includes("viewport-fit=cover"));
check("viewport: interactive-widget=resizes-content", viewport.includes("interactive-widget=resizes-content"));
check("viewport: no user-scalable=no / maximum-scale (zoom stays allowed)", !/user-scalable\s*=\s*no|maximum-scale/.test(viewport));

const base = read("src/styles/mobile-baseline.css");
check("color-scheme: dark", /:root\s*{[^}]*color-scheme:\s*dark/.test(base));
check("coarse pointer: 16px inputs", /@media \(pointer: coarse\)[\s\S]*font-size:\s*max\(16px/.test(base));
check("coarse pointer: 44px .btn / .btn-icon", /\.btn-icon\s*{[^}]*min-height:\s*44px/.test(base));
check(".dialog capped at 100dvh and scrolls", /\.dialog\s*{[^}]*max-height:\s*calc\(100dvh[^}]*overflow-y:\s*auto/.test(base));
check("no overscroll-behavior on html/body (keeps pull-to-refresh)", !/(^|[,}\s])(html|body)\s*[,{][^}]*overscroll-behavior/m.test(base) && !/overscroll-behavior/.test(read("src/index.css")));

const main = read("src/main.tsx");
const iIndex = main.indexOf('import "./index.css"');
const iBase = main.indexOf('import "./styles/mobile-baseline.css"');
check("mobile-baseline.css imported after index.css", iIndex >= 0 && iBase > iIndex);

const indexCss = read("src/index.css");
check("index.css: no light-mode block", !/prefers-color-scheme:\s*light/.test(indexCss));
check("index.css: no 'color-scheme: light dark'", !/color-scheme:\s*light dark/.test(indexCss));

const nocturne = read("src/styles/nocturne.css");
check("nocturne.css untouched by S-A (no ak-9d0l edits)", !nocturne.includes("ak-9d0l"));

const insets: [string, string][] = [
    ["src/components/Header/Header.module.scss", "safe-area-inset-top"],
    ["src/components/AgentChat/AgentChat.module.scss", "safe-area-inset-bottom"],
    ["src/components/NotificationBanner/NotificationBanner.module.scss", "safe-area-inset-bottom"],
    ["src/components/WealthDigest/WealthDigest.module.scss", "safe-area-inset-bottom"],
    ["src/components/PortfolioVisitorsModal/PortfolioVisitorsModal.module.scss", "safe-area-inset-top"],
];
for (const [file, token] of insets) check(`${file.split("/").pop()}: ${token}`, new RegExp(`env\\(${token}(\\s*,[^)]*)?\\)`).test(read(file)));

check("header dialogs rendered in a portal", /createPortal\(<>[\s\S]*SignOutDialog[\s\S]*document\.body\)/.test(read("src/components/Header/Header.tsx")));

if (failures > 0) {
    console.log(`\n${failures} mobileBaseline check(s) FAILED`);
    process.exit(1);
}
console.log("\nAll mobileBaseline checks passed");
