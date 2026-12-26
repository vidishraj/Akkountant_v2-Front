// Checks for ak-wzyv: attachments flag in chat history + same-tick confirm guard.
//   npx esbuild src/components/AgentChat/apiHistory.check.ts --bundle --platform=node --format=esm \
//     --packages=external --outfile=node_modules/.cache/apiHistory.check.mjs && node node_modules/.cache/apiHistory.check.mjs
import { readFileSync } from "node:fs";
import { historyMessageForApi } from "./apiHistory.ts";

let failures = 0;
const check = (label: string, actual: unknown, expected: unknown): void => {
  if (JSON.stringify(actual) === JSON.stringify(expected)) {
    console.log(`ok   ${label}`);
    return;
  }
  failures += 1;
  console.log(`FAIL ${label}: got ${JSON.stringify(actual)}, want ${JSON.stringify(expected)}`);
};

// (1) history flag (synthetic thread)
const att = { id: "att-1", name: "synthetic.pdf" };
check("user turn with attachments → attachments: true, no ids/names",
  historyMessageForApi({ role: "user", content: "Summarise this", attachments: [att] }),
  { role: "user", content: "Summarise this", attachments: true });
check("user turn without attachments → no flag",
  historyMessageForApi({ role: "user", content: "Hi" }), { role: "user", content: "Hi" });
check("empty attachments list → no flag",
  historyMessageForApi({ role: "user", content: "Hi", attachments: [] }), { role: "user", content: "Hi" });
check("assistant turn never flagged",
  historyMessageForApi({ role: "assistant", content: "Done", attachments: [att] }), { role: "assistant", content: "Done" });
check("assistant file blocks → text only, in order",
  historyMessageForApi({ role: "assistant", content: [{ type: "text", text: "Here " }, { type: "file_attachment" }, { type: "text", text: "it is" }] }),
  { role: "assistant", content: "Here it is" });

// Wiring (static)
const chat = readFileSync("src/components/AgentChat/AgentChat.tsx", "utf8");
// fkqi F36: via historyForApi, which leaves out only local error turns.
const apiHist = readFileSync("src/components/AgentChat/apiHistory.ts", "utf8");
check("buildMessagesForAPI maps every message through historyMessageForApi",
  /buildMessagesForAPI = useCallback\([\s\S]{0,300}return historyForApi\(messages\);/.test(chat)
  && apiHist.includes("return messages.filter((m) => !m.failed).map(historyMessageForApi);"), true);

// (2) same-tick confirm guard
const hc = chat.slice(chat.indexOf("const handleConfirm = useCallback"), chat.indexOf("const renderProposalRecord"));
check("handleConfirm returns when a decision is already in flight, then claims it",
  /if \(decisionInFlightRef\.current\) return;\s*decisionInFlightRef\.current = true;/.test(hc), true);
check("guard is claimed before any send or queue change",
  hc.indexOf("decisionInFlightRef.current = true") > 0 && hc.indexOf("decisionInFlightRef.current = true") < hc.indexOf("sendMessage(")
    && hc.indexOf("decisionInFlightRef.current = true") < hc.indexOf("setProposals("), true);
check("guard released on a render with no reply streaming",
  /useEffect\(\(\) => \{\s*if \(!isLoading\) decisionInFlightRef\.current = false;\s*\}\);/.test(chat), true);

if (failures > 0) {
  console.log(`\n${failures} apiHistory check(s) FAILED`);
  process.exit(1);
}
console.log("\nAll apiHistory checks passed");
