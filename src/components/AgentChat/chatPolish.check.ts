// Checks for ak-bs32 (phone chat audit ak-cgxj P3s F8-F13). Pure helpers plus
// static checks on the shipped sources; no test runner:
//   npx esbuild src/components/AgentChat/chatPolish.check.ts --bundle --platform=node --format=esm \
//     --packages=external --outfile=node_modules/.cache/chatPolish.check.mjs && node node_modules/.cache/chatPolish.check.mjs
import {readFileSync} from "node:fs";
import {middleSplit} from "../../utils/fileCardMeta.ts";
import {confirmBlockedReason, formatPreviewField, UNPARSED_DATE_NOTE} from "./confirmPreviewFormat.ts";
import {stopAllowed, STOPPED_TURN_TEXT} from "./stoppedTurn.ts";
import {createTurnSettler, STREAM_CLOSED_EARLY} from "../../services/streamSettle.ts";

let failures = 0;
const check = (label: string, actual: unknown, expected: unknown): void => {
    if (JSON.stringify(actual) === JSON.stringify(expected)) {
        console.log(`ok   ${label}`);
        return;
    }
    failures += 1;
    console.log(`FAIL ${label}: got ${JSON.stringify(actual)}, want ${JSON.stringify(expected)}`);
};
const tsx = readFileSync("src/components/AgentChat/AgentChat.tsx", "utf8");
const svc = readFileSync("src/services/agentService.ts", "utf8");
const card = readFileSync("src/components/AgentChat/FileAttachmentCard.tsx", "utf8");
const scss = readFileSync("src/components/AgentChat/AgentChat.module.scss", "utf8");
// Declarations of the first `selector {` block (to its matching brace), or "".
const block = (css: string, selector: string, from = 0): string => {
    const at = css.indexOf(`${selector} {`, from);
    if (at < 0) return "";
    let depth = 0;
    for (let i = css.indexOf("{", at); i < css.length; i += 1) {
        if (css[i] === "{") depth += 1;
        if (css[i] === "}" && --depth === 0) return css.slice(at, i + 1);
    }
    return "";
};

