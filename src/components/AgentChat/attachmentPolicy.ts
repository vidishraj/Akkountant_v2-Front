import type { AgentType } from "../../services/agentService";

// ── Attachment policy ───────────────────────────────────────────────────────
// Must match the backend (utils/agent_attachments.py ALLOWED_MIME, _EXT_TYPES,
// _canonical_type, MAX_BYTES, MAX_PER_MESSAGE) exactly, otherwise users see
// "upload OK then chat-time reject", which is confusing.

export const MIME_CSV = "text/csv";
export const MIME_TXT = "text/plain";
export const MIME_XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

/** PDF and images: the browser's declared type decides (BE _BINARY_MIME). */
export const ATTACHMENT_BINARY_TYPES = [
  "application/pdf",
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/gif",
] as const;

/**
 * ak-egfr (BE ak-vllj): CSV, TXT and XLSX are decided by the EXTENSION, and
 * the declared type must be one of its aliases. Browsers disagree here:
 * Windows sends application/vnd.ms-excel for a .csv, others send "" or
 * application/octet-stream, so a declared-type allowlist alone would wrongly
 * reject them.
 */
export const ATTACHMENT_EXT_TYPES: Readonly<Record<string, { canonical: string; aliases: readonly string[] }>> = {
  ".csv": {
    canonical: MIME_CSV,
    aliases: [
      MIME_CSV, "application/csv", "text/comma-separated-values", "text/x-csv",
      "application/vnd.ms-excel", MIME_TXT, "application/octet-stream", "",
    ],
  },
  ".txt": { canonical: MIME_TXT, aliases: [MIME_TXT, "application/octet-stream", ""] },
  ".xlsx": { canonical: MIME_XLSX, aliases: [MIME_XLSX, "application/zip", "application/octet-stream", ""] },
};

/** Every canonical type the BE stores (BE ALLOWED_MIME). */
export const ATTACHMENT_ALLOWED_TYPES: readonly string[] = [
  ...ATTACHMENT_BINARY_TYPES,
  MIME_CSV,
  MIME_TXT,
  MIME_XLSX,
];

/** `accept` for the file input: binary types by MIME, the rest by extension. */
export const ATTACHMENT_ACCEPT = [...ATTACHMENT_BINARY_TYPES, ...Object.keys(ATTACHMENT_EXT_TYPES)].join(",");
export const ATTACHMENT_MAX_SIZE = 10 * 1024 * 1024; // 10 MB, backend MAX_BYTES
export const ATTACHMENT_MAX_COUNT = 4; // backend MAX_PER_MESSAGE
export const ATTACHMENT_KINDS_LABEL = "PDF, image, CSV, XLSX or TXT";

/** Lower-cased extension of the base name ("" when none), like os.path.splitext. */
export function fileExtension(name: string): string {
  const base = (name || "").split(/[\\/]/).pop() ?? "";
  // splitext ignores leading dots (".csv" and "..csv" have no extension).
  const stripped = base.replace(/^\.+/, "");
  const dot = stripped.lastIndexOf(".");
  return dot > 0 ? stripped.slice(dot).toLowerCase() : "";
}

/**
 * The type the BE will store for this file, or null when the BE would reject
 * it (mirrors _canonical_type). .csv/.txt/.xlsx: extension + alias list.
 * Anything else (.xlsm, .xls, .xlsb, .tsv, no extension): only a PDF/image
 * declared as such passes, exactly as on the server.
 */
export function canonicalAttachmentType(name: string, declaredType: string): string | null {
  const ext = fileExtension(name);
  const declared = declaredType || "";
  const rule = Object.prototype.hasOwnProperty.call(ATTACHMENT_EXT_TYPES, ext) ? ATTACHMENT_EXT_TYPES[ext] : undefined;
  if (rule) return rule.aliases.includes(declared) ? rule.canonical : null;
  return (ATTACHMENT_BINARY_TYPES as readonly string[]).includes(declared) ? declared : null;
}

/** Phosphor icon for an attachment chip, keyed on the (canonical) content type. */
export function attachmentIcon(contentType: string): string {
  const ct = contentType || "";
  if (ct === "application/pdf") return "ph ph-file-pdf";
  if (ct.startsWith("image/")) return "ph ph-file-image";
  if (ct === MIME_CSV) return "ph ph-file-csv";
  if (ct === MIME_XLSX) return "ph ph-file-xls";
  if (ct === MIME_TXT) return "ph ph-file-text";
  return "ph ph-file";
}

// ak-ffhu (Overseer 2026-12-10): all three agents take attachments. The
// investment agent had them alone since ak-1x4; freelance + transaction join
// with BE ak-0uex, which wires read_attachment for them and forces a confirm
// card on every write in a turn that carries attachments.
// ak-8yzz / ak-6rh5: NOT the main Assistant yet. The BE (ak-ajn2 S1) does
// give main read_attachment on a turn that carries attachments, but main's
// attachments stay off in the FE until the Overseer enables them; then add
// "main" here.
const AGENTS_WITH_ATTACHMENTS: ReadonlySet<AgentType> = new Set<AgentType>([
  "investment",
  "freelance",
  "transaction",
]);

export const agentSupportsAttachments = (agentType: AgentType): boolean =>
  AGENTS_WITH_ATTACHMENTS.has(agentType);
