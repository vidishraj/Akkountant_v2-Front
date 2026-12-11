// Checks for utils/transferPairs.ts (ak-bgbh). No test runner:
//   npx esbuild src/utils/transferPairs.check.ts --bundle --platform=node --format=esm \
//     --outfile=/tmp/transferPairs.check.mjs && node /tmp/transferPairs.check.mjs
// Synthetic account numbers and amounts only.
import {
    dayGapText,
    evidenceLines,
    legAmountText,
    legSignMismatch,
    tierLabel,
    confirmErrorText,
    confirmShouldReload,
    transferErrorText,
    TRANSFER_RELOAD_CODES,
} from "./transferPairs.ts";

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
const axiosErr = (status: number, data?: unknown) => ({response: {status, data}});

// ── error codes → text ──
check("409 NOT_PENDING → already done", transferErrorText(axiosErr(409, {error: "x", error_code: "NOT_PENDING"})),
    "Already reviewed. Refreshed.");
check("409 LEG_PENDING_REVIEW (manual) → its text", transferErrorText(axiosErr(409, {error_code: "LEG_PENDING_REVIEW"})),
    "One of these transactions is waiting in the transfer review list. Review it there instead.");
check("409 NOT_LINKED (unlink) → already done", transferErrorText(axiosErr(409, {error_code: "NOT_LINKED"})),
    "Already unlinked. Refreshed.");
check("409 LEG_ALREADY_PAIRED → already done", transferErrorText(axiosErr(409, {error_code: "LEG_ALREADY_PAIRED"})),
    "One of these transactions is already paired as a transfer. Refreshed.");
check("400 INVALID_REF → its text", transferErrorText(axiosErr(400, {error_code: "INVALID_REF"})),
    "That transaction can't be used for a transfer link.");
check("400 INVALID_DAYS → its text", transferErrorText(axiosErr(400, {error_code: "INVALID_DAYS"})),
    "The search window must be between 0 and 31 days.");
check("401 UNAUTHENTICATED → sign in again", transferErrorText(axiosErr(401, {error_code: "UNAUTHENTICATED"})),
    "Your session has expired. Sign in again to review transfers.");
check("400 INVALID_PAIR → its text", transferErrorText(axiosErr(400, {error_code: "INVALID_PAIR"})),
    "These two transactions can't be one transfer (they need to be money out and money in between your own accounts).");
check("404 NOT_FOUND ≠ 'not available'", transferErrorText(axiosErr(404, {error_code: "NOT_FOUND"})),
    "That pair or transaction no longer exists. Refreshed.");
check("404 with no code = route missing", transferErrorText(axiosErr(404, {})), "Transfer review isn't available yet.");
check("unknown code → caller fallback", transferErrorText(axiosErr(400, {error_code: "INVALID_PAGE"}), "fb"), "fb");
check("network error → fallback", transferErrorText(new Error("net")), "Couldn't save. Try again.");
check("stale codes reload the view",
    ["NOT_PENDING", "LEG_CHANGED", "NOT_FOUND", "NOT_LINKED", "LEG_ALREADY_PAIRED", "INVALID_PAIR", "UNAUTHENTICATED"]
        .map((c) => TRANSFER_RELOAD_CODES.has(c)),
    [true, true, true, true, true, false, false]);

// ── confirm path: 409 INVALID_PAIR = card-debit leg ──
check("confirm 409 INVALID_PAIR → card-purchase text", confirmErrorText(axiosErr(409, {error_code: "INVALID_PAIR"})),
    "This pair can't be a transfer (one side is a card purchase). The list has been refreshed.");
check("confirm INVALID_PAIR reloads", confirmShouldReload(axiosErr(409, {error_code: "INVALID_PAIR"})), true);
check("confirm NOT_PENDING reloads (already done)", confirmShouldReload(axiosErr(409, {error_code: "NOT_PENDING"})), true);
check("confirm unknown code doesn't reload", confirmShouldReload(axiosErr(500, {})), false);
check("confirm other codes keep their text", confirmErrorText(axiosErr(409, {error_code: "LEG_CHANGED"})),
    "One of these transactions changed since the pair was suggested. Nothing was saved. Refresh and review it again.");
check("manual INVALID_PAIR keeps the generic text", transferErrorText(axiosErr(400, {error_code: "INVALID_PAIR"})),
    "These two transactions can't be one transfer (they need to be money out and money in between your own accounts).");

// ── sign-mismatch rule (gou2: out/debit leg > 0, in/credit leg < 0) ──
check("debit leg positive → ok", legSignMismatch("25000", "out"), false);
check("credit leg negative → ok", legSignMismatch(-25000, "in"), false);
check("debit leg negative → mismatch", legSignMismatch(-25000, "out"), true);
check("credit leg positive → mismatch", legSignMismatch("25000.00", "in"), true);
check("unknown amount → not flagged", legSignMismatch("abc", "out"), false);

// ── amounts + hide toggle ──
check("money out shown signed", legAmountText("25000", false, fmt), "−₹25,000.00");
check("money in shown signed", legAmountText("-25000", false, fmt), "+₹25,000.00");
check("hidden → ₹•••• (no digits)", legAmountText("25000", true, fmt), "₹••••");

// ── evidence masking ──
const ACCT = "840258110011746";
const masked = evidenceLines(`Sweep Trf From: ${ACCT}`, false);
check("evidence string: full account number never shown", masked.some((l) => l.includes(ACCT)), false);
check("evidence string: revealed when asked", evidenceLines(`Sweep Trf From: ${ACCT}`, true), [`Sweep Trf From: ${ACCT}`]);
const obj = evidenceLines({memo_match: `BOI ${ACCT}`, same_amount: true, day_gap: 1}, false);
check("evidence object → 3 labelled lines", obj.length, 3);
check("evidence object keys de-snaked", obj[1], "same amount: true");
check("evidence object values masked", obj.some((l) => l.includes(ACCT)), false);
check("evidence empty → no lines", [evidenceLines(null, false), evidenceLines("", false)], [[], []]);

// ── labels ──
check("tier number → 'Tier 2'", tierLabel(2), "Tier 2");
check("tier numeric string → 'Tier 1'", tierLabel("1"), "Tier 1");
check("tier missing → null", [tierLabel(null), tierLabel("x")], [null, null]);
check("dayGap", [dayGapText(0), dayGapText(1), dayGapText(3), dayGapText(null), dayGapText(-1)],
    ["Same day", "1 day apart", "3 days apart", null, null]);

if (failures > 0) {
    console.log(`\n${failures} transferPairs check(s) FAILED`);
    process.exit(1);
}
console.log("\nAll transferPairs checks passed");