// F8: Stop for a question in flight, never for a decision turn.
check("F8: a question can be stopped", stopAllowed("Why did travel jump?", false), true);
check("F8: never a decision turn (sent with a token, or by its wire text)", [stopAllowed("Yes, proceed with delete_transaction", true), stopAllowed("No, cancel that operation.", false), stopAllowed("Yes, proceed with insert_investment", false)], [false, false, false]);
{
    const log: string[] = [];
    const s = createTurnSettler(() => log.push("done"), (e) => log.push(`error:${e}`), () => log.push("stopped"));
    s.stop(); s.done([]); s.finish();
    check("F8: stop is terminal and reported once as stopped", log, ["stopped"]);
    const log2: string[] = [];
    const t = createTurnSettler(() => log2.push("done"), (e) => log2.push(`error:${e}`), () => log2.push("stopped"));
    t.done([]); t.stop();
    check("F8: stop after done is ignored", log2, ["done"]);
    const log3: string[] = [];
    createTurnSettler(() => {}, (e) => log3.push(e)).stop();
    check("F8: without onStopped a stop still ends the turn", log3, [STREAM_CLOSED_EARLY]);
}
check("F8: the stream takes the abort signal", /signal\?: AbortSignal,\n\): Promise<void>/.test(svc) && /openWhenHidden: true,\s*signal,/.test(svc), true);
check("F8: an aborted stream ends with stop, not the closed-early error", svc.includes("if (signal?.aborted) settle.stop();\n  else settle.finish();"), true);
check("F8: no events handled after an abort", svc.includes("if (!ev.data || signal?.aborted) return;"), true);
check("F8: each turn gets its own abort, passed to the stream", tsx.includes("const turnAbort = new AbortController();") && tsx.includes("turnAbort.signal,\n        );"), true);
check("F8: Stop is decided per turn", tsx.includes("setStoppable(stopAllowed(messageText, Boolean(overrides)));"), true);
check("F8: Stop replaces Send only while a stoppable turn streams", /\{isLoading && stoppable \? \([\s\S]{0,400}onClick=\{\(\) => turnAbortRef\.current\?\.abort\(\)\}/.test(tsx), true);
check("F8: a stopped reply keeps what streamed", /onStopped: \(\) => \{[\s\S]{0,700}content: partial \?\? STOPPED_TURN_TEXT,[\s\S]{0,120}stopped: true,/.test(tsx), true);
check("F8: the stopped flag never reaches the API", !readFileSync("src/components/AgentChat/apiHistory.ts", "utf8").includes("stopped"), true);
check("F8: placeholder text", STOPPED_TURN_TEXT, "Stopped.");

// F9: long file names keep their tail.
check("F9: a date range stays whole (tail from the first date)", middleSplit("transactions_2026-11-01_2026-11-30_all_accounts_synthetic_export.csv"), {head: "transactions_", tail: "2026-11-01_2026-11-30_all_accounts_synthetic_export.csv"});
check("F9: short names are not split", middleSplit("report.pdf"), {head: "report.pdf", tail: ""});
check("F9: a name that starts with its date is not split", middleSplit("2026-11-01_2026-11-30_export.csv"), {head: "2026-11-01_2026-11-30_export.csv", tail: ""});
check("F9: no date → the last characters, from a separator", [middleSplit("abcdefghijklmnopqrstuvwxyz0123456789.csv"), middleSplit("Synthetic Invoices For Customer Group B.csv")], [{head: "abcdefghijklmnopqrstuvwx", tail: "yz0123456789.csv"}, {head: "Synthetic Invoices For Customer ", tail: "Group B.csv"}]);
check("F9: the split loses nothing", (({head, tail}) => head + tail)(middleSplit("Synthetic Export Statement 2026-04-01 to 2027-03-31.xlsx")), "Synthetic Export Statement 2026-04-01 to 2027-03-31.xlsx");
check("F9: both name spots render the split name", (card.match(/<FileName name=\{name\} \/>/g) || []).length, 2);
check("F9: the full (masked) name stays as the title", card.includes('<span className={styles.fileAttachmentName} title={name}>'), true);
check("F9: the head gives way first, then the tail ellipsizes", /flex:\s*0 100 auto/.test(block(scss, ".fileAttachmentNameHead")) && /text-overflow:\s*ellipsis/.test(block(scss, ".fileAttachmentNameHead")) && /flex:\s*0 1 auto/.test(block(scss, ".fileAttachmentNameTail")) && /text-overflow:\s*ellipsis/.test(block(scss, ".fileAttachmentNameTail")), true);

const phoneFile = (() => { const at = scss.indexOf("@media (max-width: 600px) {\n  .fileAttachmentCard {"); return at < 0 ? "" : block(scss, "@media (max-width: 600px)", at - 1); })();
check("F9: on phones the name wraps (up to 3 lines) instead of cutting", /white-space:\s*normal/.test(block(phoneFile, "  .fileAttachmentName")) && /-webkit-line-clamp:\s*3/.test(block(phoneFile, "  .fileAttachmentName")) && /overflow-wrap:\s*anywhere/.test(block(phoneFile, "  .fileAttachmentName")), true);

// F10: the drawer takes the full width on phones.
check("F10: drawer is full width at <=600px", /@media \(max-width: 600px\) \{\s*width:\s*100%;/.test(block(scss, ".drawer")), true);

// F11: history chips show more title on touch.
const touch = (() => { const at = scss.indexOf("@media (pointer: coarse) {\n  .newChatBtn,"); return at < 0 ? "" : block(scss, "@media (pointer: coarse)", at - 1); })();
check("F11: wider history chips on touch", /max-width:\s*min\(260px, 68vw\)/.test(block(touch, "  .historyChip")), true);

// F12: an unread date blocks Confirm (the BE would reject the insert).
const unparsed = {op: "insert", op_label: "Record purchase", fields: [{key: "date", label: "Date", value: "31/31/2026", unparsed: true}]};
const fine = {op: "insert", op_label: "Record purchase", fields: [{key: "date", label: "Date", value: "2026-11-30"}]};
check("F12: unread date → blocked with the reason", confirmBlockedReason(unparsed as never), UNPARSED_DATE_NOTE);
check("F12: readable date / no preview → not blocked", [confirmBlockedReason(fine as never), confirmBlockedReason(undefined)], [null, null]);
check("F12: the warning no longer promises a rejection the user could still trigger", /rejected/.test(formatPreviewField(unparsed.fields[0] as never).note ?? "") || /rejected/.test(UNPARSED_DATE_NOTE), false);
check("F12: the field row still warns", formatPreviewField(unparsed.fields[0] as never).warn, true);
check("F12: Confirm disabled while blocked", tsx.includes("disabled={isLoading || hasUploadingAttachment || blockedReason !== null}") && tsx.includes("aria-describedby={blockedReason ? blockedId : undefined}"), true);
check("F12: a disabled Confirm looks disabled", /&:disabled \{\s*opacity:\s*0\.45;/.test(block(scss, ".confirmBtn")), true);
check("F12: handleConfirm refuses a blocked confirm too", tsx.includes("if (approved && confirmBlockedReason(confirmDialog.preview) !== null) return;"), true);
check("F12: Cancel stays available", /handleConfirm\(confirmDialog, false\)[\s\S]{0,200}disabled=\{\(isLoading \|\| hasUploadingAttachment\) && Boolean\(confirmDialog\.confirmId\)\}/.test(tsx), true); // not blockedReason

// F13: wide tables and code blocks show an edge shadow while they scroll.
const md = block(scss, ".assistantMessage,\n.streamingIndicator");
check("F13: tables get edge shadows on their own background", /@include scroll-edge-shadows\(var\(--ac-border-strong\)\)/.test(block(md, "  table")), true);
check("F13: code blocks get edge shadows on their own background", /@include scroll-edge-shadows\(var\(--ac-surface\)\)/.test(block(md, "  pre")), true);
check("F13: covers scroll with the content, shadows stay", /\$bg 30%, transparent\) left center \/ 32px 100% no-repeat local/.test(scss) && /no-repeat scroll/.test(scss), true);

if (failures > 0) {
    console.log(`\n${failures} chatPolish check(s) FAILED`);
    process.exit(1);
}
console.log("\nAll chatPolish checks passed");
