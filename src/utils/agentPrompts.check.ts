// Regression check for ak-0l9f (ak-v7mb suggestion inventory): the app must
// not offer the assistant prompts no tool can fulfil. Scans every source file
// under src/ for the retired phrasings. No test runner:
//   npx esbuild src/utils/agentPrompts.check.ts --bundle --platform=node --format=esm \
//     --outfile=/tmp/agentPrompts.check.mjs && node /tmp/agentPrompts.check.mjs
import {readdirSync, readFileSync, statSync} from "node:fs";
import {join} from "node:path";

// Each entry: a phrase that only appeared in a no-tool prompt. Matched
// case-insensitively against source text (comments included, so a retired
// prompt can't come back hidden in a string built across lines).
const RETIRED: [string, string][] = [
    ["open the receipt scanner", "no tool opens a receipt scanner"],
    ["trigger the statement importer", "importing is ingest_statement_attachment (attach a PDF in chat)"],
    ["attach a file from my files vault", "no tool attaches a vault file to a transaction"],
    ["to an investment holding.", "no tool links a transaction to a holding"],
    ["show my unreconciled transactions", "no unreconciled-list tool"],
    ["realized p&l this fiscal year", "fetch_realized_pnl has no fiscal-year filter"],
    ["which banks have i opted into", "fetch_opted_banks lists supported banks, not the user's"],
    ["help me reconcile my open kite trades", "no reconcile tool"],
    ["what should i act on first today", "no tool reads the digest"],
    // ak-0l9f r2: Home quick-start still linked to a scanner that isn't there.
    ['label: "scan a receipt"', "no receipt scanner anywhere (Home quick-start)"],
];

const SELF = "agentPrompts.check.ts";
const files: string[] = [];
const walk = (dir: string): void => {
    for (const name of readdirSync(dir)) {
        const p = join(dir, name);
        if (statSync(p).isDirectory()) walk(p);
        else if (/\.(tsx?|jsx?)$/.test(name) && !name.endsWith(SELF)) files.push(p);
    }
};
walk(join(process.cwd(), "src"));

let failures = 0;
const check = (label: string, ok: boolean, detail = ""): void => {
    if (ok) {
        console.log(`ok   ${label}`);
        return;
    }
    failures += 1;
    console.log(`FAIL ${label}${detail ? `: ${detail}` : ""}`);
};

check("scanned the source tree", files.length > 50, `only ${files.length} files found (run from the repo root)`);
for (const [phrase, why] of RETIRED) {
    const hits = files.filter((f) => readFileSync(f, "utf8").toLowerCase().includes(phrase));
    check(`retired prompt absent: "${phrase}" (${why})`, hits.length === 0, hits.join(", "));
}

if (failures > 0) {
    console.log(`\n${failures} agentPrompts check(s) FAILED`);
    process.exit(1);
}
console.log("\nAll agentPrompts checks passed");
