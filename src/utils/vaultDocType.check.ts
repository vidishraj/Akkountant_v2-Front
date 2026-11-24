// Checks for utils/vaultDocType.ts (ak-aukp). No test runner; run:
//   npx esbuild src/utils/vaultDocType.check.ts --bundle --platform=node \
//     --format=esm --outfile=node_modules/.cache/vaultDocType.check.mjs \
//     && node node_modules/.cache/vaultDocType.check.mjs
// Synthetic filenames only.
import {labelSuggestion, vaultCardTitle, vaultDocType} from "./vaultDocType.ts";

let failures = 0;
const check = (label: string, actual: unknown, expected: unknown): void => {
    if (JSON.stringify(actual) === JSON.stringify(expected)) {
        console.log(`ok   ${label}`);
        return;
    }
    failures += 1;
    console.log(`FAIL ${label}: got ${JSON.stringify(actual)}, want ${JSON.stringify(expected)}`);
};

const t = (original_filename: string, label = "", file_extension = "") => vaultDocType({original_filename, label, file_extension}).name;
check("Aadhar (misspelt) → Aadhaar", t("Aadhar.pdf"), "Aadhaar");
check("PAN card png", t("PAN_Card_X.png"), "PAN card");
check("passport", t("Passport-_X.pdf"), "Passport");
check("passport-size photo is a photo, not a passport", t("image1.jpeg", "Passport size pi"), "Photo");
check("DL", t("DL.pdf"), "Driving licence");
check("insurance policy by label", t("Policy-6045.pdf", "Bullet insurance policy"), "Insurance policy");
check("tax zip by name", t("tax-fy2026.zip"), "Tax document");
check("plain zip", t("bundle.zip", "", "zip"), "Archive");
check("unknown pdf", t("notes.pdf", "", "pdf"), "PDF");
check("glyph: DL → car", vaultDocType({original_filename: "DL.pdf"}).glyph, "ph-car-profile");
check("glyph: passport → airplane", vaultDocType({original_filename: "passport.pdf"}).glyph, "ph-airplane-tilt");

check("suggest when unlabeled", labelSuggestion({original_filename: "Aadhar.pdf"}), "Aadhaar");
check("no suggestion when labeled", labelSuggestion({original_filename: "Aadhar.pdf", label: "Aadhaar"}), null);
check("no suggestion for photos", labelSuggestion({original_filename: "photo.jpg"}), null);

check("title prefers label", vaultCardTitle({original_filename: "DL.pdf", label: "Driving License"}, false), "Driving License");
check("names shown: filename when no label", vaultCardTitle({original_filename: "Aadhar.pdf"}, false), "Aadhar.pdf");
check("names hidden: type name, never the filename", vaultCardTitle({original_filename: "PAN_Card_SOMEONE.png"}, true), "PAN card");

if (failures > 0) {
    console.log(`\n${failures} vaultDocType check(s) FAILED`);
    process.exit(1);
}
console.log("\nAll vaultDocType checks passed");
