// Checks for services/streamSettle.ts (ak-ds0q). No test runner:
//   npx esbuild src/services/streamSettle.check.ts --bundle --platform=node --format=esm \
//     --outfile=node_modules/.cache/streamSettle.check.mjs && node node_modules/.cache/streamSettle.check.mjs
import {readFileSync} from "node:fs";
import {createTurnSettler, detachable, isEventStream, NOT_AN_EVENT_STREAM, STREAM_CLOSED_EARLY} from "./streamSettle.ts";

let failures = 0;
const check = (label: string, actual: unknown, expected: unknown): void => {
    if (JSON.stringify(actual) === JSON.stringify(expected)) {
        console.log(`ok   ${label}`);
        return;
    }
    failures += 1;
    console.log(`FAIL ${label}: got ${JSON.stringify(actual)}, want ${JSON.stringify(expected)}`);
};

const run = (steps: (s: ReturnType<typeof createTurnSettler>) => void) => {
    const log: string[] = [];
    const s = createTurnSettler((m) => log.push(`done:${m.join(",")}`), (e) => log.push(`error:${e}`));
    steps(s);
    s.finish(); // always called after the stream ends
    return log;
};

check("normal turn: done once, finish adds nothing", run((s) => s.done(["invoices"])), ["done:invoices"]);
check("server error: error once", run((s) => s.error("boom")), ["error:boom"]);
check("silent close (no done/error) → one 'closed early' error", run(() => {}), [`error:${STREAM_CLOSED_EARLY}`]);
check("done then a late transport error → error dropped", run((s) => { s.done([]); s.error("reset"); }), ["done:"]);
check("error then done → done dropped", run((s) => { s.error("x"); s.done(["a"]); }), ["error:x"]);
check("two done events → reported once", run((s) => { s.done(["a"]); s.done(["b"]); }), ["done:a"]);
const s = createTurnSettler(() => {}, () => {});
check("settled flag", [s.settled, (s.done([]), s.settled)], [false, true]);
check("message is user-facing and says to retry", STREAM_CLOSED_EARLY.includes("try again"), true);

// ak-now: only a real SSE reply is read as a stream.
check("event-stream content types accepted", ["text/event-stream", "text/event-stream; charset=utf-8", "Text/Event-Stream", " text/event-stream"].map(isEventStream), [true, true, true, true]);
check("anything else rejected", ["text/html", "application/json", "text/plain; x=text/event-stream", "", null, undefined].map(isEventStream), [false, false, false, false, false, false]);
check("wrong-format message says to retry", NOT_AN_EVENT_STREAM.includes("try again"), true);
const svc = readFileSync("src/services/agentService.ts", "utf8");
check("onopen guards Content-Type after the ok check and ends the turn with an error",
    /throw new ServerResponseError\(`HTTP \$\{response\.status\}`\);\s*\}[\s\S]{0,400}if \(!isEventStream\(contentType\)\) \{[\s\S]{0,200}settle\.error\(NOT_AN_EVENT_STREAM\);\s*throw new ServerResponseError/.test(svc), true);
// ak-1fh (Overseer: keep running): unmount detaches the turn; it is never aborted.
{
    const log: string[] = [];
    let detached = false;
    const cb = detachable({onText: (t: string) => log.push(`text:${t}`), onDone: (m: string[]) => log.push(`done:${m.join(",")}`), label: "keep"}, () => detached);
    cb.onText("a");
    detached = true;
    cb.onText("b");
    cb.onDone(["invoices"]);
    check("detached turn: callbacks before run, after are no-ops", log, ["text:a"]);
    check("detachable passes non-functions through", cb.label, "keep");
}
const chat = readFileSync("src/components/AgentChat/AgentChat.tsx", "utf8");
check("AgentChat detaches on unmount and never aborts there", [
    chat.includes("turnAbort.signal,"),
    /return \(\) => \{\s*detachedRef\.current = true;\s*\};/.test(chat),
    /detachable(?:<Parameters<typeof streamAgentChat>\[2\]>)?\(\{\s*onConversationId[\s\S]*?\}, \(\) => detachedRef\.current\),\s*attachmentIds/.test(chat),
    (chat.match(/turnAbortRef\.current\?\.abort\(\)/g) ?? []).length,
    svc.includes("      signal,\n"),
], [true, true, true, 1, true]);
check("a detached turn still refreshes the shared conversation list, outside detachable, after the stream",
    /turnAbort\.signal,\s*\);[\s\S]*?\} finally \{[\s\S]{0,600}if \(detachedRef\.current\) void refreshConversations\(agentType\);/.test(chat), true);

if (failures > 0) {
    console.log(`\n${failures} streamSettle check(s) FAILED`);
    process.exit(1);
}
console.log("\nAll streamSettle checks passed");
