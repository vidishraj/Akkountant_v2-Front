// Checks for ak-zwp0 (phone chat audit ak-cgxj): room for the conversation with
// the keyboard up, 44px confirm buttons, decision turns, a growing composer and
// failed turns. Static checks on the shipped sources plus pure helpers; no
// test runner:
//   npx esbuild src/components/AgentChat/chatPhone.check.ts --bundle --platform=node --format=esm \
//     --packages=external --outfile=node_modules/.cache/chatPhone.check.mjs && node node_modules/.cache/chatPhone.check.mjs
import {readFileSync} from "node:fs";
import {FAILED_TURN_TITLE, failedTurnDetail, retryTextFor} from "./failedTurn.ts";
import {composerHeightPx} from "./composerSize.ts";
import {CANCEL_TURN_TEXT, CONFIRM_TURN_PREFIX, decisionLine, decisionTurn, humanizeTool} from "./decisionTurn.ts";

let failures = 0;
const check = (label: string, actual: unknown, expected: unknown): void => {
    if (JSON.stringify(actual) === JSON.stringify(expected)) {
        console.log(`ok   ${label}`);
        return;
    }
    failures += 1;
    console.log(`FAIL ${label}: got ${JSON.stringify(actual)}, want ${JSON.stringify(expected)}`);
};
// Body of the first `@media <query> {` block whose body contains `marker` (brace-matched), or "".
const media = (css: string, query: string, marker = ""): string => {
    let from = 0;
    for (;;) {
        const at = css.indexOf(`@media ${query} {`, from);
        if (at < 0) return "";
        let depth = 0;
        for (let i = css.indexOf("{", at); i < css.length; i += 1) {
            if (css[i] === "{") depth += 1;
            if (css[i] === "}" && --depth === 0) {
                const body = css.slice(at, i + 1);
                if (body.includes(marker)) return body;
                from = i;
                break;
            }
        }
    }
};
// The declarations of the rule whose selector list includes `selector` (no nested braces), or "".
const rule = (body: string, selector: string): string => {
    const re = new RegExp(`(^|[},])\\s*([^{}]*?${selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}[^{}]*)\\{([^}]*)\\}`, "m");
    const m = re.exec(body);
    return m ? m[3] : "";
};

const scss = readFileSync("src/components/AgentChat/AgentChat.module.scss", "utf8");
const TYPING = ".drawer:has(.textInput:focus)";

// F2: keyboard up on a touch screen → compact chrome, whatever the height.
const typing = media(scss, "(pointer: coarse)", TYPING);
check("F2: a touch-screen typing block exists", typing.length > 0, true);
check("F2: subtitle hidden while typing", /display:\s*none/.test(rule(typing, `${TYPING} .headerSub`)), true);
check("F2: suggestion chips hidden while typing", /display:\s*none/.test(rule(typing, `${TYPING} .promptChips`)), true);
check("F2: header tightened while typing", /padding:\s*4px 12px 2px 16px/.test(rule(typing, `${TYPING} .header`)), true);
check("F2: the title is never hidden", rule(typing, `${TYPING} .headerTitle`), "");
check("F2: the composer itself is never hidden", /(\.inputArea|\.textInput)\s*[,{][^}]*display:\s*none/.test(typing), false);

// F1: short (landscape) + typing → the history row steps aside too, only then.
// The short-viewport block nests it: `.drawer:has(.textInput:focus) { .historyBar, … { display: none } }`.
const shortTyping = media(scss, "(max-height: 500px)", TYPING);
const nestedTyping = (() => { const at = shortTyping.indexOf(`${TYPING} {`); return at < 0 ? "" : shortTyping.slice(at, shortTyping.indexOf("\n  }\n", at)); })();
check("F1: short typing block exists", nestedTyping.length > 0, true);
check("F1: history row hidden while typing when short", /\.historyBar\s*[,{][^}]*display:\s*none/.test(nestedTyping), true);
check("F1: history row not hidden while typing on a tall phone", rule(typing, `${TYPING} .historyBar`), "");
check("F1: history row not hidden when short but not typing", /\.historyBar\s*\{[^}]*display:\s*none/.test(media(scss, "(max-height: 500px)")), false);

// F4: Confirm / Cancel are 44px tall on touch screens (were 36px).
const confirmBtn = (() => { const at = scss.indexOf(".confirmBtn {"); return at < 0 ? "" : scss.slice(at, scss.indexOf("\n}\n", at)); })();
check("F4: confirm buttons reach 44px on touch", /@media \(pointer: coarse\) \{[^}]*min-height:\s*44px/.test(confirmBtn), true);
const tsxF4 = readFileSync("src/components/AgentChat/AgentChat.tsx", "utf8");
check("F4: both Confirm and Cancel use .confirmBtn", (tsxF4.match(/styles\.confirmBtn\}/g) || []).length >= 2, true);

