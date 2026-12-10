// Checks for utils/holdingDelete.ts (ak-b9xp). No test runner:
//   npx esbuild src/utils/holdingDelete.check.ts --bundle --platform=node --format=esm \
//     --outfile=node_modules/.cache/holdingDelete.check.mjs && node node_modules/.cache/holdingDelete.check.mjs
import {
    costLabel,
    deleteRowBody,
    deleteRowTitle,
    errorCodeOf,
    holdingDeleteBody,
    holdingDeleteErrorMessage,
    isAlreadyDeleted,
    isKiteUnverifiable,
    KITE_UNVERIFIABLE_NOTE,
    KITE_UNCHECKED_NOTE,
    kiteUnchecked,
    txnCountLabel,
} from "./holdingDelete.ts";

let failures = 0;
const check = (label: string, actual: unknown, expected: unknown): void => {
    if (JSON.stringify(actual) === JSON.stringify(expected)) {
        console.log(`ok   ${label}`);
        return;
    }
    failures += 1;
    console.log(`FAIL ${label}: got ${JSON.stringify(actual)}, want ${JSON.stringify(expected)}`);
};

check("txn count: plural", txnCountLabel(3), "3 transactions");
check("txn count: singular", txnCountLabel(1), "1 transaction");
check("txn count: zero", txnCountLabel(0), "0 transactions");
check("txn count: unknown → null (never a guessed 0)", [txnCountLabel(null), txnCountLabel(undefined), txnCountLabel(-1), txnCountLabel(1.5), txnCountLabel("3")], [null, null, null, null, null]);

check("cost: BE 2dp string verbatim", costLabel("1015.00"), "₹1,015.00");
check("cost: Indian grouping", costLabel("1234567.89"), "₹12,34,567.89");
check("cost: small", costLabel("0.50"), "₹0.50");
check("cost: no fraction", costLabel("100"), "₹100");
check("cost: negative", costLabel("-2500.10"), "−₹2,500.10");
check("cost: digits not re-rounded", costLabel("99999999.99"), "₹9,99,99,999.99");
check("cost: invalid → null", [costLabel(null), costLabel(""), costLabel("abc"), costLabel(1015), costLabel("1e5")], [null, null, null, null, null]);

check("title uses server name", deleteRowTitle({name: "RELIANCE"}, "row"), "Delete RELIANCE?");
check("title falls back to row name", deleteRowTitle({name: "  "}, "HDFC Flexi Cap"), "Delete HDFC Flexi Cap?");

check("body names count + cost",
    deleteRowBody({txn_count: 7, value_at_cost: "1015.00"}),
    "This removes the holding and its 7 transactions (₹1,015.00 at cost) from Akkountant. Your broker account is not touched. It can't be undone.");
check("body: one transaction",
    deleteRowBody({txn_count: 1, value_at_cost: "50.00"}).includes("its 1 transaction (₹50.00"), true);
check("body: unknown count/cost stays honest",
    deleteRowBody({txn_count: undefined as unknown as number, value_at_cost: undefined as unknown as string}),
    "This removes the holding and its transactions from Akkountant. Your broker account is not touched. It can't be undone.");

check("kite_checked:false on Stocks → warning in body", deleteRowBody({txn_count: 2, value_at_cost: "10.00", kite_checked: false}, "Stocks").endsWith(KITE_UNCHECKED_NOTE), true);
check("kite_checked:true on Stocks → no warning", deleteRowBody({txn_count: 2, value_at_cost: "10.00", kite_checked: true}, "Stocks").includes(KITE_UNCHECKED_NOTE), false);
check("kite_checked absent (MF/NPS) → no warning", [kiteUnchecked({}, "Mutual_Funds"), kiteUnchecked({kite_checked: false}, "NPS"), kiteUnchecked({}, "Stocks")], [false, false, false]);
check("token_invalid: broadened copy", holdingDeleteErrorMessage("token_invalid", "confirm"), "This confirmation is no longer valid (expired or already used). Please try again.");
check("errorCodeOf reads response.data.error_code", errorCodeOf({response: {data: {error: "x", error_code: "token_invalid"}}}), "token_invalid");
check("errorCodeOf: none → null", [errorCodeOf(new Error("net")), errorCodeOf(undefined), errorCodeOf({response: {data: {error_code: 5}}})], [null, null, null]);

// ── ak-fodt ──
check("preview body: no flag by default", holdingDeleteBody("Stocks", 42, false), {serviceType: "Stocks", buyId: "42"});
check("preview body: allow_unchecked literal true", holdingDeleteBody("Stocks", 42, true), {serviceType: "Stocks", buyId: "42", allow_unchecked: true});
check("confirm body: token, no flag", holdingDeleteBody("NPS", "7", false, "tok"), {serviceType: "NPS", buyId: "7", confirm_token: "tok"});
check("confirm body: token + flag (both calls carry it)", holdingDeleteBody("Stocks", 42, true, "tok"), {serviceType: "Stocks", buyId: "42", confirm_token: "tok", allow_unchecked: true});
check("kite_unverifiable detected", [isKiteUnverifiable("kite_unverifiable"), isKiteUnverifiable("kite_managed"), isKiteUnverifiable(null)], [true, false, false]);
check("already_deleted detected", [isAlreadyDeleted("already_deleted"), isAlreadyDeleted("not_found"), isAlreadyDeleted(null)], [true, false, false]);
check("kite_unverifiable message warns about the next sync", holdingDeleteErrorMessage("kite_unverifiable", "preview") === KITE_UNVERIFIABLE_NOTE && KITE_UNVERIFIABLE_NOTE.includes("next sync"), true);

for (const code of ["kite_managed", "kite_unverifiable", "already_deleted", "type_not_supported", "not_found", "token_invalid", "confirm_unavailable", "delete_failed", "bad_request"]) {
    const m = holdingDeleteErrorMessage(code, "confirm");
    check(`error ${code}: specific message`, m !== holdingDeleteErrorMessage(null, "confirm") && m.length > 0, true);
}
check("kite_managed explains the re-sync", holdingDeleteErrorMessage("kite_managed", "preview").includes("next sync"), true);
check("unknown confirm failure does NOT claim nothing was deleted", holdingDeleteErrorMessage(null, "confirm").includes("Nothing was deleted"), false);
check("unknown preview failure: nothing was deleted", holdingDeleteErrorMessage(null, "preview").includes("Nothing was deleted"), true);

if (failures > 0) {
    console.log(`\n${failures} holdingDelete check(s) FAILED`);
    process.exit(1);
}
console.log("\nAll holdingDelete checks passed");
