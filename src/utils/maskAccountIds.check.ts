// Checks for utils/maskAccountIds.ts (ak-fexn). No test runner in the repo;
// run with:
//   npx esbuild src/utils/maskAccountIds.check.ts --bundle --platform=node \
//     --format=esm --outfile=node_modules/.cache/maskAccountIds.check.mjs \
//     && node node_modules/.cache/maskAccountIds.check.mjs
// All identifiers below are synthetic.
import {containsAccountId, MASK_INPUT_MAX, maskAccountIds} from "./maskAccountIds.ts";
import {EMAIL_BODY_CSP, EMAIL_IFRAME_SANDBOX, EMAIL_LINK_HEAD, withEmailBodyCsp} from "./emailSandbox.ts";

let failures = 0;
const check = (label: string, actual: unknown, expected: unknown): void => {
    if (JSON.stringify(actual) === JSON.stringify(expected)) {
        console.log(`ok   ${label}`);
        return;
    }
    failures += 1;
    console.log(`FAIL ${label}: got ${JSON.stringify(actual)}, want ${JSON.stringify(expected)}`);
};

// Design case: broker client code.
check("broker client code (design HA1234)", maskAccountIds("Contract note for HA1234 - 31 Oct"), "Contract note for HA•••• - 31 Oct");
check("3-letter client code", maskAccountIds("Client ABC123456 holdings"), "Client ABC•••• holdings");
// Long account / folio / PRAN / UAN numbers keep the last 4.
check("bank account number", maskAccountIds("Statement for A/c 50100123456789"), "Statement for A/c ••••6789");
check("12-digit PRAN", maskAccountIds("NPS statement PRAN 110012345678"), "NPS statement PRAN ••••5678");
check("folio with slash", maskAccountIds("Folio 12345678/90 allotment"), "Folio ••••5678/90 allotment");
check("already partly masked XXXX", maskAccountIds("A/c XXXXXXXX1234 debited"), "A/c ••••1234 debited");
check("PAN", maskAccountIds("Form 16 for ABCDE1234F"), "Form 16 for AB••••");
// Things that must NOT change.
check("year untouched", maskAccountIds("Annual statement 2026"), "Annual statement 2026");
check("date untouched", maskAccountIds("Passbook as of 31-10-2026"), "Passbook as of 31-10-2026");
check("invoice-style number untouched", maskAccountIds("RDE-2026-10 paid"), "RDE-2026-10 paid");
check("en-IN amount untouched", maskAccountIds("₹1,23,456 credited"), "₹1,23,456 credited");
check("5-digit number untouched", maskAccountIds("Order 12345 placed"), "Order 12345 placed");
check("ISIN untouched (12 chars, not a client code)", maskAccountIds("INF179K01XX0 units"), "INF179K01XX0 units");
check("ticker untouched", maskAccountIds("INOXINDIA bought"), "INOXINDIA bought");
check("empty", maskAccountIds(""), "");
check("null", maskAccountIds(null), "");
check("contains: yes", containsAccountId("A/c 50100123456789"), true);
check("contains: no", containsAccountId("Monthly NAV update"), false);

