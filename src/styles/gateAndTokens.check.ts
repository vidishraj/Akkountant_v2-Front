// Checks for the FE styling bundle ak-2ti9 / ak-2kb6 / ak-d4id / ak-270y. No test runner:
//   npx esbuild src/styles/gateAndTokens.check.ts --bundle --platform=node --format=esm \
//     --packages=external --outfile=node_modules/.cache/gateAndTokens.check.mjs && node node_modules/.cache/gateAndTokens.check.mjs
import {readFileSync} from "node:fs";
import {parseCssColor, WATERMARK_FALLBACK, watermarkColor} from "../utils/watermarkColor.ts";

let failures = 0;
const check = (label: string, actual: unknown, expected: unknown): void => {
    if (JSON.stringify(actual) === JSON.stringify(expected)) {
        console.log(`ok   ${label}`);
        return;
    }
    failures += 1;
    console.log(`FAIL ${label}: got ${JSON.stringify(actual)}, want ${JSON.stringify(expected)}`);
};
const read = (p: string): string => readFileSync(p, "utf8");
const noComments = (s: string): string => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/[^\n]*/g, "");

// ak-2ti9: one destructive gate, included by the five modules that used identical copies.
const GATE_MODULES = [
    "src/components/InvoiceSigner/InvoiceSigner.module.scss",
    "src/components/DocumentSigner/DocumentSigner.module.scss",
    "src/components/CustomerManager/CustomerManager.module.scss",
    "src/components/InvoiceCreator/InvoiceForm.module.scss",
    "src/components/InvoiceManager/InvoiceManager.module.scss",
];
const GATE_CLASSES = ["dialogBackdrop", "confirmDialog", "confirmKicker", "confirmTitle", "confirmBody", "confirmActions", "confirmYesDestructive"];
const partial = noComments(read("src/styles/_destructiveGate.scss"));
check("partial defines every gate class inside the mixin",
    /@mixin destructive-gate \{/.test(partial) && GATE_CLASSES.every((c) => new RegExp(`\\n\\s+\\.${c}\\s*\\{`).test(partial)), true);
check("partial keeps the loss accent and the stacking order",
    [partial.includes("oklch(0.74 0.15 25)"), /z-index:\s*1200/.test(partial), /z-index:\s*1210/.test(partial)], [true, true, true]);
for (const m of GATE_MODULES) {
    const s = noComments(read(m));
    check(`${m.split("/").pop()}: uses + includes the gate, no local copy`,
        [/@use "(\.\.\/)+styles\/destructiveGate" as gate;/.test(s), (s.match(/@include gate\.destructive-gate;/g) ?? []).length,
            GATE_CLASSES.filter((c) => new RegExp(`(^|\\n)\\.${c}\\s*\\{`).test(s))], [true, 1, []]);
}

// ak-2kb6: the signature page backdrop is a light surface, not the foreground token.
const placer = noComments(read("src/components/InvoiceSigner/SignaturePlacer.module.scss"));
const wrapper = /\.pdfPreviewWrapper\s*\{([^}]*)\}/.exec(placer)?.[1] ?? "";
check("signature backdrop: light neutral surface, not --color-text",
    [/background-color:\s*var\(--color-neutral-200\)/.test(wrapper), /var\(--color-text\)/.test(wrapper)], [true, false]);

// ak-d4id: watermark colour from --color-accent.
check("parse #rrggbb", parseCssColor(" #9184D9 "), {css: "#9184d9", r: 145 / 255, g: 132 / 255, b: 217 / 255});
check("parse #rgb and rgb()", [parseCssColor("#98d")?.css, parseCssColor("rgb(145, 132, 217)")?.css, parseCssColor("rgba(145 132 217 / 0.5)")?.css], ["#9988dd", "#9184d9", "#9184d9"]);
check("junk is not a colour", [parseCssColor(""), parseCssColor("var(--x)"), parseCssColor("#12345"), parseCssColor("rgb(300, 0, 0)")], [null, null, null, null]);
check("no DOM: falls back to today's accent", watermarkColor().css, WATERMARK_FALLBACK);
check("the fallback is the token's value in nocturne.css",
    new RegExp(`--color-accent:\\s*${WATERMARK_FALLBACK}`, "i").test(read("src/styles/nocturne.css")), true);
const files = read("src/pages/Files/Files.tsx");
check("Files watermark: pdf-lib + canvas read the token, no colour literals",
    [files.includes("color: rgb(accent.r, accent.g, accent.b)"), files.includes("ctx.fillStyle = watermarkColor().css;"),
        /rgb\(0\.57, 0\.52, 0\.85\)/.test(files), files.includes("'#9184d9'")], [true, true, false, false]);

// ak-270y: city + ISP keep one width masked or revealed.
const visitors = read("src/components/PortfolioVisitorsModal/PortfolioVisitorsModal.tsx");
const visitorsCss = noComments(read("src/components/PortfolioVisitorsModal/PortfolioVisitorsModal.module.scss"));
const fixed = /\.piiFixedCell\s*\{([^}]*)\}/.exec(visitorsCss)?.[1] ?? "";
check("fixed cell: width = min = max, ellipsis",
    ["width: 150px", "min-width: 150px", "max-width: 150px", "text-overflow: ellipsis"].map((d) => fixed.includes(d)), [true, true, true, true]);
check("city and ISP cells use it (masked and revealed)",
    (visitors.match(/<td className=\{style\.piiFixedCell\} title=\{revealed && v\.(city|isp) \? v\.(city|isp) : undefined\}>/g) ?? []).length, 2);

if (failures > 0) {
    console.log(`\n${failures} gateAndTokens check(s) FAILED`);
    process.exit(1);
}
console.log("\nAll gateAndTokens checks passed");
