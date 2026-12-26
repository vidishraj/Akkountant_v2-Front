// Checks for ak-fkqi slice 2, assistant area (F31, F32, F33, F34, F36, F38,
// F48 decision record / header list / ErrorBoundary). Synthetic data only:
//   scripts/run-checks src/components/AgentChat/turnRules.check.ts
import {readFileSync} from "node:fs";
import {commandWaitsForReply, decisionSends, tokensAfterTurn} from "./turnRules.ts";
import {historyForApi} from "./apiHistory.ts";
import {isNonTerminalError, normalizeSseEvent} from "../../utils/sseFrames.ts";
import {maskAmountsInText} from "../../utils/maskAmounts.ts";
import {ERROR_BOUNDARY_DETAIL, ERROR_BOUNDARY_STALE_DETAIL, errorBoundaryDetail} from "../../utils/errorBoundaryCopy.ts";

let failures = 0;
const check = (label: string, actual: unknown, expected: unknown): void => {
    if (JSON.stringify(actual) === JSON.stringify(expected)) {
        console.log(`ok   ${label}`);
        return;
    }
    failures += 1;
    console.log(`FAIL ${label}: got ${JSON.stringify(actual)}, want ${JSON.stringify(expected)}`);
};

// F38
check("F38 tokens a turn carried are dropped at its end", tokensAfterTurn(["t1", "t2", "t3"], ["t2"]), ["t1", "t3"]);
check("F38 a turn that carried none leaves the armed list", tokensAfterTurn(["t1"], []), ["t1"]);
check("F38 already-removed (outcome) tokens are fine", tokensAfterTurn([], ["t1"]), []);

// F48 decision record
const none = new Set<string>();
check("F48 Cancel always sends (with or without a token)", [decisionSends(false, undefined, none, false), decisionSends(false, "t1", new Set(["t1"]), false)], [true, true]);
check("F48 Confirm sends only with a live, uncancelled token",
    [decisionSends(true, "t1", none, false), decisionSends(true, undefined, none, false), decisionSends(true, "", none, false), decisionSends(true, "t1", new Set(["t1"]), false)],
    [true, false, false, false]);
check("B-m2 neither Confirm nor Cancel sends while an attachment uploads",
    [decisionSends(true, "t1", none, true), decisionSends(false, "t1", none, true), decisionSends(false, undefined, none, true)],
    [false, false, false]);

// F34
check("F34 send / load wait while a reply streams", [commandWaitsForReply("send_message", true), commandWaitsForReply("load_conversation", true)], [true, true]);
check("F34 nothing waits when idle; drafts / open never wait",
    [commandWaitsForReply("send_message", false), commandWaitsForReply("draft_message", true), commandWaitsForReply("open_drawer", true)], [false, false, false]);

// F36 (synthetic thread)
const thread = [
    {role: "user" as const, content: "q1"},
    {role: "assistant" as const, content: "Error: boom", failed: {retryText: "q1"}},
    {role: "user" as const, content: "q1 again"},
    {role: "assistant" as const, content: [{type: "text", text: "a"}, {type: "file_attachment"}, {type: "text", text: "b"}]},
];
check("F36 local error turns are not sent to the model", historyForApi(thread),
    [{role: "user", content: "q1"}, {role: "user", content: "q1 again"}, {role: "assistant", content: "ab"}]);

// F33 / F32
check("F33 a typeless frame on `event: error` becomes an error", normalizeSseEvent({message: "x", code: "server_exception:E"}, "error"),
    {message: "x", code: "server_exception:E", type: "error"});
check("F33 typed frames and other event names are untouched",
    [normalizeSseEvent({type: "text", content: "hi"}, "error"), normalizeSseEvent({message: "x"}, undefined), normalizeSseEvent(7, "error")],
    [{type: "text", content: "hi"}, {message: "x"}, 7]);
check("F32 confirm_unavailable is a notice; other errors end the turn",
    [isNonTerminalError({type: "error", code: "confirm_unavailable"}), isNonTerminalError({type: "error", code: "server_exception:E"}), isNonTerminalError({type: "error"}), isNonTerminalError(null)],
    [true, false, false, false]);

// F31 masking (synthetic amounts)
check("F31 plain 2-dp money is masked", [maskAmountsInText("Total: 9999.50"), maskAmountsInText("| 3200.00 |")], ["Total: ₹ ••••", "| ₹ •••• |"]);
check("F31 small decimals, percentages and versions stay",
    [maskAmountsInText("pi 3.14"), maskAmountsInText("up 12.50%"), maskAmountsInText("rate 7.10"), maskAmountsInText("v1.2.3")],
    ["pi 3.14", "up 12.50%", "rate 7.10", "v1.2.3"]);

// F48 ErrorBoundary
check("F48 ErrorBoundary never shows the raw message",
    [errorBoundaryDetail(new Error("GET /api/secret/123 failed")), errorBoundaryDetail(null)], [ERROR_BOUNDARY_DETAIL, ERROR_BOUNDARY_DETAIL]);
