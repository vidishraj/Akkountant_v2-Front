// ak-7am7: heavy libraries and rarely opened dialogs stay out of the entry and
// Freelance chunks (loaded on first use). Static check on the source:
//   npx esbuild src/utils/lazyChunks.check.ts --bundle --platform=node --format=esm \
//     --outfile=node_modules/.cache/lazyChunks.check.mjs && node node_modules/.cache/lazyChunks.check.mjs
import {readFileSync} from "node:fs";
import {execSync} from "node:child_process";

let failures = 0;
const check = (label: string, ok: boolean): void => {
    console.log(`${ok ? "ok  " : "FAIL"} ${label}`);
    if (!ok) failures += 1;
};
const files = execSync("git ls-files src", {encoding: "utf8"}).split("\n")
    .filter((f) => /\.(ts|tsx)$/.test(f) && !/\.check\.tsx?$/.test(f));
const staticImporters = (pkg: string): string[] => {
    const re = new RegExp(`^\\s*import\\s+(?!type\\b)[^;]*?from\\s+['"]${pkg.replace(/[/.]/g, "\\$&")}(/[^'"]*)?['"]`, "m");
    return files.filter((f) => re.test(readFileSync(f, "utf8")));
};
for (const pkg of ["jspdf", "pdfjs-dist", "xlsx"]) {
    const hits = staticImporters(pkg);
    check(`${pkg}: no static value import (found: ${hits.join(", ") || "none"})`, hits.length === 0);
}
const svc = readFileSync("src/services/freelanceService.ts", "utf8");
check("jsPDF is imported on use in both PDF builders", (svc.match(/await import\('jspdf'\)/g) || []).length === 2);
const header = readFileSync("src/components/Header/Header.tsx", "utf8");
for (const name of ["JobsDialog", "PortfolioVisitorsModal", "NotificationsDialog"]) {
    check(`Header: ${name} is lazy()`, new RegExp(`const ${name} = lazy\\(`).test(header) && !new RegExp(`^import ${name} from`, "m").test(header));
}
check("Header: lazy dialogs are wrapped in Suspense", (header.match(/<Suspense fallback=\{null\}>/g) || []).length >= 3);

// Review M1: each lazy dialog sits in a LazyDialogBoundary (Header renders
// outside the app ErrorBoundary; a stale chunk must not blank the page).
for (const name of ["JobsDialog", "PortfolioVisitorsModal", "NotificationsDialog"]) {
    const at = header.search(new RegExp(`<${name}\\b`));
    const before = at < 0 ? "" : header.slice(0, at);
    check(`Header: ${name} is inside a LazyDialogBoundary`, at >= 0 && before.lastIndexOf("<LazyDialogBoundary") > before.lastIndexOf("</LazyDialogBoundary>"));
}
const boundary = readFileSync("src/components/LazyDialogBoundary/LazyDialogBoundary.tsx", "utf8");
check("boundary: componentDidCatch calls handleChunkError (guarded reload once)", /componentDidCatch\([^)]*\)[^{]*\{[\s\S]{0,200}handleChunkError\(error\)/.test(boundary));
check("boundary: getDerivedStateFromError keeps the error local", /static getDerivedStateFromError/.test(boundary));
const {fallbackFor, shouldReset} = await import("../components/LazyDialogBoundary/LazyDialogBoundary.tsx");
check("boundary: ok → the dialog", fallbackFor(false, true) === "children" && fallbackFor(false, false) === "children");
check("boundary: failed + open → a note (not a blank page)", fallbackFor(true, true) === "note");
check("boundary: failed + closed → nothing", fallbackFor(true, false) === "none");
check("boundary: reopening resets the error", shouldReset(true, false, true) && !shouldReset(true, true, true) && !shouldReset(false, false, true));

if (failures > 0) {
    console.log(`\n${failures} failure(s)`);
    process.exit(1);
}
console.log("\nall lazyChunks checks passed");
