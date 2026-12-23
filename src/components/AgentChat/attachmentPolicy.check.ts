// Checks for AgentChat/attachmentPolicy.ts (ak-ffhu). No test runner:
//   npx esbuild src/components/AgentChat/attachmentPolicy.check.ts --bundle --platform=node --format=esm \
//     --outfile=node_modules/.cache/attachmentPolicy.check.mjs && node node_modules/.cache/attachmentPolicy.check.mjs
import {
  ATTACHMENT_ACCEPT,
  ATTACHMENT_ALLOWED_TYPES,
  ATTACHMENT_EXT_TYPES,
  ATTACHMENT_MAX_COUNT,
  ATTACHMENT_MAX_SIZE,
  MIME_XLSX,
  agentSupportsAttachments,
  attachmentIcon,
  canonicalAttachmentType,
  fileExtension,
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

// Mirrors backend utils/agent_attachments.py (ak-vllj bfd02dc): change both together.
const XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
check("types = BE ALLOWED_MIME", [...ATTACHMENT_ALLOWED_TYPES].sort(),
  ["application/pdf", XLSX, "image/gif", "image/jpeg", "image/png", "image/webp", "text/csv", "text/plain"].sort());
check("size = BE MAX_BYTES (10 MB)", ATTACHMENT_MAX_SIZE, 10 * 1024 * 1024);
check("count = BE MAX_PER_MESSAGE", ATTACHMENT_MAX_COUNT, 4);
check("BE _EXT_TYPES: .csv aliases", [...ATTACHMENT_EXT_TYPES[".csv"].aliases].sort(),
  ["", "application/csv", "application/octet-stream", "application/vnd.ms-excel", "text/comma-separated-values", "text/csv", "text/plain", "text/x-csv"]);
check("BE _EXT_TYPES: .txt aliases", [...ATTACHMENT_EXT_TYPES[".txt"].aliases].sort(), ["", "application/octet-stream", "text/plain"]);
check("BE _EXT_TYPES: .xlsx aliases", [...ATTACHMENT_EXT_TYPES[".xlsx"].aliases].sort(), ["", "application/octet-stream", "application/zip", XLSX].sort());
check("BE _EXT_TYPES: only csv/txt/xlsx", Object.keys(ATTACHMENT_EXT_TYPES).sort(), [".csv", ".txt", ".xlsx"]);
check("MIME_XLSX canonical", MIME_XLSX, XLSX);
check("accept = binary MIMEs + extensions", ATTACHMENT_ACCEPT,
  "application/pdf,image/png,image/jpeg,image/webp,image/gif,.csv,.txt,.xlsx");

// canonicalAttachmentType mirrors BE _canonical_type.
const t = canonicalAttachmentType;
check("Windows CSV (application/vnd.ms-excel) → text/csv", t("Statement.CSV", "application/vnd.ms-excel"), "text/csv");
check("CSV with empty / octet-stream / text/plain type", [t("a.csv", ""), t("a.csv", "application/octet-stream"), t("a.csv", "text/plain")], ["text/csv", "text/csv", "text/csv"]);
check("TXT", [t("notes.txt", "text/plain"), t("notes.txt", "")], ["text/plain", "text/plain"]);
check("XLSX incl. zip / empty type", [t("b.xlsx", XLSX), t("b.xlsx", "application/zip"), t("b.xlsx", "")], [XLSX, XLSX, XLSX]);
check("CSV with a non-alias type rejected", [t("a.csv", "image/png"), t("a.csv", "application/pdf")], [null, null]);
check("TXT declared as CSV type rejected (not an alias)", t("a.txt", "text/csv"), null);
check("BE-rejected extensions: .xlsm .xls .xlsb .tsv",
  [t("m.xlsm", "application/vnd.ms-excel.sheet.macroEnabled.12"), t("old.xls", "application/vnd.ms-excel"),
   t("b.xlsb", "application/octet-stream"), t("d.tsv", "text/tab-separated-values"), t("d.tsv", "text/plain")],
  [null, null, null, null, null]);
check("no extension → rejected unless PDF/image (as BE)", [t("README", "text/plain"), t("README", ""), t("scan", "application/pdf")], [null, null, "application/pdf"]);
check("PDF / images by declared type, unchanged", [t("a.pdf", "application/pdf"), t("p.PNG", "image/png"), t("w.webp", "image/webp")], ["application/pdf", "image/png", "image/webp"]);
check("unsupported image type rejected", t("x.svg", "image/svg+xml"), null);
check("extension like os.path.splitext", [fileExtension("a.b.CSV"), fileExtension(".csv"), fileExtension("dir/x.txt"), fileExtension("noext"), fileExtension("x.")], [".csv", "", ".txt", "", "."]);
check("dotfile '.csv' is not a CSV (splitext)", t(".csv", "text/csv"), null);
check("'constructor' extension can't hit the prototype", t("x.constructor", ""), null);

// File-type icons keyed on the canonical content_type the BE returns.
check("icons", ["application/pdf", "image/jpeg", "text/csv", XLSX, "text/plain", "application/x-unknown", ""].map(attachmentIcon),
  ["ph ph-file-pdf", "ph ph-file-image", "ph ph-file-csv", "ph ph-file-xls", "ph ph-file-text", "ph ph-file", "ph ph-file"]);

// BE ak-0uex: every write in an attachment turn asks first, with this reason.
check("attachment_in_turn → paperclip note",
  confirmReasonNote("attachment_in_turn"),
  { icon: "ph ph-paperclip", text: "This change comes from an attached file. Check the details before applying." });
check("args_changed_since_confirm note unchanged",
  confirmReasonNote("args_changed_since_confirm")?.text,
  "The details changed since you confirmed, so nothing was applied. Review the new details.");
check("chat_write (ak-62ok) → plain 'changes your data' note",
  confirmReasonNote("chat_write"),
  { icon: "ph ph-pencil-simple-line", text: "Changes your data. Check before applying." });
check("no/unknown reason → no note", [confirmReasonNote(undefined), confirmReasonNote("web_fetch")], [null, null]);
// ak-8yzz / ak-6rh5: off in the FE until the Overseer enables them.
check("main Assistant: attachments off in the FE", agentSupportsAttachments("main"), false);

if (failures > 0) {
  console.log(`\n${failures} attachmentPolicy check(s) FAILED`);
  process.exit(1);
}
console.log("\nAll attachmentPolicy checks passed");
