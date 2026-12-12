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

const hidden = txnPromptParts({...base, amountsHidden: true});
check("amounts hidden → no figure in the prompt", /\d/.test(hidden.amount), false);
check("amounts hidden → direction kept", hidden.amount, "a debit (amount hidden; read it from the reference)");
check("amounts hidden, credit", txnPromptParts({...base, dir: txnDisplay("-50"), amountsHidden: true}).amount.startsWith("a credit"), true);
check("amounts hidden, own transfer",
    txnPromptParts({...base, dir: txnDisplay("25000", {ownTransfer: true}), amountsHidden: true}).amount,
    "an own-account transfer out (amount hidden; read it from the reference)");
check("own transfer shown", txnPromptParts({...base, dir: txnDisplay("-25000", {ownTransfer: true})}).amount, "₹25,000.00 own-account transfer in");
check("amounts hidden → figures inside the memo masked too (review m1)",
    txnPromptParts({...base, memo: "SALARY NOV Rs 85,000 CR", amountsHidden: true}).memo.includes("85,000"), false);
check("amounts shown → memo figures kept", txnPromptParts({...base, memo: "SALARY NOV Rs 85,000 CR", revealIds: true}).memo, "SALARY NOV Rs 85,000 CR");
check("unknown amount", txnPromptParts({...base, dir: null}).amount, "amount unknown");
check("empty memo", txnPromptParts({...base, memo: "   "}).memo, "no description");
check("both toggles: neither the number nor the figure leaks",
    (() => {
        const p = txnPromptParts({...base, amountsHidden: true});
        return `${p.memo} ${p.amount}`.includes("50100123456789") || `${p.memo} ${p.amount}`.includes("1,200");
    })(), false);

if (failures > 0) {
    console.log(`\n${failures} txnPrompt check(s) FAILED`);
    process.exit(1);
}
console.log("\nAll txnPrompt checks passed");
