// Checks for utils/agentCommandTarget.ts (ak-8yzz). No test runner:
//   npx esbuild src/utils/agentCommandTarget.check.ts --bundle --platform=node --format=esm \
//     --outfile=/tmp/agentCommandTarget.check.mjs && node /tmp/agentCommandTarget.check.mjs
import {commandIsFor, MAIN_AGENT} from "./agentCommandTarget.ts";
import type {AgentType} from "../services/agentService.ts";

let failures = 0;
const check = (label: string, actual: unknown, expected: unknown): void => {
    if (JSON.stringify(actual) === JSON.stringify(expected)) {
        console.log(`ok   ${label}`);
        return;
    }
    failures += 1;
    console.log(`FAIL ${label}: got ${JSON.stringify(actual)}, want ${JSON.stringify(expected)}`);
};
const domains: AgentType[] = ["investment", "transaction", "freelance"];

check("main constant", MAIN_AGENT, "main");
check("untargeted (every pre-ak-8yzz caller) → the page's drawer", domains.map((d) => commandIsFor(undefined, d)), [true, true, true]);
check("untargeted → never the main Assistant", commandIsFor(undefined, "main"), false);
check("target main → only main", [commandIsFor("main", "main"), ...domains.map((d) => commandIsFor("main", d))], [true, false, false, false]);
check("target a domain → only that drawer",
    domains.map((t) => [commandIsFor(t, "main"), ...domains.map((d) => commandIsFor(t, d))]),
    [[false, true, false, false], [false, false, true, false], [false, false, false, true]]);

if (failures > 0) {
    console.log(`\n${failures} agentCommandTarget check(s) FAILED`);
    process.exit(1);
}
console.log("\nAll agentCommandTarget checks passed");
