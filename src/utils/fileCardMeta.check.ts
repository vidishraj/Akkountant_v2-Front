// Checks for ak-wuln (BE contract ak-0bwn): assistant file card expiry + rows.
// Synthetic payloads only. No test runner:
//   npx esbuild src/utils/fileCardMeta.check.ts --bundle --platform=node --format=esm --packages=external \
//     --outfile=node_modules/.cache/fileCardMeta.check.mjs && node node_modules/.cache/fileCardMeta.check.mjs
import {readFileSync} from "node:fs";
import {
    cardName,
    expiryLabel,
    failureFor,
    fileKind,
    humanBytes,
    isPreviewable,
    retryText,
    REVOKE_DELAY_MS,
    saveBlobAs,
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
check("no offset = UTC (not local)", [expiryMs("2026-12-26T09:00:00"), expiryMs("2026-12-26T09:00"), expiryMs("2026-12-26T09:00:00.250")], [Date.parse("2026-12-26T09:00:00Z"), Date.parse("2026-12-26T09:00Z"), Date.parse("2026-12-26T09:00:00.250Z")]);
check("explicit offsets kept as sent", [expiryMs("2026-12-26T14:30:00+05:30"), expiryMs(" 2026-12-26T09:00:00Z ")], [Date.parse("2026-12-26T09:00:00Z"), Date.parse("2026-12-26T09:00:00Z")]);
check("no-offset expiry label reads as UTC", expiryLabel("2026-12-26T09:00:00"), "Available until 26 Dec, 2:30 pm IST");
check("no-offset expiry: past / future vs now", [isExpiredAt("2026-12-25T11:59:59", NOW), isExpiredAt("2026-12-25T12:00:01", NOW)], [true, false]);
check("expiry shown in IST (09:00Z = 2:30 pm IST)", expiryLabel("2026-12-26T09:00:00Z"), "Available until 26 Dec, 2:30 pm IST");
check("no expiry → no label", [expiryLabel(null), expiryLabel(undefined)], [null, null]);

// row_count
check("rows: 1 / many (en-IN grouping) / 0", [rowCountLabel(1), rowCountLabel(124000), rowCountLabel(0)], ["1 row", "1,24,000 rows", "0 rows"]);
check("rows: null (PDF) / absent / non-integer / negative → hidden", [rowCountLabel(null), rowCountLabel(undefined), rowCountLabel(2.5), rowCountLabel(-1)], [null, null, null, null]);

// failure → state (commit 2: retry for anything that may recover)
check("failure: 410 expired, 404 gone, refused gone", [failureFor(410, false), failureFor(404, false), failureFor(null, true)], ["expired", "gone", "gone"]);
check("failure: 500 / 503 / network / 401 → retry", [failureFor(500, false), failureFor(503, false), failureFor(null, false), failureFor(401, false)], ["retry", "retry", "retry", "retry"]);
check("retry text", [retryText("download"), retryText("open")], ["Couldn't download it. Check the connection and try again.", "Couldn't open it. Check the connection and try again."]);

// type / icon / preview
check("kind: csv / pdf / xlsx / image / unknown", [
    fileKind("text/csv", "a.csv").label, fileKind("application/pdf", "a.pdf").label,
    fileKind("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "a.xlsx").label,
    fileKind("image/png", "a.png").label, fileKind("application/octet-stream", "a.bin").label,
], ["CSV", "PDF", "Excel", "Image", "File"]);
check("kind: icons are Phosphor classes (no emoji)", [fileKind("text/csv", "").icon, fileKind("", "x.pdf").icon, fileKind("", "x").icon], ["ph-file-csv", "ph-file-pdf", "ph-file"]);
check("kind: mime with params / extension fallback", [fileKind("text/csv; charset=utf-8", "x").label, fileKind("", "x.XLSX").label], ["CSV", "Excel"]);
check("preview only for PDF / image", [isPreviewable("application/pdf"), isPreviewable("image/jpeg"), isPreviewable("text/csv"), isPreviewable("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")], [true, true, false, false]);
check("bytes", [humanBytes(820), humanBytes(12698), humanBytes(null)], ["820 B", "12.4 KB", ""]);

// name under Hide amounts (the download keeps the real name)
check("name shown as is when amounts visible", cardName("refund_₹7,250.01.csv", false), "refund_₹7,250.01.csv");
check("name with a figure masked under Hide amounts", cardName("refund_₹7,250.01.csv", true).includes("7,250.01"), false);
check("server-built names have nothing to mask", cardName("transactions_2026-11_hdfc.csv", true), "transactions_2026-11_hdfc.csv");
check("blank name → File", [cardName("", false), cardName(null, true)], ["File", "File"]);

// meta line (type · size · rows; the expiry has its own line)
check("meta: type · size · rows", fileCardMetaLine("CSV", "12.4 KB", 1240), "CSV · 12.4 KB · 1,240 rows");
check("meta: PDF (row_count null) = type · size", fileCardMetaLine("PDF", "88.0 KB", null), "PDF · 88.0 KB");
check("meta: old history (no new fields)", fileCardMetaLine("CSV", "3.1 KB", undefined), "CSV · 3.1 KB");

// unavailable text
check("expired text", unavailableText("expired"), "This file has expired. Ask the assistant to export it again.");
check("gone text", unavailableText("gone"), "No longer available. Ask the assistant to make it again.");

// payload extras (SSE event + history row)
check("extras: both well-typed", optionalFileExtras({expires_at: "2026-12-26T09:00:00Z", row_count: 7}), {expires_at: "2026-12-26T09:00:00Z", row_count: 7});
check("extras: nulls / absent dropped", [optionalFileExtras({expires_at: null, row_count: null}), optionalFileExtras({})], [{}, {}]);
check("extras: wrong types dropped, card kept", optionalFileExtras({expires_at: 5, row_count: "7"}), {});

// download: the object URL is revoked once, after the click, after the delay
{
    const log: string[] = [];
    const timers: Array<{fn: () => void; ms: number}> = [];
    const anchor = {href: "", download: "", click: () => log.push(`click ${anchor.href} ${anchor.download}`)};
    const env = {
        createObjectURL: () => { log.push("create"); return "blob:synthetic-1"; },
        revokeObjectURL: (u: string) => log.push(`revoke ${u}`),
        createAnchor: () => anchor,
        attach: () => log.push("attach"),
        detach: () => log.push("detach"),
        later: (fn: () => void, ms: number) => { timers.push({fn, ms}); },
    };
    saveBlobAs(new Blob(["synthetic"]), "export.csv", env);
    check("download: not revoked before the delay", log, ["create", "attach", "click blob:synthetic-1 export.csv", "detach"]);
    check("download: one revoke scheduled at REVOKE_DELAY_MS (1000)", [timers.length, timers[0]?.ms, REVOKE_DELAY_MS], [1, 1000, 1000]);
    timers.forEach((t) => t.fn());
    check("download: revokes the same object URL, once", log.filter((l) => l.startsWith("revoke")), ["revoke blob:synthetic-1"]);
    const log2: string[] = [];
    const timers2: Array<() => void> = [];
    try {
        saveBlobAs(new Blob(["x"]), "", {...env, createObjectURL: () => "blob:synthetic-2", revokeObjectURL: (u: string) => log2.push(u),
            createAnchor: () => ({href: "", download: "", click: () => { throw new Error("blocked"); }}), later: (fn: () => void) => { timers2.push(fn); }});
    } catch { /* the caller shows retry */ }
    timers2.forEach((fn) => fn());
    check("download: revoked even when the click throws", log2, ["blob:synthetic-2"]);
}

// Wiring (static)
const card = readFileSync("src/components/AgentChat/FileAttachmentCard.tsx", "utf8");
const svc = readFileSync("src/services/agentService.ts", "utf8");
const chat = readFileSync("src/components/AgentChat/AgentChat.tsx", "utf8");
check("card: no more 404 string sniffing", card.includes('message.includes("404")'), false);
check("card: fetch errors carry the status", card.includes("if (!res.ok) throw new AttachmentHttpError(res.status);"), true);
check("card: starts Expired when expires_at has passed", /useState<CardState>\(\(\) =>\s*isExpiredAt\(attachment\.expires_at, Date\.now\(\)\) \? "expired" : "idle"/.test(card), true);
check("card: re-checks expiry before every download / open", /const run = async[\s\S]{0,200}if \(isExpiredAt\(attachment\.expires_at, Date\.now\(\)\)\) \{\s*setState\("expired"\)/.test(card), true);
check("card: failure → failureFor(status, refused)", card.includes("setState(failureFor(err instanceof AttachmentHttpError ? err.status : null, err instanceof RefusedAttachmentUrl))"), true);
check("card: meta line rendered", card.includes("fileCardMetaLine(kind.label, humanBytes(attachment.size_bytes), attachment.row_count)"), true);
check("card: shown name masked, download keeps the real name", card.includes("cardName(attachment.name, amountsHidden)") && card.includes("downloadWithAuth(attachment.url, realName)"), true);
check("card: not itself a button; Download is a real button", !card.includes('role="button"') && /<button[\s\S]{0,200}run\("download"\)/.test(card), true);
check("card: download goes through saveBlobAs (revoke pinned above)", card.includes("saveBlobAs(blob, filename, {") && !card.includes("setTimeout(() => URL.revokeObjectURL"), true);
check("card: no emoji icons", /[\u{1F300}-\u{1FAFF}]/u.test(card), false);
const scss = readFileSync("src/components/AgentChat/AgentChat.module.scss", "utf8");
check("phone: buttons get a full-width 44px row", /@media \(max-width: 600px\)[\s\S]{0,300}\.fileAttachmentActions \{\s*flex-basis: 100%;[\s\S]{0,120}min-height: 44px/.test(scss), true);
check("SSE: extras passed through", svc.includes("...optionalFileExtras(event)"), true);
check("history: extras passed through", chat.includes("...optionalFileExtras(a)"), true);

if (failures > 0) {
    console.log(`\n${failures} fileCardMeta check(s) FAILED`);
    process.exit(1);
}
console.log("\nAll fileCardMeta checks passed");