// F5: Apply / Cancel turns are not user bubbles.
check("F5: confirm turn recognised", decisionTurn("Yes, proceed with delete_transaction"), {decision: "confirmed", tool: "delete_transaction"});
check("F5: cancel turn recognised", decisionTurn("No, cancel that operation."), {decision: "cancelled", tool: null});
check("F5: typed text is never a decision turn", [decisionTurn("Yes, proceed with the delete please"), decisionTurn("yes, proceed with delete_transaction"), decisionTurn("No, cancel that operation"), decisionTurn("Yes"), decisionTurn(""), decisionTurn(null), decisionTurn([{type: "text", text: "Yes, proceed with x"}])], [null, null, null, null, null, null, null]);
check("F5: tool names read as words", [humanizeTool("delete_transaction"), humanizeTool("insert_investment"), humanizeTool("")], ["Delete transaction", "Insert investment", ""]);
check("F5: history line text", [decisionLine({decision: "confirmed", tool: "delete_transaction"}), decisionLine({decision: "cancelled", tool: null})], ["You confirmed: Delete transaction", "You cancelled the change"]);
const tsxF5 = readFileSync("src/components/AgentChat/AgentChat.tsx", "utf8");
check("F5: the wire texts still match what handleConfirm sends", tsxF5.includes("sendMessage(`" + CONFIRM_TURN_PREFIX + "${confirmDialog.tool}`") && (tsxF5.match(new RegExp(`sendMessage\\("${CANCEL_TURN_TEXT.replace(".", "\\.")}"`, "g")) || []).length === 2, true);
check("F5: a decision turn renders no user bubble", /decision \? \(\s*proposals\.some\(\(p\) => p\.beforeIndex === i \+ 1\) \? null : \(/.test(tsxF5), true);
check("F5: without a live record it reads as the decision line", tsxF5.includes("{decisionLine(decision)}"), true);
// fkqi F36: history is built by historyForApi (apiHistory.ts), which drops
// only local error turns; decision turns still go.
const apiBuildF5 = tsxF5.slice(tsxF5.indexOf("const buildMessagesForAPI"), tsxF5.indexOf("}, [messages]);", tsxF5.indexOf("const buildMessagesForAPI")));
const apiHistF5 = readFileSync("src/components/AgentChat/apiHistory.ts", "utf8");
check("F5: decision turns are still sent to the API (history unchanged)", apiBuildF5.includes("return historyForApi(messages);") && !apiBuildF5.includes("decisionTurn") && !apiHistF5.includes("decisionTurn") && apiHistF5.includes("messages.filter((m) => !m.failed)"), true);

// F6: the composer grows with its text, within the CSS bounds.
check("F6: border-box height = content + padding + border", composerHeightPx({scrollHeight: 120, borderY: 2, paddingY: 12, boxSizing: "border-box"}), 122);
check("F6: content-box height = content only", composerHeightPx({scrollHeight: 120, borderY: 2, paddingY: 12, boxSizing: "content-box"}), 108);
check("F6: fractional heights round up (no 1px scroll)", composerHeightPx({scrollHeight: 66.4, borderY: 2, paddingY: 12, boxSizing: "border-box"}), 69);
const tsxF6 = readFileSync("src/components/AgentChat/AgentChat.tsx", "utf8");
check("F6: height re-measured on every text change", /const fitComposer = useCallback\(\(\) => \{\s*const el = inputRef\.current;\s*if \(!el\) return;\s*el\.style\.height = "auto";\s*el\.style\.height = `\$\{composerHeightPx\(readComposerMetrics\(el, getComputedStyle\(el\)\)\)\}px`;\s*\}, \[\]\);\s*useLayoutEffect\(\(\) => \{\s*fitComposer\(\);\s*\}, \[inputText, isOpen, fitComposer\]\)/.test(tsxF6), true);
check("F6 (review n3): refit on resize and orientationchange, listeners removed", ["resize", "orientationchange"].every((ev) => tsxF6.includes(`window.addEventListener("${ev}", fitComposer);`) && tsxF6.includes(`window.removeEventListener("${ev}", fitComposer);`)), true);
const composerRule = (() => { const at = scss.indexOf(".inputArea .textInput {\n  resize"); return at < 0 ? "" : scss.slice(at, scss.indexOf("\n}\n", at)); })();
check("F6: no resize grip (two-class selector beats textarea.input)", /resize:\s*none/.test(composerRule), true);
check("F6: scrolls past its max-height", /overflow-y:\s*auto/.test(composerRule), true);
check("F6: starts as one 44px row on touch", /@media \(pointer: coarse\) \{\s*min-height:\s*44px/.test(composerRule), true);
check("F6: still capped (140px; 72px when short)", /max-height:\s*140px/.test(scss.slice(scss.indexOf(".textInput {"), scss.indexOf("}", scss.indexOf(".textInput {")))) && /max-height:\s*72px/.test(media(scss, "(max-height: 500px)")), true);

// F7: a failed turn reads as an alert with Try again when a resend is safe.
check("F7: plain question → resend it", retryTextFor("  Why did travel jump?  ", false, false), "Why did travel jump?");
check("F7 (review n2): a decision turn's text is never retried, even when sent without overrides", [retryTextFor("No, cancel that operation.", false, false), retryTextFor("Yes, proceed with delete_transaction", false, false)], [null, null]);
check("F7: no Try again with attachments / for a decision turn / for nothing", [retryTextFor("Read this PDF", true, false), retryTextFor("Yes, proceed with delete_transaction", false, true), retryTextFor("   ", false, false)], [null, null, null]);
check("F7: detail drops the prefix", [failedTurnDetail("Error: Synthetic upstream error"), failedTurnDetail("Connection error: Failed to fetch"), failedTurnDetail("Error:"), failedTurnDetail(null)], ["Synthetic upstream error", "Failed to fetch", "", ""]);
check("F7: title", FAILED_TURN_TITLE, "The reply stopped before it finished.");
const tsxF7 = readFileSync("src/components/AgentChat/AgentChat.tsx", "utf8");
check("F7: both failure paths mark the message", (tsxF7.match(/failed: (isConfirmTokenReject \? \{ retryText: null \} : )?failedTurn/g) || []).length, 2);
check("F7: no Try again after a confirm-token reject (a fresh card redoes it)", tsxF7.includes("failed: isConfirmTokenReject ? { retryText: null } : failedTurn,"), true);
check("F7: the history text is unchanged (still Error: / Connection error:)", /content: `Error: \$\{message\}`,\s*failed: /.test(tsxF7) && tsxF7.includes("content: `Connection error: ${err instanceof Error ? err.message : \"Unknown error\"}`,"), true);
check("F7: retry decided per turn (attachments, decision turn)", tsxF7.includes("retryText: retryTextFor(messageText, attachmentIds.length > 0, Boolean(overrides)),"), true);
check("F7 (review n1, privacy): the failed-turn detail goes through the Hide amounts mask", tsxF7.includes("{shown(failedTurnDetail(msg.content))}") && !/>\{failedTurnDetail\(msg\.content\)\}</.test(tsxF7), true);
check("F7: rendered as an alert", /className=\{styles\.failedTurn\} role="alert"/.test(tsxF7), true);
check("F7: Try again only on the latest message, disabled while busy", /msg\.failed\.retryText && i === messages\.length - 1 && \(\s*<button[\s\S]{0,260}onClick=\{\(\) => void sendMessage\(msg\.failed\?\.retryText \?\? undefined\)\}\s*disabled=\{isLoading\}/.test(tsxF7), true);
// fkqi F36: failed turns are now left out entirely; the flag is never serialised.
const apiHistF7 = readFileSync("src/components/AgentChat/apiHistory.ts", "utf8");
const toApiAt = apiHistF7.indexOf("export function historyMessageForApi");
const toApiF7 = toApiAt < 0 ? "" : apiHistF7.slice(toApiAt, apiHistF7.indexOf("\n}\n", toApiAt));
check("F7: the failed flag never reaches the API", toApiF7.length > 0 && !/failed/.test(toApiF7.slice(toApiF7.indexOf("return"))) && !tsxF7.slice(tsxF7.indexOf("const buildMessagesForAPI"), tsxF7.indexOf("}, [messages]);", tsxF7.indexOf("const buildMessagesForAPI"))).includes("failed:"), true);
const retryRule = (() => { const at = scss.indexOf(".failedTurnRetry {"); return at < 0 ? "" : scss.slice(at, scss.indexOf("\n}\n", at)); })();
check("F7: Try again is 44px on touch", /@media \(pointer: coarse\) \{\s*min-height:\s*44px/.test(retryRule), true);

if (failures > 0) {
    console.log(`\n${failures} chatPhone check(s) FAILED`);
    process.exit(1);
}
console.log("\nAll chatPhone checks passed");
