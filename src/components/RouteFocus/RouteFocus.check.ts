// Checks for RouteFocus.pageNameFor (ak-glom). No test runner:
//   npx esbuild src/components/RouteFocus/RouteFocus.check.ts --bundle --platform=node --format=esm \
//     --outfile=node_modules/.cache/routeFocus.check.mjs && node node_modules/.cache/routeFocus.check.mjs
import {pageNameFor} from "./RouteFocus.tsx";

let failures = 0;
const check = (label: string, actual: unknown, expected: unknown): void => {
    if (JSON.stringify(actual) === JSON.stringify(expected)) {
        console.log(`ok   ${label}`);
        return;
    }
    failures += 1;
    console.log(`FAIL ${label}: got ${JSON.stringify(actual)}, want ${JSON.stringify(expected)}`);
};

check("routes → announced names",
    ["/home", "/transactions", "/investments", "/investments/stocks", "/freelance", "/files", "/wealth-digest", "/login", "/", "/nope"].map(pageNameFor),
    ["Home", "Transactions", "Investments", "Investment detail", "Freelance", "Files", "Wealth Digest", "Sign in", "Akkountant", "Page"]);

if (failures > 0) {
    console.log(`\n${failures} RouteFocus check(s) FAILED`);
    process.exit(1);
}
console.log("\nAll RouteFocus checks passed");
