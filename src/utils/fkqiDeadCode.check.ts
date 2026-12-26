// Checks for ak-fkqi slice 2, F39 dead code: the deleted pieces stay gone.
//   scripts/run-checks src/utils/fkqiDeadCode.check.ts
import {existsSync, readFileSync} from "node:fs";

let failures = 0;
const check = (label: string, actual: unknown, expected: unknown): void => {
    if (JSON.stringify(actual) === JSON.stringify(expected)) {
        console.log(`ok   ${label}`);
        return;
    }
    failures += 1;
    console.log(`FAIL ${label}: got ${JSON.stringify(actual)}, want ${JSON.stringify(expected)}`);
};

check("unrouted pages / components deleted",
    ["src/pages/Jobs/Jobs.tsx", "src/components/KiteAuth/KiteAuth.tsx", "src/components/ClearFilterComponent.tsx"].map(existsSync), [false, false, false]);

const txSvc = readFileSync("src/services/transactionService.ts", "utf8");
check("unused transactionService helpers deleted",
    ["triggerEmailCheck", "getEmailScanStatus", "triggerStatementCheck", "fetchStatementPeriods"].filter((fn) => txSvc.includes(`function ${fn}(`)), []);

const agentSvc = readFileSync("src/services/agentService.ts", "utf8");
const chat = readFileSync("src/components/AgentChat/AgentChat.tsx", "utf8");
check("createConversation deleted (the BE auto-creates on the first turn)", agentSvc.includes("function createConversation("), false);
check("partial_assistant (never sent by the BE) handled nowhere",
    [agentSvc.includes("partial_assistant"), chat.includes("partialAssistantRef"), agentSvc.includes("onPartialAssistant")], [false, false, false]);
check("stepText deleted", readFileSync("src/components/AgentChat/consultStep.ts", "utf8").includes("function stepText("), false);

const tx = readFileSync("src/pages/Transactions/Transactions.tsx", "utf8");
const ifaces = readFileSync("src/utils/interfaces.ts", "utf8");
check("Filter.tag (the BE reads `tags`; the month went nowhere) removed",
    [tx.includes("tag: state.month"), /export interface Filter \{[^}]*\btag\?: string;/.test(ifaces)], [false, false]);

if (failures > 0) {
    console.log(`\n${failures} fkqiDeadCode check(s) FAILED`);
    process.exit(1);
}
console.log("\nAll fkqiDeadCode checks passed");