// ── ak-36mz: masker gaps ──────────────────────────────────────────────────
check("NSDL demat IN+14", maskAccountIds("DP ID IN30012345678901 credited"), "DP ID IN••••8901 credited");
check("NSDL demat lowercase", maskAccountIds("dp in30012345678901"), "dp in••••8901");
check("lowercase PAN", maskAccountIds("pan abcde1234f on file"), "pan ab•••• on file");
check("lowercase client code", maskAccountIds("client ha1234 note"), "client ha•••• note");
check("dashed account", maskAccountIds("A/c 5010-0123-4567-89 debited"), "A/c ••••6789 debited");
check("spaced account", maskAccountIds("A/c 5010 0123 4567 89"), "A/c ••••6789");
check("spaced phone", maskAccountIds("Call 99999 00001 now"), "Call ••••0001 now");
check("+91 spaced phone", maskAccountIds("Mobile +91 99999 00001"), "Mobile +••••0001");
check("unspaced phone", maskAccountIds("Mobile 9999900001"), "Mobile ••••0001");
check("UPI id", maskAccountIds("Paid to test.payee@okicici via UPI"), "Paid to te••••@okicici via UPI");
check("UPI id with digits", maskAccountIds("from 9999900001@ybl"), "from 99••••@ybl");
check("email address NOT treated as UPI", maskAccountIds("from alerts@bank.example.com"), "from alerts@bank.example.com");
// Money is never masked (review MAJOR: '12345678.50' → '••••5678.50').
check("decimal amount untouched", maskAccountIds("Credited 12345678.50 today"), "Credited 12345678.50 today");
check("comma-decimal amount untouched", maskAccountIds("Total 1234567,00"), "Total 1234567,00");
check("₹-prefixed long amount untouched", maskAccountIds("₹1234567 credited"), "₹1234567 credited");
check("Rs.-prefixed amount untouched", maskAccountIds("Rs. 1234567 credited"), "Rs. 1234567 credited");
check("INR-prefixed amount untouched", maskAccountIds("INR 1234567 credited"), "INR 1234567 credited");
check("₹ spaced grouped amount untouched", maskAccountIds("₹ 12 34 567 89"), "₹ 12 34 567 89");
check("account next to an amount: only the account masks",
    maskAccountIds("A/c 50100123456789 credited ₹1,23,456.00"), "A/c ••••6789 credited ₹1,23,456.00");
// Years stay readable.
check("FY year untouched", maskAccountIds("Capital gains FY2026 report"), "Capital gains FY2026 report");
check("AY year lowercase untouched", maskAccountIds("ay2025 ITR"), "ay2025 ITR");
check("dashed date untouched (8 digits)", maskAccountIds("Statement 2026-10-31"), "Statement 2026-10-31");

// ── ak-36mz review: quantities, scrip codes, bounds ──────────────────────
check("units quantity untouched", maskAccountIds("Allotted 1234567 units"), "Allotted 1234567 units");
check("qty untouched", maskAccountIds("Sold 250000 qty"), "Sold 250000 qty");
check("shares untouched", maskAccountIds("Bought 100000 shares"), "Bought 100000 shares");
// ak-1n0u: the unit word alone no longer exempts a run; only a plausible
// quantity (≤ 9 digits, not after an id label) stays readable. Synthetic ids.
check("qty: 16-digit order id before 'qty' masked", maskAccountIds("Order 1300000012345678 qty"), "Order ••••5678 qty");
check("qty: folio before 'units' masked", maskAccountIds("Folio 12345678 units"), "Folio ••••5678 units");
check("qty: label match is case-insensitive", [maskAccountIds("FOLIO 12345678 Units"), maskAccountIds("folio no. 12345678 UNITS")], ["FOLIO ••••5678 Units", "folio no. ••••5678 UNITS"]);
check("qty: a/c, account, demat, DP id, client id labels",
    [maskAccountIds("A/c 50100123456789 units"), maskAccountIds("Account no: 123456789 shares"), maskAccountIds("Demat 12345678 shares"), maskAccountIds("DP ID 12345678 qty"), maskAccountIds("Client ID 123456 nos")],
    ["A/c ••••6789 units", "Account no: ••••6789 shares", "Demat ••••5678 shares", "DP ID ••••5678 qty", "Client ID ••••3456 nos"]);
