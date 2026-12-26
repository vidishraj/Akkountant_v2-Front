// Checks for ak-fkqi slice 2, Files / uploads area (F20, F21, F23, F24, F25,
// F27, F47). Pure helpers on synthetic data + static wiring checks:
//   scripts/run-checks src/utils/vaultPending.check.ts
import {readFileSync} from "node:fs";
import {EncryptedPDFError} from "pdf-lib";
import {ENCRYPTED_PDF_WATERMARK_NOTE, isEncryptedPdfError, isLatestRequest, withoutPending} from "./vaultPending.ts";
import {isAcceptedUpload, UPLOAD_FORMATS, uploadResult} from "./uploadResult.ts";

let failures = 0;
const check = (label: string, actual: unknown, expected: unknown): void => {
    if (JSON.stringify(actual) === JSON.stringify(expected)) {
        console.log(`ok   ${label}`);
        return;
    }
    failures += 1;
    console.log(`FAIL ${label}: got ${JSON.stringify(actual)}, want ${JSON.stringify(expected)}`);
};

// F21
const files = [{id: "f1"}, {id: "f2"}, {id: "f3"}];
check("F21 items in an undo window stay out of a reload", withoutPending(files, new Set(["f2"])).map((f) => f.id), ["f1", "f3"]);
check("F21 nothing pending -> the whole list", withoutPending(files, new Set()).map((f) => f.id), ["f1", "f2", "f3"]);
check("F21 malformed list -> []", withoutPending(undefined, new Set(["f1"])), []);

// F20
check("F20 the latest preview request shows", isLatestRequest(3, 3), true);
check("F20 an earlier request (A after B) is dropped", isLatestRequest(2, 3), false);

// F25 (the real pdf-lib error, so a wording change upstream fails here)
check("F25 pdf-lib's encrypted error is recognised", isEncryptedPdfError(new EncryptedPDFError()), true);
check("F25 other errors are not", [isEncryptedPdfError(new Error("Failed to parse PDF")), isEncryptedPdfError("is encrypted"), isEncryptedPdfError(null)], [false, false, false]);
check("F25 the note points at the original option", ENCRYPTED_PDF_WATERMARK_NOTE.includes('"Download the original without a watermark"'), true);

// F23 (synthetic counts)
check("F23 stocks: bought / sold", uploadResult("stocks", {readFromStatement: {buy: 4, sold: 2}, inserted: {buy: 4, sold: 2}}),
    {type: "success", message: "File read successfully. Bought 4 · Sold 2."});
check("F23 EPF says deposits, not Bought", uploadResult("epf", {readFromStatement: {buy: 12, sold: 0}, inserted: {buy: 12, sold: 0}}),
    {type: "success", message: "File read successfully. Added 12 deposits."});
check("F23 NPS says contributions, and notes repeats", uploadResult("nps", {readFromStatement: {buy: 5, sold: 0}, inserted: {buy: 1, sold: 0}}),
    {type: "success", message: "File read successfully. Added 1 contribution (4 entries were already recorded or skipped)."});
check("F23 nothing read -> warning, not success", uploadResult("epf", {readFromStatement: {buy: 0, sold: 0}, inserted: {buy: 0, sold: 0}}).type, "warning");
check("F23 nothing inserted -> info, recorded or skipped", uploadResult("stocks", {readFromStatement: {buy: 3, sold: 1}, inserted: {buy: 0, sold: 0}}),
    {type: "info", message: "Nothing new was added: the 4 entries in this file were already recorded or skipped."});
check("F23 a {} response is not 'uploaded successfully'", uploadResult("stocks", {}).type, "warning");
check("F23 undefined details -> warning", uploadResult("nps", undefined).type, "warning");
check("F23 legacy total_rows shape kept", uploadResult("stocks", {total_rows: 9, inserted: 7, duplicates: 2, skipped: 0}),
    {type: "success", message: "File read successfully. Inserted 7, Duplicates 2, Skipped 0"});
check("F23 junk counts read as 0", uploadResult("stocks", {readFromStatement: {buy: -1, sold: NaN}, inserted: {buy: 2, sold: 0}}).type, "warning");

