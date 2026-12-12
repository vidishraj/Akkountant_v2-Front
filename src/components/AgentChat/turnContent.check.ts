// Checks for AgentChat/turnContent.ts (ak-ds0q review M1). No test runner:
//   npx esbuild src/components/AgentChat/turnContent.check.ts --bundle --platform=node --format=esm \
//     --outfile=node_modules/.cache/turnContent.check.mjs && node node_modules/.cache/turnContent.check.mjs
import { assistantTurnContent } from "./turnContent.ts";

let failures = 0;
const check = (label: string, actual: unknown, expected: unknown): void => {
  if (JSON.stringify(actual) === JSON.stringify(expected)) {
    console.log(`ok   ${label}`);
    return;
  }
  failures += 1;
  console.log(`FAIL ${label}: got ${JSON.stringify(actual)}, want ${JSON.stringify(expected)}`);
};

type B = { type: string; text?: string; name?: string };
const text: B = { type: "text", text: "Here is your summary" };
const file: B = { type: "file_attachment", name: "report.pdf" };

check("partial text survives an early close", assistantTurnContent([text], "Here is your summ"), "Here is your summ");
check("files keep the interleaved blocks", assistantTurnContent([text, file], "Here is your summary"), [text, file]);
check("nothing streamed → nothing committed", assistantTurnContent([], ""), null);
check("text blocks only → plain string (legacy shape)", assistantTurnContent([text], "Here is your summary"), "Here is your summary");
const blocks = [file];
const out = assistantTurnContent(blocks, "") as B[];
check("returns a copy, not the live accumulator", out !== blocks && out.length === 1, true);

if (failures > 0) {
  console.log(`\n${failures} turnContent check(s) FAILED`);
  process.exit(1);
}
console.log("\nAll turnContent checks passed");
