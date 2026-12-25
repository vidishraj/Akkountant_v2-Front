// ak-86w4 (audit ak-fkqi F11): the main Assistant can write and delete
// (BE MAIN_WRITE_TOOL_NAMES), each behind a confirm card; its subtitle must
// not tell the user it makes no changes.
//   npx esbuild src/components/AgentChat/mainSubtitle.check.ts --bundle --platform=node --format=esm \
//     --outfile=/tmp/c.mjs && node /tmp/c.mjs
import {readFileSync} from "node:fs";

let failures = 0;
const check = (label: string, actual: unknown, expected: unknown): void => {
    if (JSON.stringify(actual) === JSON.stringify(expected)) {
        console.log(`ok   ${label}`);
        return;
    }
    failures += 1;
    console.log(`FAIL ${label}: got ${JSON.stringify(actual)}, want ${JSON.stringify(expected)}`);
};

const src = readFileSync("src/components/AgentChat/AgentChat.tsx", "utf8");
const block = src.slice(src.indexOf("const AGENT_SUBTITLES"), src.indexOf("};", src.indexOf("const AGENT_SUBTITLES")));
const line = (block.match(/^\s*main:\s*"([^"]*)",/m) ?? [])[1] ?? "";
check("main subtitle found", line.length > 0, true);
check("no read-only claim", /no changes|read-only|never changes/i.test(line), false);
check("says changes need a confirm", /only after you confirm/.test(line), true);

if (failures > 0) {
    console.log(`\n${failures} check(s) failed`);
    process.exit(1);
}
console.log("\nall mainSubtitle checks passed");
