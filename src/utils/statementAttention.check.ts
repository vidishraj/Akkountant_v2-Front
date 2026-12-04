// Checks for utils/statementAttention.ts + the ak-az5r attention item
// (ak-az5r). No test runner in the repo; run with:
//   npx esbuild src/utils/statementAttention.check.ts --bundle --platform=node \
//     --format=esm --outfile=node_modules/.cache/statementAttention.check.mjs \
//     && node node_modules/.cache/statementAttention.check.mjs
// All ids / subjects below are synthetic.
import {
    agedOutLine,
    attentionReasonSummary,
    gmailIdFromFileId,
    isTextRetryable,
    normalizeStatementAttention,
    reasonCodeFromText,
    retryableGmailIds,
    retryOutcome,
    statementReasonCode,
    statementReasonLine,
} from "./statementAttention.ts";
import {buildAttentionItems, STATEMENTS_ATTENTION_HREF, STATEMENTS_PASSWORDS_HREF} from "./attentionItems.ts";

let failures = 0;
const check = (label: string, actual: unknown, expected: unknown): void => {
    if (JSON.stringify(actual) === JSON.stringify(expected)) {
        console.log(`ok   ${label}`);
        return;
    }
    failures += 1;
    console.log(`FAIL ${label}: got ${JSON.stringify(actual)}, want ${JSON.stringify(expected)}`);
};

// ── reason codes (BE REASON_TEXT prefixes, ak-fc7z) ──
check("unlock_failed prefix", reasonCodeFromText("unlock_failed: the PDF password could not be found or was wrong; the agent was not run"), "unlock_failed");
check("no_rows prefix", reasonCodeFromText("no_rows: a statement PDF produced no transactions; retried next run"), "no_rows");
check("ingest_incomplete prefix", reasonCodeFromText("ingest_incomplete: failed or rejected chunks; retried next run"), "ingest_incomplete");
check("BE needs_attention summary_text lead", reasonCodeFromText("Needs attention: no_rows: a statement PDF produced no transactions"), "no_rows");
check("unknown code → null", reasonCodeFromText("timeout: agent took too long"), null);
check("plain text → null", reasonCodeFromText("Processing failed"), null);
check("empty → null", reasonCodeFromText(""), null);
check("counter reason wins over text",
    statementReasonCode({summary_text: "no_rows: x", extraction_summary: {_attempts: {reason: "unlock_failed", count: 3}}}), "unlock_failed");
check("non-code counter reason falls back to text",
    statementReasonCode({summary_text: "ingest_incomplete: x", extraction_summary: {_attempts: {reason: "manual_retry", count: 0}}}), "ingest_incomplete");

// ── card reason line ──
check("needs_attention line",
    statementReasonLine({status: "needs_attention", summary_text: "Needs attention: unlock_failed: the PDF password could not be found"}),
    "Password needed · The PDF couldn't be opened with your saved password. Stopped retrying after 3 tries.");
check("failed line (still in window)",
    statementReasonLine({status: "failed", summary_text: "no_rows: a statement PDF produced no transactions"}),
    "No transactions found · The PDF was read but had no transactions in it. It will be retried on the next mail run.");
check("failed line (aged out)",
    statementReasonLine({status: "failed", summary_text: "ingest_incomplete: chunks"}, {agedOut: true}),
    "Import incomplete · Part of the statement couldn't be imported. Too old to be retried automatically.");
check("processed → no line", statementReasonLine({status: "processed", summary_text: "no_rows: x"}), null);
check("skipped → no line", statementReasonLine({status: "skipped", summary_text: "Not a statement"}), null);
check("failed without a known code → null (card keeps BE text)", statementReasonLine({status: "failed", summary_text: "Processing failed"}), null);