const chunkErr = new Error("Failed to fetch dynamically imported module: /assets/x.js");
check("F48 a stale chunk says reload", errorBoundaryDetail(chunkErr), ERROR_BOUNDARY_STALE_DETAIL);

const chat = readFileSync("src/components/AgentChat/AgentChat.tsx", "utf8");
const svc = readFileSync("src/services/agentService.ts", "utf8");
const header = readFileSync("src/components/Header/AgentHeaderInput.tsx", "utf8");
const headerScss = readFileSync("src/components/Header/Header.module.scss", "utf8");
const eb = readFileSync("src/components/ErrorBoundary.tsx", "utf8");

check("F33 the stream normalises frames before the type switch",
    /event = normalizeSseEvent\(event, ev\.event\);\s*switch \(event\.type\) \{/.test(svc), true);
check("F32 the error case routes confirm_unavailable to onNotice and does not settle",
    /case "error":[\s\S]{0,200}if \(isNonTerminalError\(event\)\) \{\s*callbacks\.onNotice\?\.\(event\.message \|\| ""\);\s*break;\s*\}\s*settle\.error\(/.test(svc), true);
check("F32 AgentChat shows the notice as a warning toast",
    /onNotice: \(message\) => \{\s*if \(message\) setPayload\(\{type: "warning", message\}\);/.test(chat), true);
check("F36 buildMessagesForAPI uses historyForApi", chat.includes("return historyForApi(messages);") && !chat.includes("apiMessages.push(historyMessageForApi(msg))"), true);
check("F38 the turn's finally drops the tokens it carried",
    /\} finally \{\s*if \(turnAbortRef\.current === turnAbort\) turnAbortRef\.current = null;[\s\S]{0,250}setConfirmedCalls\(\(prev\) => tokensAfterTurn\(prev, effectiveCalls\)\);/.test(chat), true);
check("F48 handleConfirm returns (and releases the ref) before recording when nothing is sent",
    /if \(!decisionSends\(approved, token, cancelledIdsRef\.current, hasUploadingAttachment\)\) \{\s*decisionInFlightRef\.current = false;\s*return;\s*\}/.test(chat)
    && chat.indexOf("if (!decisionSends(approved, token") < chat.indexOf("setProposals((prev) => ["), true);
check("B-m2 handleConfirm bails while uploading, before arming anything, and re-binds on it",
    /if \(isLoading\) return;[\s\S]{0,250}if \(hasUploadingAttachment\) return;/.test(chat)
    && chat.indexOf("if (hasUploadingAttachment) return;") < chat.indexOf("decisionInFlightRef.current = true;")
    && chat.includes("[isLoading, hasUploadingAttachment, sendMessage, messages.length]"), true);
check("B-m2 Confirm and token Cancel buttons are disabled while uploading",
    chat.includes("disabled={isLoading || hasUploadingAttachment || blockedReason !== null}")
    && chat.includes("disabled={(isLoading || hasUploadingAttachment) && Boolean(confirmDialog.confirmId)}"), true);
check("F34 a waiting command stays on the bridge and the effect re-runs on isLoading",
    /if \(commandWaitsForReply\(command\.type, isLoading\)\) \{\s*setIsOpen\(true\);\s*return;\s*\}/.test(chat)
    && chat.includes("}, [command, clearCommand, sendMessage, switchConversation, agentType, isLoading]);"), true);
check("F31 header conversation titles are masked under Hide amounts",
    header.includes("const titleShown = (t: string): string => (amountsHidden ? maskAmountsInText(t) : t);")
    && header.includes("{titleShown(conv.title)}") && !header.includes(">\n              {conv.title}\n"), true);
check("F48 header list: real buttons, keyboard (ArrowDown / ArrowUp / Escape), focus style",
    /<button\s+type="button"\s+key=\{conv\.id\}\s+className=\{styles\.dropdownItem\}\s+onClick=\{\(\) => handleConversationClick\(conv\.id\)\}/.test(header)
    && !header.includes("onMouseDown={() => handleConversationClick")
    && header.includes('if (e.key === "ArrowDown" && showDropdown && visibleConversations.length > 0)')
    && header.includes('if (e.key === "Escape" && showDropdown)') && header.includes("onKeyDown={handleListKeyDown}")
    && /\.dropdownItem \{[\s\S]*?&:focus-visible \{\s*outline: 2px solid/.test(headerScss), true);
check("F48 ErrorBoundary renders errorBoundaryDetail, not error.message",
    eb.includes("{errorBoundaryDetail(this.state.error)}") && !eb.includes("{this.state.error?.message}"), true);

if (failures > 0) {
    console.log(`\n${failures} turnRules check(s) FAILED`);
    process.exit(1);
}
console.log("\nAll turnRules checks passed");
