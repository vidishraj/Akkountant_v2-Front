// Checks for ak-wuln (BE contract ak-0bwn): assistant file card expiry + rows.
// Synthetic payloads only. No test runner:
//   npx esbuild src/utils/fileCardMeta.check.ts --bundle --platform=node --format=esm --packages=external \
//     --outfile=node_modules/.cache/fileCardMeta.check.mjs && node node_modules/.cache/fileCardMeta.check.mjs
import {readFileSync} from "node:fs";
import {
    expiryLabel,
    expiryMs,
    fileCardMetaLine,
    isExpiredAt,
    optionalFileExtras,
    rowCountLabel,
    unavailableForStatus,
    unavailableText,
} from "./fileCardMeta.ts";

let failures = 0;
const check = (label: string, actual: unknown, expected: unknown): void => {
    if (JSON.stringify(actual) === JSON.stringify(expected)) {
        console.log(`ok   ${label}`);
        return;
    }
    failures += 1;
    console.log(`FAIL ${label}: got ${JSON.stringify(actual)}, want ${JSON.stringify(expected)}`);
};

const NOW = Date.parse("2026-12-25T12:00:00Z");

// HTTP status → state
check("410 → expired", unavailableForStatus(410), "expired");
check("404 → gone", unavailableForStatus(404), "gone");
check("500 / 401 / 200 → not unavailable (may recover)", [500, 401, 200].map(unavailableForStatus), [null, null, null]);

// expires_at
check("past expires_at → expired before any request", isExpiredAt("2026-12-25T11:59:59Z", NOW), true);
check("exactly now → expired", isExpiredAt("2026-12-25T12:00:00Z", NOW), true);
check("future expires_at → not expired", isExpiredAt("2026-12-26T12:00:00Z", NOW), false);
check("null / absent / junk → never expires", [isExpiredAt(null, NOW), isExpiredAt(undefined, NOW), isExpiredAt("soon", NOW), isExpiredAt(123, NOW)], [false, false, false, false]);
check("expiryMs parses the BE Z form", expiryMs("2026-12-26T09:00:00Z"), Date.parse("2026-12-26T09:00:00Z"));
check("expiry shown in IST (09:00Z = 2:30 pm IST)", expiryLabel("2026-12-26T09:00:00Z"), "Available until 26 Dec, 2:30 pm IST");
check("no expiry → no label", [expiryLabel(null), expiryLabel(undefined)], [null, null]);

// row_count
check("rows: 1 / many (en-IN grouping) / 0", [rowCountLabel(1), rowCountLabel(124000), rowCountLabel(0)], ["1 row", "1,24,000 rows", "0 rows"]);
check("rows: null (PDF) / absent / non-integer / negative → hidden", [rowCountLabel(null), rowCountLabel(undefined), rowCountLabel(2.5), rowCountLabel(-1)], [null, null, null, null]);

// meta line
check("meta: size · rows · expiry", fileCardMetaLine("12.4 KB", 120, "2026-12-26T09:00:00Z"), "12.4 KB · 120 rows · Available until 26 Dec, 2:30 pm IST");
check("meta: PDF (row_count null, no expiry) = size only", fileCardMetaLine("88.0 KB", null, null), "88.0 KB");
check("meta: old history (no new fields) unchanged", fileCardMetaLine("3.1 KB", undefined, undefined), "3.1 KB");

// unavailable text
check("expired text", unavailableText("expired"), "This file has expired. Ask the assistant to export it again.");
check("gone text unchanged", unavailableText("gone"), "This file is no longer available");

// payload extras (SSE event + history row)
check("extras: both well-typed", optionalFileExtras({expires_at: "2026-12-26T09:00:00Z", row_count: 7}), {expires_at: "2026-12-26T09:00:00Z", row_count: 7});
check("extras: nulls / absent dropped", [optionalFileExtras({expires_at: null, row_count: null}), optionalFileExtras({})], [{}, {}]);
check("extras: wrong types dropped, card kept", optionalFileExtras({expires_at: 5, row_count: "7"}), {});

// Wiring (static)
const card = readFileSync("src/components/AgentChat/FileAttachmentCard.tsx", "utf8");
const svc = readFileSync("src/services/agentService.ts", "utf8");
const chat = readFileSync("src/components/AgentChat/AgentChat.tsx", "utf8");
check("card: no more 404 string sniffing", card.includes('message.includes("404")'), false);
check("card: fetch errors carry the status", (card.match(/throw new AttachmentHttpError\(/g) || []).length, 2);
check("card: starts Expired when expires_at has passed", /useState<FileCardUnavailable \| null>\(\(\) =>\s*isExpiredAt\(attachment\.expires_at, Date\.now\(\)\)/.test(card), true);
check("card: re-checks expiry before download and preview", (card.match(/if \(isExpiredAt\(attachment\.expires_at, Date\.now\(\)\)\) \{\s*setUnavailable\("expired"\)/g) || []).length, 2);
check("card: meta line rendered", card.includes("fileCardMetaLine(sizeLabel, attachment.row_count, attachment.expires_at)"), true);
check("SSE: extras passed through", svc.includes("...optionalFileExtras(event)"), true);
check("history: extras passed through", chat.includes("...optionalFileExtras(a)"), true);

if (failures > 0) {
    console.log(`\n${failures} fileCardMeta check(s) FAILED`);
    process.exit(1);
}
console.log("\nAll fileCardMeta checks passed");
