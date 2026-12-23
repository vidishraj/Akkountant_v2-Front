// Checks for ak-71dv files-names-hidden (design Files.dc.html "Names hidden").
// No test runner:
//   npx esbuild src/pages/Files/filesNames.check.ts --bundle --platform=node --format=esm \
//     --outfile=node_modules/.cache/filesNames.check.mjs && node node_modules/.cache/filesNames.check.mjs
import {readFileSync} from "node:fs";
import {vaultCardTitle} from "../../utils/vaultDocType.ts";

let failures = 0;
const check = (label: string, actual: unknown, expected: unknown): void => {
    if (JSON.stringify(actual) === JSON.stringify(expected)) {
        console.log(`ok   ${label}`);
        return;
    }
    failures += 1;
    console.log(`FAIL ${label}: got ${JSON.stringify(actual)}, want ${JSON.stringify(expected)}`);
};

// Synthetic files only.
const unlabelled = {original_filename: "PAN_Card_SOMEONE.png", file_extension: "png"};
const pdf = {original_filename: "scan_0042.pdf", file_extension: "pdf"};
const labelled = {original_filename: "DL_front_SOMEONE.jpg", label: "Driving licence"};
check("hidden: unlabelled identity file reads as its type", vaultCardTitle(unlabelled, true), "PAN card");
check("hidden: never the raw filename", vaultCardTitle(pdf, true) === pdf.original_filename, false);
check("hidden: a typed label still wins", vaultCardTitle(labelled, true), "Driving licence");
check("shown: the real filename", vaultCardTitle(pdf, false), "scan_0042.pdf");

// Files.tsx: every place a file is NAMED goes through nameOf (the toggle),
// and the toggle defaults to hidden. original_filename may remain only in the
// search haystack, the download filename, nameOf's own type, and the
// names-shown branch of a `namesHidden ? … : …` (list sub, peek footnote).
const src = readFileSync("src/pages/Files/Files.tsx", "utf8");
const lines = src.split("\n");
const allowed = (l: string): boolean =>
    /triggerBlobDownload|^\s*file\.original_filename,\s*$/.test(l) // download name (own line inside the call)
    || /\(f\.original_filename \|\| ''\)/.test(l) // search haystack
    || /original_filename\?: string \| null/.test(l) // nameOf's parameter type
    || /namesHidden \?[^:]+:.*original_filename/.test(l); // only in names-shown mode (list sub, peek footnote)
const stray = lines
    .map((l, i) => ({l, n: i + 1}))
    .filter(({l}) => l.includes("original_filename") && !allowed(l))
    .map(({n, l}) => `${n}: ${l.trim()}`);
check("no displayed original_filename outside nameOf", stray, []);
check("toggle defaults to hidden (coversOff starts false)", /useState\(false\);\s*\/\/ ak-71dv|const \[coversOff, setCoversOff\] = useState\(false\)/.test(src), true);
check("names follow the toggle", /const namesHidden = !coversOff;/.test(src) && /vaultCardTitle\(f, namesHidden\)/.test(src), true);
check("toggle uses the design's labels", src.includes("'Names shown' : 'Names hidden'"), true);
check("permanent delete tells same-type files apart (upload date + size)", /Uploaded \{activityDate\(hardDeleteFile\.created_at\)/.test(src) && /formatFileSize\(hardDeleteFile\.file_size\)/.test(src), true);
check("no card title pinned to names shown", src.includes("vaultCardTitle(file, false)"), false);

if (failures > 0) {
    console.log(`\n${failures} filesNames check(s) FAILED`);
    process.exit(1);
}
console.log("\nAll filesNames checks passed");
