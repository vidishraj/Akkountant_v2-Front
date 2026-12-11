// Checks for utils/txnDirection.ts (ak-gou2). No test runner:
//   npx esbuild src/utils/txnDirection.check.ts --bundle --platform=node --format=esm \
//     --outfile=node_modules/.cache/txnDirection.check.mjs && node node_modules/.cache/txnDirection.check.mjs
import {isCreditAmount, isOwnTransfer, ledgerAmount, txnAmountText, txnDisplay, txnTone} from "./txnDirection.ts";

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

// Convention: amount > 0 = DEBIT (money out), amount < 0 = CREDIT (money in).
check("negative is credit (money in)", isCreditAmount(-500), true);
check("positive is debit (money out)", isCreditAmount(500), false);

check("salary credit (wire string '-85000.00') → + green Credit ↙",
    txnDisplay("-85000.00"),
    {direction: "credit", label: "Credit", sign: "+", magnitude: 85000, icon: "ph-arrow-down-left"});
check("card spend debit ('450.5') → − red Debit ↗",
    txnDisplay("450.5"),
    {direction: "debit", label: "Debit", sign: "−", magnitude: 450.5, icon: "ph-arrow-up-right"});
check("number input works too", txnDisplay(-1)?.direction, "credit");

check("text: credit", txnAmountText("-85000", fmt), "+₹85,000.00");
check("text: debit", txnAmountText(1234.5, fmt), "−₹1,234.50");
check("text: uses U+2212 minus, not hyphen", txnAmountText(10, fmt).charCodeAt(0), 0x2212);
check("text: exact zero has no sign", txnAmountText("0.00", fmt), "₹0.00");
check("text: missing / garbage → dash, never ₹0", [txnAmountText(null, fmt), txnAmountText("", fmt), txnAmountText("abc", fmt), txnAmountText(undefined, fmt)], ["—", "—", "—", "—"]);

check("ledgerAmount parses wire strings", [ledgerAmount("-12.34"), ledgerAmount("7"), ledgerAmount(3)], [-12.34, 7, 3]);
check("ledgerAmount rejects non-numbers", [ledgerAmount(null), ledgerAmount(""), ledgerAmount("1,200"), ledgerAmount(NaN), ledgerAmount(Infinity)], [null, null, null, null, null]);

// Regression for the inversion: the old rules (>= 0 / > 0 as credit) must disagree.
check("regression: a positive amount is NOT shown as credit", txnDisplay(100)?.label, "Debit");
check("regression: a negative amount is NOT shown as debit", txnDisplay(-100)?.label, "Credit");
check("sign and colour direction agree", [-5, 5].map((a) => {
    const d = txnDisplay(a)!;
    return (d.sign === "+") === (d.direction === "credit");
}), [true, true]);

// ak-ops3: own-account transfers are neutral (no sign, label Transfer).
check("sweep out (positive) as own transfer → neutral Transfer, side out",
    txnDisplay("25000.00", {ownTransfer: true}),
    {direction: "transfer", label: "Transfer", sign: "", magnitude: 25000, icon: "ph-arrows-left-right", transferSide: "out"});
check("sweep back in (negative) as own transfer → side in",
    txnDisplay("-25000.00", {ownTransfer: true})?.transferSide, "in");
check("transfer text has no sign", txnAmountText("-25000", fmt, {ownTransfer: true}), "₹25,000.00");
check("ownTransfer false keeps credit/debit", txnDisplay(10, {ownTransfer: false})?.label, "Debit");
check("transfer with garbage amount → dash", txnAmountText("abc", fmt, {ownTransfer: true}), "—");
check("tone: credit gain, debit loss, transfer neutral, unknown null",
    [txnTone(txnDisplay(-1)), txnTone(txnDisplay(1)), txnTone(txnDisplay(1, {ownTransfer: true})), txnTone(txnDisplay("x"))],
    ["gain", "loss", "neutral", null]);
check("isOwnTransfer: only explicit true",
    [isOwnTransfer({is_own_transfer: true}), isOwnTransfer({is_own_transfer: "true"}), isOwnTransfer({is_own_transfer: 1}),
        isOwnTransfer({}), isOwnTransfer(null), isOwnTransfer(undefined)],
    [true, false, false, false, false, false]);

if (failures > 0) {
    console.log(`\n${failures} txnDirection check(s) FAILED`);
    process.exit(1);
}
console.log("\nAll txnDirection checks passed");