// F24
check("F24 stocks: XLSX only (no F&O claim)", [UPLOAD_FORMATS.stocks.hint, UPLOAD_FORMATS.stocks.accept], ["Zerodha equity tradebook · XLSX", ".xlsx"]);
check("F24 NPS / EPF: PDF only", [UPLOAD_FORMATS.nps.accept, UPLOAD_FORMATS.epf.accept], [".pdf", ".pdf"]);
check("F24 type checks per asset", [
    isAcceptedUpload("stocks", {type: "", name: "tradebook.xlsx"}),
    isAcceptedUpload("stocks", {type: "application/pdf", name: "x.pdf"}),
    isAcceptedUpload("epf", {type: "application/pdf", name: "passbook"}),
    isAcceptedUpload("nps", {type: "text/csv", name: "x.csv"}),
], [true, false, true, false]);

const filesTsx = readFileSync("src/pages/Files/Files.tsx", "utf8");
const upload = readFileSync("src/components/FileUploadComponent/FileUpload.tsx", "utf8");
const emails = readFileSync("src/components/InvestmentEmails/InvestmentEmails.tsx", "utf8");
const invSvc = readFileSync("src/services/investmentService.ts", "utf8");

check("F21 loadFiles filters files and folders in their undo window",
    filesTsx.includes("setFiles(withoutPending(data.files, pendingFileIdsRef.current));")
    && filesTsx.includes("setFolders(withoutPending(data.folders, pendingFolderIdsRef.current));")
    && filesTsx.includes("useEffect(() => { pendingFileIdsRef.current = new Set(pendingDeletes.keys()); }, [pendingDeletes]);")
    && filesTsx.includes("useEffect(() => { pendingFolderIdsRef.current = new Set(pendingFolderDeletes.keys()); }, [pendingFolderDeletes]);"), true);
check("F20 preview: token per request, stale results dropped, replaced URL revoked",
    filesTsx.includes("const token = ++previewSeqRef.current;")
    && filesTsx.includes("setPreviewUrl((prev) => { if (prev) URL.revokeObjectURL(prev); return null; });")
    && (filesTsx.match(/if \(!isLatestRequest\(token, previewSeqRef\.current\)\) return;/g) ?? []).length === 2
    && /const closePreview = \(\) => \{\s*previewSeqRef\.current \+= 1;/.test(filesTsx), true);
check("F25 an encrypted PDF keeps the watermark dialog open with the note",
    /if \(isEncryptedPdfError\(e\)\) \{\s*keepDialog = true;\s*setPayload\(\{type: 'warning', message: ENCRYPTED_PDF_WATERMARK_NOTE\}\);/.test(filesTsx)
    && filesTsx.includes("if (!keepDialog) setDownloadWatermarkFile(null);"), true);
check("F23/F24 the upload dialog uses uploadResult + UPLOAD_FORMATS",
    upload.includes("const outcome = uploadResult(asset, response?.data?.Details);")
    && upload.includes("setPayload({type: outcome.type, message: outcome.message});")
    && upload.includes("{UPLOAD_FORMATS[asset].hint}") && upload.includes("accept={UPLOAD_FORMATS[asset].accept}")
    && upload.includes("if (!isAcceptedUpload(asset, f)) {") && upload.includes("{UPLOAD_FORMATS[asset].wrongType}")
    && !upload.includes("detected automatically") && !upload.includes('type: "success", message}'), true);
check("F27 emails: error state before 'No emails found', with Retry",
    /emails\.length === 0 && loadFailed\) \{[\s\S]{0,200}role="alert"[\s\S]{0,200}loadEmails\(page\)/.test(emails)
    && emails.indexOf("emails.length === 0 && loadFailed") < emails.indexOf('"No emails found."'), true);
check("F27 emails: {} response guarded, list + body ordering guards",
    emails.includes("setEmails(Array.isArray(data?.emails) ? data.emails : []);")
    && (emails.match(/if \(token !== listSeqRef\.current\) return;/g) ?? []).length === 2
    && (emails.match(/if \(token !== bodySeqRef\.current\) return;/g) ?? []).length === 2
    && /const handleClose = \(\) => \{\s*bodySeqRef\.current \+= 1;/.test(emails), true);
check("F47 email bodies are fetched with cache: false",
    invSvc.includes("axios.get('/fetchEmailBody', {params: {gmailId}, cache: false})"), true);

if (failures > 0) {
    console.log(`\n${failures} vaultPending check(s) FAILED`);
    process.exit(1);
}
console.log("\nAll vaultPending checks passed");
