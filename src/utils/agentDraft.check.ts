// Checks for ak-71dv slice 5 (Overseer decision): tapping a suggested prompt
// fills the Assistant input and waits for Send — one assert per entry point.
// No test runner:
//   npx esbuild src/utils/agentDraft.check.ts --bundle --platform=node --format=esm \
//     --outfile=node_modules/.cache/agentDraft.check.mjs && node node_modules/.cache/agentDraft.check.mjs
import {readFileSync} from "node:fs";
import {draftCommand} from "./agentDraft.ts";

let failures = 0;
const check = (label: string, ok: boolean): void => {
    if (ok) { console.log(`ok   ${label}`); return; }
    failures += 1;
    console.log(`FAIL ${label}`);
};
const read = (p: string): string => readFileSync(p, "utf8");
/** Body of `const <name> = ...` up to the first blank line. */
const fnBody = (src: string, name: string): string => {
    const i = src.indexOf(`const ${name} =`);
    if (i < 0) return "";
    const j = src.indexOf("\n\n", i);
    return src.slice(i, j < 0 ? undefined : j);
};

// The command itself.
const c = draftCommand("What's my MF allocation right now?");
check("draftCommand is a draft, never a send", c.type === "draft_message" && c.payload === "What's my MF allocation right now?");
check("draftCommand carries a target only when given", !("target" in c) && draftCommand("x", "main").target === "main");

// The drawer: a draft fills the input and does not call sendMessage.
const chat = read("src/components/AgentChat/AgentChat.tsx");
const draftBranch = chat.slice(chat.indexOf('command.type === "draft_message"'), chat.indexOf('command.type === "open_drawer"'));
check("AgentChat handles draft_message", draftBranch.length > 0);
// ak-msgr: the draft fills the input by APPENDING to any half-typed text
// (rules pinned in draftInput.check); it must not replace it outright.
check("AgentChat draft fills the input (appended, not replaced)",
    draftBranch.includes("const draft = command.payload")
    && draftBranch.includes("setInputText((cur) => appendDraft(cur, draft))")
    && !draftBranch.includes("setInputText(command.payload)"));
check("AgentChat draft never sends", !draftBranch.includes("sendMessage("));
check("bridge type lists draft_message", read("src/contexts/AgentChatBridgeContext.tsx").includes('"draft_message"'));

// Entry point 1 — Home sample prompts fill the Ask bar (typed Enter still sends).
const home = read("src/pages/Home/Home.tsx");
check("Home: sample prompt chip fills the Ask bar", home.includes("onClick={() => fillOmni(p.label)}"));
check("Home: fillOmni only sets + focuses, never submits",
    /const fillOmni = [\s\S]*?setOmni\(text\)[\s\S]*?focus\(\)/.test(home) && !fnBody(home, "fillOmni").includes("omniSubmit"));

// Entry point 2 — Wealth Digest chips / Ask about this.
const digest = read("src/pages/WealthDigest/WealthDigest.tsx");
const digestAsk = fnBody(digest, "askAssistant");
check("Digest: askAssistant drafts", digestAsk.includes("draftCommand(text)") && !digestAsk.includes("send_message"));

// Entry point 3 — Investments (landing tiles, asset page, Stocks rail, EPG add).
const inv = fnBody(read("src/pages/Investments/InvestmentsLanding.tsx"), "askAssistant");
check("Investments landing: askAssistant drafts", inv.includes("draftCommand(") && !inv.includes("send_message"));
const msn = fnBody(read("src/components/MSNHome/MSNHome.tsx"), "askAssistant");
check("Investments asset page: askAssistant drafts", msn.includes("draftCommand(") && !msn.includes("send_message"));
const rail = read("src/components/MSNHome/StocksRail.tsx");
check("Stocks rail: 'Reconcile with the assistant' drafts", rail.includes("setCommand(draftCommand(") && !rail.includes("send_message"));
const epg = read("src/components/EPGHomeComponent/EPGHome.tsx");
check("EPG asset page: Add drafts", epg.includes("setCommand(draftCommand(add.prompt))") && !epg.includes("send_message"));

// Entry point 4 — Transactions +Add menu.
const tx = read("src/pages/Transactions/Transactions.tsx");
check("Transactions +Add menu drafts", tx.includes("<AddMenu onPick={draftAgent}/>"));
check("Transactions draftAgent uses draftCommand", fnBody(tx, "draftAgent").includes("draftCommand(payload)"));

// Entry point 5 — Transactions chips (omni chips + detail-drawer prompt).
const omni = tx.slice(tx.indexOf("const AgentOmniBar"), tx.indexOf("const AddMenu"));
check("Transactions omni chips fill the input", omni.includes("onClick={() => fill(p)}") && !omni.includes("onClick={() => send(p)}"));
check("Transactions omni: typed Enter still sends", omni.includes("send(q)"));
check("Transactions detail drawer prompt drafts", tx.includes("onAgent={draftAgent}"));

// Freelance dashboard 'Draft follow-up email' (lead, same Overseer rule).
const fd = read("src/components/FreelanceDashboard/FreelanceDashboard.tsx");
check("Freelance: 'Draft follow-up email' drafts", fnBody(fd, "dispatchAgent").includes("draftCommand(payload)") && !fd.includes("send_message"));

if (failures > 0) {
    console.log(`\n${failures} agentDraft check(s) FAILED`);
    process.exit(1);
}
console.log("\nAll agentDraft checks passed");
