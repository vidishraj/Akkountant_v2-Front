// Checks for ak-71dv files-finish: the identity-download watermark purpose.
// No test runner:
//   npx esbuild src/utils/vaultWatermark.check.ts --bundle --platform=node --format=esm \
//     --outfile=node_modules/.cache/vaultWatermark.check.mjs && node node_modules/.cache/vaultWatermark.check.mjs
import {readFileSync} from "node:fs";
import {
    cleanWatermarkPurpose,
    DEFAULT_WATERMARK,
    WATERMARK_PURPOSE_MAX,
    watermarkStamp,
} from "./vaultWatermark.ts";

let failures = 0;
const check = (label: string, actual: unknown, expected: unknown): void => {
    if (JSON.stringify(actual) === JSON.stringify(expected)) {
        console.log(`ok   ${label}`);
        return;
    }
    failures += 1;
    console.log(`FAIL ${label}: got ${JSON.stringify(actual)}, want ${JSON.stringify(expected)}`);
};

const WINANSI = /^[\x20-\x7E\u00A0-\u00FF\u00B7\u2013\u2014\u2018\u2019\u201C\u201D\u2026]*$/;

check("empty purpose falls back to the default stamp",
    watermarkStamp("", "23 Dec 2026"), `${DEFAULT_WATERMARK} · 23 Dec 2026 · not for re-share`);
check("whitespace-only purpose falls back too",
    watermarkStamp("   \n\t ", "23 Dec 2026").startsWith(DEFAULT_WATERMARK), true);
check("typed purpose leads the stamp",
    watermarkStamp("For visa application — Nov 2026", "23 Dec 2026"),
    "For visa application — Nov 2026 · 23 Dec 2026 · not for re-share");
check("multi-line input collapses to one line",
    cleanWatermarkPurpose("  For\nthe   bank \r\n KYC "), "For the bank KYC");
check("characters Helvetica cannot draw become ?",
    cleanWatermarkPurpose("Visa ✈ 申請 😀"), "Visa ? ?? ?");
check("Latin-1 and typographic marks survive",
    cleanWatermarkPurpose("Café “KYC” – re-issue…"), "Café “KYC” – re-issue…");
const long = cleanWatermarkPurpose("x".repeat(500));
check("purpose is capped", long.length, WATERMARK_PURPOSE_MAX);
check("stamp is always WinAnsi-safe",
    WINANSI.test(watermarkStamp("ID 🔒 for 銀行 · ok", "23 Dec 2026")), true);

// Wiring: the dialog uses the design's copy and feeds the purpose to the stamp.
const src = readFileSync("src/pages/Files/Files.tsx", "utf8");
check("dialog asks what the watermark is for", src.includes("Watermark — what's it for?"), true);
check("dialog offers the original via a checkbox",
    src.includes("Download the original without a watermark"), true);
check("purpose input is capped at the util max", src.includes("maxLength={WATERMARK_PURPOSE_MAX}"), true);
check("stamp is built from the typed purpose",
    src.includes("watermarkStamp(watermarkPurpose, watermarkDateIst())"), true);
check("no hard-coded stamp text left in Files.tsx", src.includes('"COPY FOR OVERSEER'), false);

if (failures > 0) {
    console.log(`\n${failures} vaultWatermark check(s) FAILED`);
    process.exit(1);
}
console.log("\nAll vaultWatermark checks passed");
