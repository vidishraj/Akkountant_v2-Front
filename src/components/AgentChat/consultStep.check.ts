// Checks for AgentChat/consultStep.ts (ak-zc6n, BE ak-4lb5). No test runner:
//   npx esbuild src/components/AgentChat/consultStep.check.ts --bundle --platform=node --format=esm \
//     --outfile=node_modules/.cache/consultStep.check.mjs && node node_modules/.cache/consultStep.check.mjs
import { consultStep, durationLabel, pageDataMutations } from "./consultStep.ts";

// fkqi F39: stepText was unused in the app (deleted); the check keeps a local
// formatter so "two consults stay two steps" still reads the label + note.
type StepLike = string | { label: string; note?: string };
const stepText = (s: StepLike): string => (typeof s === "string" ? s : s.note ? `${s.label} · ${s.note}` : s.label);
import { confirmReasonNote } from "./confirmPreviewFormat.ts";

let failures = 0;
const check = (label: string, actual: unknown, expected: unknown): void => {
  if (JSON.stringify(actual) === JSON.stringify(expected)) {
    console.log(`ok   ${label}`);
    return;
  }
  failures += 1;
  console.log(`FAIL ${label}: got ${JSON.stringify(actual)}, want ${JSON.stringify(expected)}`);
};

// Shape as BE ak-4lb5 emits it.
const ev = (o: Record<string, unknown>) => ({ type: "consult", agent: "transaction", agent_label: "Transactions", status: "answered", duration_ms: 4210, tools_used: 2, ...o });

check("answered → 'Consulted Transactions · 4.2s', ok", consultStep(ev({})), { label: "Consulted Transactions · 4.2s", ok: true });
check("statuses → muted notes (BE wording)",
  ["no_answer", "error", "timeout", "limit", "no_time", "invalid", "unavailable", "nested"].map((s) => consultStep(ev({ status: s })).note),
  ["no answer", "couldn't answer", "timed out", "limit reached", "skipped (no time left)", "couldn't ask", "unavailable", "couldn't ask"]);
// ak-4xcu: fact-only writes don't refetch the page.
check("fact-only mutations → nothing for the page", pageDataMutations(["remember_fact", "forget_fact"]), []);
check("mixed → only the page-data writes, order kept",
  pageDataMutations(["create_invoice", "remember_fact", "record_payment", "forget_fact"]), ["create_invoice", "record_payment"]);
check("no mutations → none", pageDataMutations([]), []);
check("not answered → ok false (warning icon)", consultStep(ev({ status: "timeout" })).ok, false);
check("unknown status → generic note", consultStep(ev({ status: "weird" })).note, "didn't complete");
check("missing status → treated as answered", consultStep(ev({ status: undefined })).ok, true);

check("label falls back to the agent key", consultStep(ev({ agent_label: undefined, agent: "freelance" })).label, "Consulted Freelance · 4.2s");
check("unknown agent key shown as-is", consultStep(ev({ agent_label: "", agent: "tax" })).label, "Consulted tax · 4.2s");
check("no agent at all", consultStep(ev({ agent_label: null, agent: null })).label, "Consulted another assistant · 4.2s");
check("never the raw tool name", consultStep(ev({})).label.includes("ask_agent"), false);

check("duration 1 dp", [durationLabel(4210), durationLabel(950), durationLabel(12000)], ["4.2s", "1.0s", "12.0s"]);
check("tiny duration floors at 0.1s", durationLabel(20), "0.1s");
check("missing / bad duration → no duration text", [durationLabel(undefined), durationLabel(-5), durationLabel("4s")], [null, null, null]);
check("no duration → label without it", consultStep(ev({ duration_ms: undefined })).label, "Consulted Transactions");

// Two consults to the same agent are two steps (each is its own question).
const steps = [consultStep(ev({})), consultStep(ev({ status: "timeout", duration_ms: 30000 }))];
check("two consults to one agent stay two steps", steps.map(stepText), ["Consulted Transactions · 4.2s", "Consulted Transactions · 30.0s · timed out"]);

// BE ak-4lb5 addendum: a write after a consult always asks, with this reason.
check("consult_in_turn → confirm-card note", confirmReasonNote("consult_in_turn")?.text, "This change follows data from another assistant. Check the details before applying.");
check("attachment_in_turn note unchanged", confirmReasonNote("attachment_in_turn")?.icon, "ph ph-paperclip");
// ak-8yzz: a domain chat that consulted the main Assistant.
check("main consult without a label → 'Consulted Assistant'", consultStep({ agent: "main", status: "answered" }).label, "Consulted Assistant");

if (failures > 0) {
  console.log(`\n${failures} consultStep check(s) FAILED`);
  process.exit(1);
}
console.log("\nAll consultStep checks passed");
