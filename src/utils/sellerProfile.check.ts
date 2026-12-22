// Checks for utils/sellerProfile.ts (ak-mv9b, BE contract ak-oeb5). No test runner:
//   npx esbuild src/utils/sellerProfile.check.ts --bundle --platform=node --format=esm \
//     --outfile=/tmp/sellerProfile.check.mjs && node /tmp/sellerProfile.check.mjs
// SYNTHETIC values only: the GSTIN/PAN/IFSC below are the format examples
// from the BE error messages, never anyone's real details.
import {
    applySellerProfile,
    customerDefaultsPayload,
    draftFromProfile,
    emptyDraft,
    isReservedKey,
    profilePatch,
    rateText,
    readProfile,
    stampedFields,
    userCustomFieldCount,
    validateDraft,
    validateReservedCustomFields,
    wireCustomFields,
    type SellerProfile,
} from "./sellerProfile.ts";
import {invoiceWirePayload} from "./invoicePayload.ts";
import type {InvoiceData} from "./interfaces.ts";

let failures = 0;
const check = (label: string, actual: unknown, expected: unknown): void => {
    if (JSON.stringify(actual) === JSON.stringify(expected)) {
        console.log(`ok   ${label}`);
        return;
    }
    failures += 1;
    console.log(`FAIL ${label}: got ${JSON.stringify(actual)}, want ${JSON.stringify(expected)}`);
};

const PROFILE: SellerProfile = {
    name: "Test Seller", email: "seller@example.com", phone: "+00 0000 000000", address: "1 Example Street",
    gstin: "22AAAAA0000A1Z5", pan: "AAAAA0000A", bankName: "Example Bank", accountName: "Test Seller",
    accountNumber: "000011112222", ifsc: "AAAA0000000", swift: null, updatedAt: "2026-12-22T10:00:00.000000Z",
};

// ── GET body ──
check("no profile yet → null", [readProfile({profile: null}), readProfile({}), readProfile(null)], [null, null, null]);
check("profile read; empty strings → null", readProfile({profile: {...PROFILE, swift: ""}})?.swift, null);
check("profile keeps values", readProfile({profile: PROFILE})?.gstin, "22AAAAA0000A1Z5");

// ── draft validation mirrors the BE ──
const d = draftFromProfile(PROFILE);
check("valid profile → no errors", validateDraft(d), {});
check("name required", validateDraft({...d, name: "  "}).name, "Name is required");
check("GSTIN format", validateDraft({...d, gstin: "22AAAAA0000"}).gstin, "GSTIN must be 15 characters like 22AAAAA0000A1Z5");
check("GSTIN typed lowercase with spaces is normalised (valid)", validateDraft({...d, gstin: "22aaaaa 0000a1z5"}).gstin, undefined);
check("GSTIN must contain PAN", validateDraft({...d, pan: "BBBBB1111B"}).gstin, "The GSTIN does not contain the PAN; check both");
check("PAN format", validateDraft({...d, pan: "AAAA0000A"}).pan, "PAN must be 10 characters like AAAAA0000A");
check("IFSC format", validateDraft({...d, ifsc: "AAAA1000000"}).ifsc, "IFSC must be 11 characters: 4 letters, a zero, then 6 letters or digits");
check("SWIFT 8 or 11", [validateDraft({...d, swift: "AAAAINBB"}).swift, validateDraft({...d, swift: "AAAAINBBXXX"}).swift, validateDraft({...d, swift: "AAAAIN"}).swift],
    [undefined, undefined, "SWIFT/BIC must be 8 or 11 characters"]);
check("account number format", validateDraft({...d, accountNumber: "12-34"}).accountNumber, "Account number must be 6 to 34 letters or digits");
check("email format", validateDraft({...d, email: "nope"}).email, "Email is not a valid address");
check("blank optional fields are fine", validateDraft({...emptyDraft(), name: "Only A Name"}), {});

// ── PUT patch: only changed keys; cleared → null; ids normalised ──
check("no change → empty patch", profilePatch(PROFILE, d), {});
check("first save sends every filled field", Object.keys(profilePatch(null, {...emptyDraft(), name: "N", pan: "aaaaa0000a"})), ["name", "pan"]);
check("first save normalises ids", profilePatch(null, {...emptyDraft(), name: "N", pan: "aaaaa 0000a"}).pan, "AAAAA0000A");
check("clearing a field sends null", profilePatch(PROFILE, {...d, phone: ""}), {phone: null});
check("edit sends just that key", profilePatch(PROFILE, {...d, bankName: "Other Bank"}), {bankName: "Other Bank"});

// ── reserved keys (BE is_reserved_key) ──
check("reserved keys: case, spaces, leading *", ["GSTIN", " gstin ", "*PAN", "account no", "Account No", "IFSC", "swift", "Bank"].map(isReservedKey), Array(8).fill(true));
check("not reserved", ["Account number", "PO", "Project", "", "*"].map(isReservedKey), [false, false, false, false, false]);