// ── ak-vheo: failed TEXT rows ──
check("failed text → retryable", isTextRetryable({status: "failed", processing_type: "text"}), true);
check("failed pdf → not (sweep / agedOut own it)", isTextRetryable({status: "failed", processing_type: "pdf"}), false);
check("failed legacy (null type) → not", isTextRetryable({status: "failed", processing_type: null}), false);
check("failed, type missing → not", isTextRetryable({status: "failed"}), false);
check("processed text → not", isTextRetryable({status: "processed", processing_type: "text"}), false);
check("needs_attention text → not via this rule", isTextRetryable({status: "needs_attention", processing_type: "text"}), false);
check("failed text line keeps BE text + no-auto-retry truth",
    statementReasonLine({status: "failed", processing_type: "text", summary_text: "Could not parse the alert"}),
    "Could not parse the alert. Not retried automatically. Use Retry to try again.");
check("failed text line, empty BE text",
    statementReasonLine({status: "failed", processing_type: "text", summary_text: ""}),
    "Processing failed. Not retried automatically. Use Retry to try again.");
check("failed text with a PDF reason code still uses the code line",
    statementReasonLine({status: "failed", processing_type: "text", summary_text: "no_rows: x"})?.startsWith("No transactions found"), true);
check("failed TEXT row with a code never promises an automatic retry",
    statementReasonLine({status: "failed", processing_type: "text", summary_text: "no_rows: x"}),
    "No transactions found · The PDF was read but had no transactions in it. Not retried automatically. Use Retry to try again.");
check("failed PDF row with a code still says it retries next run",
    statementReasonLine({status: "failed", processing_type: "pdf", summary_text: "no_rows: x"})?.endsWith("It will be retried on the next mail run."), true);
check("failed legacy row without a code → null (BE text shown as before)",
    statementReasonLine({status: "failed", processing_type: null, summary_text: "Processing failed"}), null);

// ── ids ──
check("pe_ prefix → gmail id", gmailIdFromFileId("pe_18c0ffee"), "18c0ffee");
check("local upload → not retryable", gmailIdFromFileId("local_abc"), null);
check("bare pe_ → null", gmailIdFromFileId("pe_"), null);
check("undefined → null", gmailIdFromFileId(undefined), null);

// ── GET /statementAttention normalisation ──
const raw = {
    count: 3,
    by_reason: {unlock_failed: 2, no_rows: 1, bogus: "x"},
    items: [
        {gmail_id: "g1", subject: "s", sender: null, category: "bank_statement", reason: "unlock_failed", attempts: 3, last_attempt_at: "2026-11-24T01:00:00Z"},
        {gmail_id: "g2", subject: "s", sender: null, category: "bank_statement", reason: "unlock_failed", attempts: 3, last_attempt_at: null},
        {gmail_id: "g3", subject: "s", sender: null, category: "bank_statement", reason: "no_rows", attempts: 3, last_attempt_at: null},
        {subject: "no id"},
        null,
    ],
    agedOut: {count: 60, items: [{gmail_id: "a1", subject: "old", sender: null, category: null, reason: null, last_attempt_at: null}]},
};
const n = normalizeStatementAttention(raw);
check("count consumed verbatim", n?.count, 3);
check("by_reason keeps only positive numbers", n?.byReason, {unlock_failed: 2, no_rows: 1});
check("items without gmail_id dropped", n?.items.map((i) => i.gmail_id), ["g1", "g2", "g3"]);
check("agedOut count is BE's (not the 50-item list length)", n?.agedOutCount, 60);
check("agedOut items", n?.agedOut.map((i) => i.gmail_id), ["a1"]);
check("pre-8gfj payload (no agedOut) → 0", normalizeStatementAttention({count: 0, by_reason: {}, items: []})?.agedOutCount, 0);
check("non-contract body (e.g. HTML 404 page) → null", normalizeStatementAttention("<html>"), null);
check("object without count → null", normalizeStatementAttention({error: "x"}), null);
check("retryable = items ∪ agedOut", [...retryableGmailIds(n)].sort(), ["a1", "g1", "g2", "g3"]);
check("retryable of null = empty", retryableGmailIds(null).size, 0);

