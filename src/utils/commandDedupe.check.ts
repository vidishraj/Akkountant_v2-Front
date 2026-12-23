// Checks for utils/commandDedupe.ts (ak-y35w). Run:
//   npx esbuild src/utils/commandDedupe.check.ts --bundle --platform=node --format=esm \
//     --outfile=node_modules/.cache/commandDedupe.check.mjs && node node_modules/.cache/commandDedupe.check.mjs
import {DUPLICATE_WINDOW_MS, isDuplicateSend} from "./commandDedupe.ts";

let failures = 0;
const check = (label: string, actual: unknown, expected: unknown): void => {
    if (JSON.stringify(actual) === JSON.stringify(expected)) {
        console.log(`ok   ${label}`);
        return;
    }
    failures += 1;
    console.log(`FAIL ${label}: got ${JSON.stringify(actual)}, want ${JSON.stringify(expected)}`);
};
const send = (payload: string, timestamp: number) => ({type: "send_message", payload, timestamp});

check("window is 1.5 s", DUPLICATE_WINDOW_MS, 1500);
check("first send passes", isDuplicateSend(null, send("Add a PPF deposit", 0)), false);
check("double-tap (same payload, 120 ms) is dropped", isDuplicateSend(send("Add a PPF deposit", 0), send("Add a PPF deposit", 120)), true);
check("same tick (0 ms) is dropped", isDuplicateSend(send("x", 5), send("x", 5)), true);
check("whitespace-only difference is still a duplicate", isDuplicateSend(send("x ", 0), send(" x", 10)), true);
check("different payload passes", isDuplicateSend(send("a", 0), send("b", 10)), false);
check("repeat after the window passes (deliberate re-ask)", isDuplicateSend(send("x", 0), send("x", 1500)), false);
check("open_drawer never deduped", isDuplicateSend({type: "open_drawer", payload: "", timestamp: 0}, {type: "open_drawer", payload: "", timestamp: 10}), false);
check("load_conversation never deduped", isDuplicateSend({type: "load_conversation", payload: "7", timestamp: 0}, {type: "load_conversation", payload: "7", timestamp: 10}), false);
check("send after a different command type passes", isDuplicateSend({type: "open_drawer", payload: "x", timestamp: 0}, send("x", 10)), false);
check("clock going backwards passes", isDuplicateSend(send("x", 100), send("x", 50)), false);
// ak-8yzz: the same text to two different assistants is not a double-tap.
check("same payload, different target passes", isDuplicateSend({...send("x", 0), target: "main"}, {...send("x", 10), target: "investment"}), false);
check("same payload, target vs none passes", isDuplicateSend({...send("x", 0), target: "main"}, send("x", 10)), false);
check("same payload, same target is dropped", isDuplicateSend({...send("x", 0), target: "main"}, {...send("x", 10), target: "main"}), true);

if (failures > 0) {
    console.log(`\n${failures} commandDedupe check(s) FAILED`);
    process.exit(1);
}
console.log("\nAll commandDedupe checks passed");