// ── invoice normalisation ──
const base = (customFields: InvoiceData["customFields"]): InvoiceData => ({
    invoiceNumber: "INV-1", issueDate: "2026-12-01", dueDate: "2026-12-15", status: "draft", currency: "USD",
    from: {name: "typed", email: "typed@example.com", address: "typed", phone: "1"},
    to: {name: "Client", email: "c@example.com", address: "x"},
    items: [], customFields, hiddenCoreFields: {},
} as unknown as InvoiceData);

check("no profile → invoice unchanged", applySellerProfile(base([{key: "GSTIN", value: "x"}]), null).customFields, [{key: "GSTIN", value: "x"}]);
check("profile not loaded → unchanged", applySellerProfile(base([]), undefined).from.name, "typed");
const withP = applySellerProfile(base([{key: "PO", value: "77"}]), PROFILE);
check("profile → sender block from the profile", withP.from, {name: "Test Seller", email: "seller@example.com", address: "1 Example Street", phone: "+00 0000 000000"});
check("profile → stamped rows first (only filled values), then the user's rows",
    withP.customFields?.map((f) => [f.key, !!f.reserved]),
    [["GSTIN", true], ["PAN", true], ["Bank", true], ["Account name", true], ["Account no", true], ["IFSC", true], ["PO", false]]);
check("cap counts only the user's rows", userCustomFieldCount(withP.customFields), 1);
const fromServer = base([{key: "GSTIN", value: "stale", hidden: true, reserved: true}, {key: "PAN", value: "stale", reserved: true}, {key: "PO", value: "1"}]);
const re = applySellerProfile(fromServer, PROFILE);
check("server reserved rows replaced by current profile values", re.customFields?.find((f) => f.key === "GSTIN")?.value, "22AAAAA0000A1Z5");
check("hidden flag on a reserved row survives", [re.customFields?.find((f) => f.key === "GSTIN")?.hidden, re.customFields?.find((f) => f.key === "PAN")?.hidden], [true, false]);
check("idempotent", JSON.stringify(applySellerProfile(re, PROFILE)) === JSON.stringify(re), true);
check("8 user rows + 6 stamped → cap still 8/8", userCustomFieldCount(applySellerProfile(base(Array.from({length: 8}, (_, i) => ({key: `F${i}`, value: "v"}))), PROFILE).customFields), 8);
const typed = applySellerProfile(base([{key: "gstin", value: "typed-by-user"}]), PROFILE);
check("user row named like a reserved key is KEPT (no vanishing while typing)", typed.customFields?.filter((f) => !f.reserved).map((f) => f.key), ["gstin"]);
check("…and flagged by validation", validateReservedCustomFields(typed.customFields, PROFILE),
    ['Custom field 7: "gstin" comes from your seller profile, so remove this field']);
check("no profile → typing GSTIN is allowed", validateReservedCustomFields([{key: "GSTIN", value: "x"}], null), []);
check("stampedFields skips blanks", stampedFields({...PROFILE, pan: null, swift: null}).map((f) => f.key), ["GSTIN", "Bank", "Account name", "Account no", "IFSC"]);

// ── wire: reserved flag never sent ──
check("wireCustomFields strips reserved", wireCustomFields([{key: "GSTIN", value: "v", hidden: true, reserved: true}]), [{key: "GSTIN", value: "v", hidden: true}]);
check("invoiceWirePayload strips reserved too",
    (invoiceWirePayload(base([{key: "PAN", value: "v", reserved: true}])).customFields || []).some((f) => "reserved" in f), false);

// ── customer defaults ──
const C = ["USD", "INR", "GBP", "EUR", "AUD", "CAD", "JPY"] as const;
check("blank → clears both", customerDefaultsPayload("", "", C), {ok: true, value: {defaultRate: null, defaultCurrency: null}});
check("rate + currency", customerDefaultsPayload(" 1,500.555 ", "inr", C), {ok: true, value: {defaultRate: 1500.56, defaultCurrency: "INR"}});
check("negative / text rate refused", [customerDefaultsPayload("-5", "", C).ok, customerDefaultsPayload("abc", "", C).ok, customerDefaultsPayload("1e5", "", C).ok], [false, false, false]);
check("too large", customerDefaultsPayload("100000000", "", C), {ok: false, error: "Default rate is too large"});
check("unknown currency", customerDefaultsPayload("", "XYZ", C).ok, false);
check("rateText", [rateText(1500), rateText(null), rateText(undefined)], ["1500", "", ""]);

if (failures > 0) {
    console.log(`\n${failures} sellerProfile check(s) FAILED`);
    process.exit(1);
}
console.log("\nAll sellerProfile checks passed");