// ak-1n0u review MINOR: more id labels before a unit word (synthetic digits).
check("qty: client code label", maskAccountIds("Client code 123456 qty"), "Client code ••••3456 qty");
check("qty: BO ID label", maskAccountIds("BO ID 123456789 qty"), "BO ID ••••6789 qty");
check("qty: ':-' separator", [maskAccountIds("Folio No :- 12345678 units"), maskAccountIds("Folio:- 12345678 units")], ["Folio No :- ••••5678 units", "Folio:- ••••5678 units"]);
check("qty: 'number is' phrasing", maskAccountIds("Folio number is 12345678 units"), "Folio number is ••••5678 units");
check("qty: PRAN and UAN labels", [maskAccountIds("PRAN 123456789 units"), maskAccountIds("UAN 123456789 units")], ["PRAN ••••6789 units", "UAN ••••6789 units"]);
check("qty: unlabelled 'is' is still a quantity", maskAccountIds("Balance is 123456 units"), "Balance is 123456 units");
check("qty: 10+ digits before a unit word masked even unlabelled", [maskAccountIds("Allotted 1234567890 units"), maskAccountIds("Ref 999990000112345 qty")], ["Allotted ••••7890 units", "Ref ••••2345 qty"]);
check("qty: plausible quantities stay, any case", [maskAccountIds("Allotted 123456789 units"), maskAccountIds("Allotted 1234567 Units"), maskAccountIds("Sold 250000 QTY"), maskAccountIds("Bought 100000 Shares")],
    ["Allotted 123456789 units", "Allotted 1234567 Units", "Sold 250000 QTY", "Bought 100000 Shares"]);
check("qty: decimal quantity untouched", maskAccountIds("Allotted 1234567.123 units"), "Allotted 1234567.123 units");
check("qty: label word inside another word is not a label", maskAccountIds("Portfolio 1234567 units"), "Portfolio 1234567 units");
check("qty: grouped 9+ digit id before a unit word masked", maskAccountIds("Order 1300-0000-1234 qty"), "Order ••••1234 qty");
check("qty: memo mode follows the same rule", [maskAccountIds("Folio 123456789 units", {memo: true}), maskAccountIds("Allotted 123456789 units", {memo: true})], ["Folio ••••6789 units", "Allotted 123456789 units"]);
check("BSE scrip code untouched", maskAccountIds("BSE 500325 RELIANCE"), "BSE 500325 RELIANCE");
check("scrip code: untouched", maskAccountIds("Scrip code: 500325"), "Scrip code: 500325");
check("client code IS still masked (bare 'code' is not a scrip guard)", maskAccountIds("client code 123456"), "client code ••••3456");
check("folio still masked", maskAccountIds("Folio 12345678 SIP"), "Folio ••••5678 SIP");
const longInput = "x".repeat(20000);
const t0 = Date.now();
const longOut = maskAccountIds(longInput);
check("long input truncated to MASK_INPUT_MAX + ellipsis", longOut.length, MASK_INPUT_MAX + 1);
check("long input is fast (< 50 ms)", Date.now() - t0 < 50, true);
const upiBomb = "a.".repeat(8000) + "@x";
const t1 = Date.now();
maskAccountIds(upiBomb);
check("UPI rule stays fast on a pathological 16k string (< 50 ms)", Date.now() - t1 < 50, true);

// ── ak-36mz: email body CSP ───────────────────────────────────────────────
const META = `<meta http-equiv="Content-Security-Policy" content="${EMAIL_BODY_CSP}">`;
check("CSP value", EMAIL_BODY_CSP, "default-src 'none'; img-src data: cid:; style-src 'unsafe-inline'; form-action 'none'");
const PREFIX = `<!doctype html>${META}${EMAIL_LINK_HEAD}`;
// ak-9i7a: links leave in a new tab, never navigating the iframe.
check("link head: base target _blank + no-referrer", EMAIL_LINK_HEAD, `<meta name="referrer" content="no-referrer"><base target="_blank">`);
check("sandbox: no scripts", /allow-scripts/.test(EMAIL_IFRAME_SANDBOX), false);
check("sandbox: no top navigation", /allow-top-navigation/.test(EMAIL_IFRAME_SANDBOX), false);
check("sandbox: popups allowed for new-tab links", /allow-popups\b/.test(EMAIL_IFRAME_SANDBOX), true);
check("CSP first, before a normal document", withEmailBodyCsp("<html><head><title>t</title></head><body>x</body></html>"),
    `${PREFIX}<html><head><title>t</title></head><body>x</body></html>`);
