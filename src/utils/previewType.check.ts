// Checks for ak-yq0c: one pinned preview-type allowlist for the vault preview
// and the assistant attachment "Open" (svg / html never previewed; extension
// trimmed, gowv n2). Synthetic names only:
//   scripts/run-checks src/utils/previewType.check.ts
import {readFileSync} from "node:fs";
import {allowedServedType, extensionOfName, previewTypeForExtension} from "./previewType.ts";
import {attachmentPreviewType, isPreviewable} from "./fileCardMeta.ts";
import {vaultPreviewType} from "./vaultFiles.ts";

let failures = 0;
const check = (label: string, actual: unknown, expected: unknown): void => {
    if (JSON.stringify(actual) === JSON.stringify(expected)) {
        console.log(`ok   ${label}`);
        return;
    }
    failures += 1;
    console.log(`FAIL ${label}: got ${JSON.stringify(actual)}, want ${JSON.stringify(expected)}`);
};

// Shared allowlist
check("pdf / raster images are pinned", ["pdf", "png", "jpg", "jpeg", "gif", "bmp", "webp"].map(previewTypeForExtension),
    ["application/pdf", "image/png", "image/jpeg", "image/jpeg", "image/gif", "image/bmp", "image/webp"]);
check("script-capable or unknown types get none", ["svg", "svgz", "html", "htm", "xml", "xhtml", "js", "csv", "zip", ""].map(previewTypeForExtension),
    [null, null, null, null, null, null, null, null, null, null]);
check("n2: the extension is trimmed, dot and case ignored", ["pdf ", " .PDF", "\tJpg\n", ". png"].map(previewTypeForExtension),
    ["application/pdf", "application/pdf", "image/jpeg", "image/png"]);
check("prototype keys get none", ["constructor", "__proto__", "toString", "hasOwnProperty"].map(previewTypeForExtension), [null, null, null, null]);
check("extension of a name (trailing space ok)", [extensionOfName("a.PDF "), extensionOfName("invoice_SYN-1.pdf"), extensionOfName("noext"), extensionOfName(null)], ["PDF", "pdf", "", ""]);
check("served type counts only when exactly allowed",
    [allowedServedType("application/pdf"), allowedServedType("IMAGE/PNG; charset=binary"), allowedServedType("image/svg+xml"), allowedServedType("text/html"), allowedServedType("image/")],
    ["application/pdf", "image/png", null, null, null]);

// Attachment card
check("card: name extension wins over the served type (svg served as png name still png)", attachmentPreviewType("image/svg+xml", "chart.png"), "image/png");
check("card: an svg file never previews, whatever it's served as",
    [attachmentPreviewType("image/png", "chart.svg"), attachmentPreviewType("image/svg+xml", "chart.svg"), attachmentPreviewType("image/svg+xml", "chart")],
    [null, null, null]);
check("card: html never previews", [attachmentPreviewType("application/pdf", "page.html"), attachmentPreviewType("text/html", "page")], [null, null]);
check("card: no extension -> an exactly-allowed served type", [attachmentPreviewType("application/pdf", "invoice"), attachmentPreviewType("image/jpeg", "")], ["application/pdf", "image/jpeg"]);
check("card: n2 trailing space in the name still previews", attachmentPreviewType("application/octet-stream", "invoice_SYN-0042.pdf "), "application/pdf");
check("card: csv / xlsx exports have no Open", [isPreviewable("text/csv", "tx_2026-11.csv"), isPreviewable("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "inv.xlsx")], [false, false]);
check("card: isPreviewable without a name keeps the old PDF / image answers for allowed types",
    [isPreviewable("application/pdf"), isPreviewable("image/jpeg"), isPreviewable("image/svg+xml"), isPreviewable("text/csv")], [true, true, false, false]);

// Vault (gowv) shares it, n2 included
check("vault: 'pdf ' (padded extension) previews", vaultPreviewType({file_extension: "pdf ", original_filename: "a"}), "application/pdf");
check("vault: blank extension falls back to the (trimmed) name", vaultPreviewType({file_extension: "  ", original_filename: "scan.webp "}), "image/webp");
check("vault: svg still none", vaultPreviewType({file_extension: "svg", original_filename: "a.svg"}), null);

// Wiring
const card = readFileSync("src/components/AgentChat/FileAttachmentCard.tsx", "utf8");
const vault = readFileSync("src/utils/vaultFiles.ts", "utf8");
check("card: Open re-wraps the bytes with the pinned type (never the served blob)",
    card.includes("async function previewWithAuth(url: string, previewType: string)")
    && card.includes("URL.createObjectURL(new Blob([blob], { type: previewType }))")
    && !/const objectUrl = URL\.createObjectURL\(blob\);/.test(card), true);
check("card: Open is offered / run only with a pinned type",
    card.includes("const previewType = attachmentPreviewType(attachment.mime_type, attachment.name);")
    && card.includes("const previewable = previewType !== null;")
    && card.includes("else if (previewType) await previewWithAuth(attachment.url, previewType);"), true);
check("vault uses the shared allowlist (one list)", vault.includes("return previewTypeForExtension(") && !vault.includes("const PREVIEW_TYPES"), true);

if (failures > 0) {
    console.log(`\n${failures} previewType check(s) FAILED`);
    process.exit(1);
}
console.log("\nAll previewType checks passed");
