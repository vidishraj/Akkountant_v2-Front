// Checks for utils/draftInput.ts (ak-71dv slice 5 follow-up). No test runner:
//   npx esbuild src/utils/draftInput.check.ts --bundle --platform=node --format=esm \
//     --outfile=node_modules/.cache/draftInput.check.mjs && node node_modules/.cache/draftInput.check.mjs
import {appendDraft} from "./draftInput.ts";

let failures = 0;
const check = (label: string, actual: unknown, expected: unknown): void => {
    if (JSON.stringify(actual) === JSON.stringify(expected)) {
        console.log(`ok   ${label}`);
        return;
    }
    failures += 1;
    console.log(`FAIL ${label}: got ${JSON.stringify(actual)}, want ${JSON.stringify(expected)}`);
};

const draft = "Draft a follow-up email for invoice INV-SYN-001";

check("empty input → the draft", appendDraft("", draft), draft);
check("whitespace-only input → the draft", appendDraft("   \n", draft), draft);
check("half-typed text is kept, draft appended with one space",
    appendDraft("also mention the", draft), `also mention the ${draft}`);
check("trailing space not doubled", appendDraft("also mention the ", draft), `also mention the ${draft}`);
check("trailing newline collapsed to one space", appendDraft("note:\n", draft), `note: ${draft}`);
check("draft is trimmed", appendDraft("hi", `  ${draft}  `), `hi ${draft}`);
check("same suggestion tapped twice is not duplicated", appendDraft(appendDraft("", draft), draft), draft);
check("already appended once is not appended again",
    appendDraft(`also mention the ${draft}`, draft), `also mention the ${draft}`);
check("empty draft leaves the input untouched", appendDraft("keep me ", "   "), "keep me ");

if (failures > 0) {
    console.log(`\n${failures} draftInput check(s) FAILED`);
    process.exit(1);
}
console.log("\nAll draftInput checks passed");
