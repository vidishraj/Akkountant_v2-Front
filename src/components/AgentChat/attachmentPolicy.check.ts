// Checks for AgentChat/attachmentPolicy.ts (ak-ffhu). No test runner:
//   npx esbuild src/components/AgentChat/attachmentPolicy.check.ts --bundle --platform=node --format=esm \
//     --outfile=node_modules/.cache/attachmentPolicy.check.mjs && node node_modules/.cache/attachmentPolicy.check.mjs
import {
  ATTACHMENT_ACCEPT,
  ATTACHMENT_ALLOWED_TYPES,
  ATTACHMENT_MAX_COUNT,
  ATTACHMENT_MAX_SIZE,
  agentSupportsAttachments,
} from "./attachmentPolicy.ts";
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

check("investment keeps attachments", agentSupportsAttachments("investment"), true);
check("freelance gets attachments (ak-ffhu)", agentSupportsAttachments("freelance"), true);
check("transaction gets attachments (ak-ffhu)", agentSupportsAttachments("transaction"), true);
check("unknown agent → no attachments", agentSupportsAttachments("other" as never), false);

// Mirrors backend utils/agent_attachments.py (origin/Personal): change both together.
check("types = BE ALLOWED_MIME", [...ATTACHMENT_ALLOWED_TYPES].sort(),
  ["application/pdf", "image/gif", "image/jpeg", "image/png", "image/webp"]);
check("size = BE MAX_BYTES (10 MB)", ATTACHMENT_MAX_SIZE, 10 * 1024 * 1024);
check("count = BE MAX_PER_MESSAGE", ATTACHMENT_MAX_COUNT, 4);
check("accept attribute lists every type", ATTACHMENT_ACCEPT.split(",").length, ATTACHMENT_ALLOWED_TYPES.length);

// BE ak-0uex: every write in an attachment turn asks first, with this reason.
check("attachment_in_turn → paperclip note",
  confirmReasonNote("attachment_in_turn"),
  { icon: "ph ph-paperclip", text: "This change comes from an attached file. Check the details before applying." });
check("args_changed_since_confirm note unchanged",
  confirmReasonNote("args_changed_since_confirm")?.text,
  "The details changed since you confirmed, so nothing was applied. Review the new details.");
check("no/unknown reason → no note", [confirmReasonNote(undefined), confirmReasonNote("web_fetch")], [null, null]);

if (failures > 0) {
  console.log(`\n${failures} attachmentPolicy check(s) FAILED`);
  process.exit(1);
}
console.log("\nAll attachmentPolicy checks passed");
