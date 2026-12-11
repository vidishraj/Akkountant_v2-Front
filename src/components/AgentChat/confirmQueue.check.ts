// Checks for AgentChat/confirmQueue.ts (ak-ffhu review m1). No test runner:
//   npx esbuild src/components/AgentChat/confirmQueue.check.ts --bundle --platform=node --format=esm \
//     --outfile=node_modules/.cache/confirmQueue.check.mjs && node node_modules/.cache/confirmQueue.check.mjs
import { confirmKey, enqueueConfirm, removeConfirm, type QueuedConfirm } from "./confirmQueue.ts";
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

const ids = (q: QueuedConfirm[]) => q.map((c) => c.confirmId ?? null);
const inv = { tool: "create_invoice", input: { client: "A", amount: 100 }, confirmId: "t1" };
const cust = { tool: "create_customer", input: { name: "B" }, confirmId: "t2" };
const txn = { tool: "update_transaction", input: { id: 7, category: "Food" }, confirmId: "t3" };

// Two gated writes in one turn: both survive, in arrival order (the bug: the
// second used to overwrite the first and its token).
let q: QueuedConfirm[] = [];
q = enqueueConfirm(q, inv);
q = enqueueConfirm(q, cust);
check("second confirm does not drop the first", ids(q), ["t1", "t2"]);
q = enqueueConfirm(q, txn);
check("three cards queue in order", ids(q), ["t1", "t2", "t3"]);

check("same token twice → once", ids(enqueueConfirm(q, { ...cust })), ["t1", "t2", "t3"]);

// Deciding one card removes exactly that card; the others keep their tokens.
check("apply/cancel t2 leaves t1 + t3", ids(removeConfirm(q, cust)), ["t1", "t3"]);
check("removing t1 never removes t2/t3", ids(removeConfirm(q, inv)), ["t2", "t3"]);
check("removing an unknown card is a no-op", ids(removeConfirm(q, { tool: "x", input: {}, confirmId: "zz" })), ["t1", "t2", "t3"]);

// Re-proposal of a still-pending call with a NEW token (retry turn after
// another card was applied): replaced in place, current token wins.
const reCust = { tool: "create_customer", input: { name: "B" }, confirmId: "t2b" };
check("re-proposed call replaces its card in place", ids(enqueueConfirm(q, reCust)), ["t1", "t2b", "t3"]);
check("input key order does not matter", ids(enqueueConfirm(q, { tool: "create_invoice", input: { amount: 100, client: "A" }, confirmId: "t1b" })), ["t1b", "t2", "t3"]);
check("different input is a different card", ids(enqueueConfirm(q, { tool: "create_customer", input: { name: "C" }, confirmId: "t4" })), ["t1", "t2", "t3", "t4"]);

// Tokenless (defensive) card: keyed by call; dismiss removes only it.
const noTok = { tool: "delete_invoice", input: { id: 1 } };
const q2 = enqueueConfirm(q, noTok);
check("tokenless card queues", q2.length, 4);
check("dismiss tokenless card only", ids(removeConfirm(q2, noTok)), ["t1", "t2", "t3"]);
check("keys are distinct per card", new Set(q2.map(confirmKey)).size, 4);
check("enqueue never mutates the input queue", ids(q), ["t1", "t2", "t3"]);

// m2: every gate reason gets a note.
check("web_fetch_prior_in_turn note", confirmReasonNote("web_fetch_prior_in_turn"),
  { icon: "ph ph-globe", text: "This change follows a web lookup in this reply. Check the details before applying." });
check("attachment_in_turn note still there", confirmReasonNote("attachment_in_turn")?.icon, "ph ph-paperclip");

if (failures > 0) {
  console.log(`\n${failures} confirmQueue check(s) FAILED`);
  process.exit(1);
}
console.log("\nAll confirmQueue checks passed");