check("CSP first, sender doctype dropped", withEmailBodyCsp("<!DOCTYPE html PUBLIC \"-//W3C//DTD XHTML 1.0\"><p>x</p>"), `${PREFIX}<p>x</p>`);
check("CSP first, bare fragment", withEmailBodyCsp("<p>hi</p>"), `${PREFIX}<p>hi</p>`);
check("CSP first, leading BOM/whitespace doctype dropped", withEmailBodyCsp("\uFEFF  <!doctype html><p>x</p>"), `${PREFIX}<p>x</p>`);
// Review MAJOR decoys: sender HTML that fooled the old <head> regex. With the
// meta as the first bytes, none of them can move it out of the implied head.
const decoys = [
    "<!-- <head> --><html><body><img src=\"https://t.example/p.gif\"></body></html>",
    "<p title=\"<head>\">x</p><img src=\"https://t.example/p.gif\">",
    "<img src=\"https://t.example/p.gif\"><head></head>",
];
decoys.forEach((d, i) => {
    const out = withEmailBodyCsp(d);
    check(`decoy #${i}: output starts with doctype + CSP meta`, out.startsWith(PREFIX), true);
    check(`decoy #${i}: nothing from the sender precedes the meta`, out.indexOf(META), "<!doctype html>".length);
    check(`decoy #${i}: sender HTML preserved after the meta`, out.slice(PREFIX.length), d);
});
check("CSP blocks remote images (img-src has no http/https)", /img-src[^;]*https?:/.test(EMAIL_BODY_CSP), false);

// ak-9z54 / ak-ojuw#2: bank-memo mode never masks amounts (synthetic data).
const M = {memo: true};
check("memo: amount after a year stays", maskAccountIds("Salary NOV 2026 250000", M), "Salary NOV 2026 250000");
check("memo: 7-digit amount stays", maskAccountIds("NEFT CR SAMPLE CO 1250000", M), "NEFT CR SAMPLE CO 1250000");
check("memo: 8-digit date stays", maskAccountIds("Interest till 20261001", M), "Interest till 20261001");
check("memo: 14-digit account masked", maskAccountIds("Sweep Trf From: 90001234561111", M), "Sweep Trf From: ••••1111");
check("memo: 12-digit UPI ref masked", maskAccountIds("UPI/123456789012/SAMPLE", M), "UPI/••••9012/SAMPLE");
check("memo: dashed account masked", maskAccountIds("To 5010-0123-4567 ok", M), "To ••••4567 ok");
check("memo: dashed date stays", maskAccountIds("Interest paid till 30-09-2026", M), "Interest paid till 30-09-2026");
check("memo: spaced groups stay (year + amount)", maskAccountIds("Bill 2026 99999 paid", M), "Bill 2026 99999 paid");
check("memo: decimal amount stays", maskAccountIds("Charge 123456789.50 applied", M), "Charge 123456789.50 applied");
check("memo keepFirst4: 14 digits → first4+last4",
    maskAccountIds("Sweep Trf From: 90001234561111", {memo: true, keepFirst4: true}), "Sweep Trf From: 9000••••1111");
check("memo keepFirst4: 10 digits → last4 only",
    maskAccountIds("A/c 9999000001", {memo: true, keepFirst4: true}), "A/c ••••0001");
check("memo keepFirst4: 12 digits → last4 only (8 of 12 would leak)",
    maskAccountIds("Ref 501001234567", {memo: true, keepFirst4: true}), "Ref ••••4567");
check("memo keepFirst4: 13 digits → last4 only",
    maskAccountIds("Ref 5010012345678", {memo: true, keepFirst4: true}), "Ref ••••5678");
check("default mode unchanged: spaced phone masked", maskAccountIds("Call 99999 00001"), "Call ••••0001");
check("containsAccountId memo: amount-only memo", containsAccountId("Salary NOV 2026 250000", M), false);

if (failures > 0) {
    console.log(`\n${failures} mask check(s) FAILED`);
    process.exit(1);
}
console.log("\nAll mask checks passed");
