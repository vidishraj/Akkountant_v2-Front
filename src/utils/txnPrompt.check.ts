// Checks for utils/txnPrompt.ts (ak-3qom). No test runner:
//   npx esbuild src/utils/txnPrompt.check.ts --bundle --platform=node --format=esm \
//     --outfile=node_modules/.cache/txnPrompt.check.mjs && node node_modules/.cache/txnPrompt.check.mjs
import {txnPromptParts} from "./txnPrompt.ts";
import {txnDisplay} from "./txnDirection.ts";

let failures = 0;
const check = (label: string, actual: unknown, expected: unknown): void => {
    if (JSON.stringify(actual) === JSON.stringify(expected)) {
        console.log(`ok   ${label}`);
        return;
    }
    failures += 1;
    console.log(`FAIL ${label}: got ${JSON.stringify(actual)}, want ${JSON.stringify(expected)}`);
};
const fmt = (n: number) => n.toLocaleString("en-IN", {minimumFractionDigits: 2, maximumFractionDigits: 2});
const memo = "NEFT TO A/C 50100123456789 RENT";
const debit = txnDisplay("1200");
const base = {memo, dir: debit, revealIds: false, amountsHidden: false, format: fmt};

const masked = txnPromptParts(base);
check("IDs hidden → account number masked in the prompt memo", masked.memo.includes("50100123456789"), false);
check("…and keeps its last 4 like the drawer", masked.memo.includes("6789"), true);
check("IDs revealed → memo verbatim", txnPromptParts({...base, revealIds: true}).memo, memo);
check("amount shown with direction", masked.amount, "₹1,200.00 debit");

// ak-glom review m4: the payload carries the REAL figure even while amounts are
// hidden (the chat DISPLAY masks it); account numbers still follow revealIds.
const hidden = txnPromptParts({...base, amountsHidden: true});
check("amounts hidden → payload still has the real figure", hidden.amount, "₹1,200.00 debit");
check("amounts hidden → account number still masked (IDs toggle)", hidden.memo.includes("50100123456789"), false);
check("credit direction named", txnPromptParts({...base, dir: txnDisplay("-50")}).amount, "₹50.00 credit");
check("own transfer out", txnPromptParts({...base, dir: txnDisplay("25000", {ownTransfer: true})}).amount, "₹25,000.00 own-account transfer out");
check("own transfer in", txnPromptParts({...base, dir: txnDisplay("-25000", {ownTransfer: true})}).amount, "₹25,000.00 own-account transfer in");
check("memo figures kept in the payload", txnPromptParts({...base, memo: "SALARY NOV Rs 85,000 CR", revealIds: true, amountsHidden: true}).memo, "SALARY NOV Rs 85,000 CR");
check("unknown amount", txnPromptParts({...base, dir: null}).amount, "amount unknown");
check("empty memo", txnPromptParts({...base, memo: "   "}).memo, "no description");

if (failures > 0) {
    console.log(`\n${failures} txnPrompt check(s) FAILED`);
    process.exit(1);
}
console.log("\nAll txnPrompt checks passed");