// ── copy ──
check("reason summary, largest first", attentionReasonSummary({no_rows: 1, unlock_failed: 2}), "2 need a password · 1 with no transactions found");
check("reason summary singular", attentionReasonSummary({unlock_failed: 1, ingest_incomplete: 1}), "1 import incomplete · 1 needs a password");
check("unknown reason grouped as other", attentionReasonSummary({unknown: 2}), "2 other");
check("aged-out line plural", agedOutLine(4), "+ 4 older failed statements (no longer retried)");
check("aged-out line singular", agedOutLine(1), "+ 1 older failed statement (no longer retried)");

// ── POST /retryStatementEmail outcomes ──
check("200 queued", retryOutcome(200, {gmail_id: "g1", status: "failed", queued: true}).tone, "success");
check("409 ALREADY_QUEUED", retryOutcome(409, {error_code: "ALREADY_QUEUED"}).message, "Already queued for automatic retry.");
check("409 NOT_NEEDS_ATTENTION refreshes", retryOutcome(409, {error_code: "NOT_NEEDS_ATTENTION"}), {tone: "info", message: "This statement no longer needs attention.", refresh: true});
check("404 → error + refresh (row is gone)", retryOutcome(404, {error: "email not found"}), {tone: "error", message: "That statement wasn't found. It may have been deleted.", refresh: true});
check("400 → error, no refresh", retryOutcome(400, {error: "gmail_id is required"}).refresh, false);
check("500 → error, no refresh", retryOutcome(500, undefined).tone, "error");

// ── Home / bell item ──
const none = {digestStale: false, digestStaleSinceLabel: "", kiteAuthenticated: true, overdueInvoices: [], reconIssuesCount: 0};
check("unknown (null) → no item", buildAttentionItems({...none, statementAttention: null}), []);
check("omitted → no item", buildAttentionItems(none), []);
check("zero + zero → no item", buildAttentionItems({...none, statementAttention: {count: 0, byReason: {}, agedOutCount: 0}}), []);
const mixed = buildAttentionItems({...none, statementAttention: {count: 3, byReason: {unlock_failed: 2, no_rows: 1}, agedOutCount: 4}})[0];
check("mixed: title", mixed.title, "3 statements need attention");
check("mixed: sub has reasons + aged-out line", mixed.sub, "2 need a password · 1 with no transactions found + 4 older failed statements (no longer retried)");
check("mixed: routes to the Statements list", [mixed.cta, mixed.href], ["Review", STATEMENTS_ATTENTION_HREF]);
const pw = buildAttentionItems({...none, statementAttention: {count: 1, byReason: {unlock_failed: 1}, agedOutCount: 0}})[0];
check("password-only: singular title", pw.title, "1 statement needs attention");
check("password-only: opens the passwords dialog", [pw.cta, pw.href, pw.icon], ["Add password", STATEMENTS_PASSWORDS_HREF, "ph-lock-key"]);
const aged = buildAttentionItems({...none, statementAttention: {count: 0, byReason: {}, agedOutCount: 2}})[0];
check("aged-out only: title + sub", [aged.title, aged.sub], ["2 failed statements", "+ 2 older failed statements (no longer retried)"]);
check("order: after recon", buildAttentionItems({...none, reconIssuesCount: 1, statementAttention: {count: 1, byReason: {no_rows: 1}, agedOutCount: 0}}).map((i) => i.key),
    ["recon-open", "statement-attention"]);
check("bell (detail:false) shows counts only — same item",
    buildAttentionItems({...none, detail: false, statementAttention: {count: 1, byReason: {no_rows: 1}, agedOutCount: 0}})[0].sub,
    "1 with no transactions found");

if (failures > 0) {
    console.log(`\n${failures} statementAttention check(s) FAILED`);
    process.exit(1);
}
console.log("\nAll statementAttention checks passed");
