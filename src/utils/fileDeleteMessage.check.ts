// Checks for utils/fileDeleteMessage.ts (ak-nqvt). No test runner:
//   npx esbuild src/utils/fileDeleteMessage.check.ts --bundle --platform=node --format=esm \
//     --outfile=node_modules/.cache/fileDeleteMessage.check.mjs && node node_modules/.cache/fileDeleteMessage.check.mjs
import {fileDeletedMessage, transferLinksRemoved} from "./fileDeleteMessage.ts";

let failures = 0;
const check = (label: string, actual: unknown, expected: unknown): void => {
    if (JSON.stringify(actual) === JSON.stringify(expected)) {
        console.log(`ok   ${label}`);
        return;
    }
    failures += 1;
    console.log(`FAIL ${label}: got ${JSON.stringify(actual)}, want ${JSON.stringify(expected)}`);
};

const PLAIN = "File deleted successfully.";
check("field absent (older server) → plain message", fileDeletedMessage({message: "File deleted successfully"}), PLAIN);
check("no body → plain message", [fileDeletedMessage(undefined), fileDeletedMessage(null), fileDeletedMessage("ok")], [PLAIN, PLAIN, PLAIN]);
check("zero links → plain message", fileDeletedMessage({transfer_links_removed: 0}), PLAIN);
check("one link → singular note", fileDeletedMessage({transfer_links_removed: 1}),
    "File deleted successfully. 1 transfer pairing removed; the matching entries in other accounts now show as regular transactions.");
check("several links → plural note", fileDeletedMessage({transfer_links_removed: 3}),
    "File deleted successfully. 3 transfer pairings removed; the matching entries in other accounts now show as regular transactions.");
check("invalid values ignored", [transferLinksRemoved({transfer_links_removed: "2"}), transferLinksRemoved({transfer_links_removed: -1}), transferLinksRemoved({transfer_links_removed: 1.5}), transferLinksRemoved({transfer_links_removed: null})], [0, 0, 0, 0]);

if (failures > 0) {
    console.log(`\n${failures} fileDeleteMessage check(s) FAILED`);
    process.exit(1);
}
console.log("\nAll fileDeleteMessage checks passed");
