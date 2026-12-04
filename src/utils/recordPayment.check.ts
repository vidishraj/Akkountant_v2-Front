// Checks for utils/recordPayment.ts (ak-0und F35 / BE ak-dxh0). Run:
//   npx esbuild src/utils/recordPayment.check.ts --bundle --platform=node --format=esm \
//     --outfile=node_modules/.cache/recordPayment.check.mjs && node node_modules/.cache/recordPayment.check.mjs
import {buildPaymentRequest, paymentOutcome, prefillAmount} from "./recordPayment.ts";

let failures = 0;
const check = (label: string, actual: unknown, expected: unknown): void => {
    if (JSON.stringify(actual) === JSON.stringify(expected)) {
        console.log(`ok   ${label}`);
        return;
    }
    failures += 1;
    console.log(`FAIL ${label}: got ${JSON.stringify(actual)}, want ${JSON.stringify(expected)}`);
};
const N = "nonce-1234-abcd";
const T = "2026-11-24";
const d = {amount: "757.50", currency: "usd", receivedDate: "2026-11-20", inrAmount: "", method: "bank_transfer", note: ""};

check("valid USD body (currency upper-cased, amount numeric, no inr)", buildPaymentRequest(d, N, T),
    {ok: true, body: {nonce: N, amount: 757.5, currency: "USD", receivedDate: "2026-11-20", method: "bank_transfer"}});
check("INR credited sent for non-INR", buildPaymentRequest({...d, inrAmount: "63054.11"}, N, T),
    {ok: true, body: {nonce: N, amount: 757.5, currency: "USD", receivedDate: "2026-11-20", inrAmount: 63054.11, method: "bank_transfer"}});
check("INR credited ignored for an INR payment (identity)", "inrAmount" in ((buildPaymentRequest({...d, currency: "INR", inrAmount: "5"}, N, T) as {body: object}).body), false);
check("zero amount rejected", buildPaymentRequest({...d, amount: "0"}, N, T), {ok: false, error: "Enter the amount received"});
check("blank amount rejected", buildPaymentRequest({...d, amount: " "}, N, T).ok, false);
check("future date rejected", buildPaymentRequest({...d, receivedDate: "2026-11-25"}, N, T), {ok: false, error: "The received date can't be in the future"});
check("today allowed", buildPaymentRequest({...d, receivedDate: T}, N, T).ok, true);
check("bad currency rejected", buildPaymentRequest({...d, currency: "US"}, N, T).ok, false);
check("negative INR rejected", buildPaymentRequest({...d, inrAmount: "-1"}, N, T).ok, false);
check("short nonce rejected", buildPaymentRequest(d, "abc", T).ok, false);
check("note trimmed + capped at 2000", ((buildPaymentRequest({...d, note: " x".repeat(3000)}, N, T) as {body: {note: string}}).body.note.length), 2000);

const ok = paymentOutcome(201, {duplicate: false, payment: {fxApproximate: false}, invoice: {status: "partially_paid"}}, "RAHEE-2026-09");
check("201 → success, status from the response", [ok.tone, ok.message, ok.done], ["success", "Payment recorded for RAHEE-2026-09 · now partially paid.", true]);
check("200 duplicate → success, not double-counted wording", paymentOutcome(200, {duplicate: true, invoice: {status: "paid"}}, "X").message, "Already recorded for X · now paid.");
check("200 duplicate with payment:null (removed later) is still success", [paymentOutcome(200, {duplicate: true, payment: null, invoice: {status: "sent"}}, "X").tone, paymentOutcome(200, {duplicate: true, payment: null, invoice: {status: "sent"}}, "X").done], ["success", true]);
check("fxApproximate → hint to enter INR", paymentOutcome(201, {payment: {fxApproximate: true}, invoice: {}}, "X").message.includes("enter the INR received"), true);
check("409 NONCE_REUSED → already recorded: close + refresh, NEVER a new nonce (no double-record)",
    [paymentOutcome(409, {error_code: "NONCE_REUSED"}, "X").newNonce, paymentOutcome(409, {error_code: "NONCE_REUSED"}, "X").done], [false, true]);
check("503 FX_UNAVAILABLE → ask for INR, stay open", paymentOutcome(503, {error_code: "FX_UNAVAILABLE"}, "X").done, false);
check("400 VALIDATION → server message", paymentOutcome(400, {error_code: "VALIDATION", error: "amount must be > 0"}, "X").message, "amount must be > 0");
check("404 NOT_FOUND → close", paymentOutcome(404, {error_code: "NOT_FOUND"}, "X").done, true);
check("404 without code (endpoint not deployed) → stay open, explain", paymentOutcome(404, "<html>", "X"), {tone: "error", message: "Recording payments isn't available on the server yet.", done: false, newNonce: false});
check("500 → generic error", paymentOutcome(500, null, "X").tone, "error");

// ── pre-fill outstanding, never the full total on a partly paid invoice ──
check("unpaid USD invoice → full total", prefillAmount({currency: "USD", total: 757.5, totalPaidINR: 0}), 757.5);
check("partly paid USD invoice → empty (native remainder unknown)", prefillAmount({currency: "USD", total: 757.5, totalPaidINR: 30000}), undefined);
check("legacy payment recorded → empty", prefillAmount({currency: "USD", total: 100, legacyAmountReceived: 40}), undefined);
check("INR invoice uses BE balance due", prefillAmount({currency: "INR", total: 100000, totalPaidINR: 40000, balanceDueINR: 60000}), 60000);
check("INR fully paid → empty", prefillAmount({currency: "INR", total: 100, balanceDueINR: 0}), undefined);
check("INR without BE balance, nothing paid → total", prefillAmount({currency: "INR", total: 5000}), 5000);
check("no total → empty", prefillAmount({currency: "USD"}), undefined);

if (failures > 0) {
    console.log(`\n${failures} recordPayment check(s) FAILED`);
    process.exit(1);
}
console.log("\nAll recordPayment checks passed");
