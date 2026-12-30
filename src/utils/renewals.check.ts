// Checks for utils/renewals.ts + the Files Renewals wiring (ak-3s07).
// Synthetic files and dates only. No test runner:
//   npx esbuild src/utils/renewals.check.ts --bundle --platform=node --format=esm \
//     --outfile=node_modules/.cache/renewals.check.mjs && node node_modules/.cache/renewals.check.mjs
import {readFileSync} from "node:fs";
import {
    daysUntil,
    expiryDateText,
    localIsoDate,
    NOT_RECORDED,
    parseExpiryDate,
    parseRenewals,
    RENEWAL_KINDS,
    renewalCards,
    renewalInputError,
    renewalStatus,
} from "./renewals.ts";

let failures = 0;
const check = (label: string, actual: unknown, expected: unknown): void => {
    if (JSON.stringify(actual) === JSON.stringify(expected)) {
        console.log(`ok   ${label}`);
        return;
    }
    failures += 1;
    console.log(`FAIL ${label}: got ${JSON.stringify(actual)}, want ${JSON.stringify(expected)}`);
};

// A fixed local "today": 30 Dec 2026, mid-morning and just before midnight.
const TODAY = new Date(2026, 11, 30, 9, 0, 0);
const LATE = new Date(2026, 11, 30, 23, 59, 0);
const ZONE = Intl.DateTimeFormat().resolvedOptions().timeZone;

// 1. Dates.
check("parse: valid ISO date", parseExpiryDate("2027-03-12"), [2027, 3, 12]);
check("parse: rejects bad shapes / days / range",
    ["2027-3-12", "2027-02-30", "1999-12-31", "2101-01-01", "12/03/2027", "", null, 20270312].map(parseExpiryDate),
    [null, null, null, null, null, null, null, null]);
check("parse: leap day only in a leap year", [parseExpiryDate("2028-02-29"), parseExpiryDate("2027-02-29")], [[2028, 2, 29], null]);
check(`[${ZONE}] days: local calendar days, time of day ignored`,
    [daysUntil("2026-12-30", TODAY), daysUntil("2026-12-31", TODAY), daysUntil("2026-12-31", LATE), daysUntil("2026-12-25", TODAY), daysUntil("2027-12-30", TODAY)],
    [0, 1, 1, -5, 365]);
check("days: unparseable → null", [daysUntil(null, TODAY), daysUntil("soon", TODAY)], [null, null]);
check("date text", [expiryDateText("2027-03-12"), expiryDateText("2026-01-01"), expiryDateText("x")], ["12 Mar 2027", "1 Jan 2026", null]);
check("local ISO date", localIsoDate(new Date(2027, 0, 5)), "2027-01-05");

// 2. Status line + tone.
check("status: not recorded", renewalStatus(null, TODAY), {text: NOT_RECORDED, tone: "none"});
check("status: far away → ok", renewalStatus("2028-06-01", TODAY), {text: "Expires 1 Jun 2028 · in 519 days", tone: "ok"});
check("status: within 90 days → soon", renewalStatus("2027-03-12", TODAY), {text: "Expires 12 Mar 2027 · in 72 days", tone: "soon"});
check("status: 90 days exactly is soon, 91 is ok", [renewalStatus("2027-03-30", TODAY).tone, renewalStatus("2027-03-31", TODAY).tone], ["soon", "ok"]);
check("status: tomorrow (singular)", renewalStatus("2026-12-31", TODAY).text, "Expires 31 Dec 2026 · in 1 day");
check("status: today", renewalStatus("2026-12-30", TODAY), {text: "Expires today · 30 Dec 2026", tone: "soon"});
check("status: expired", renewalStatus("2026-12-25", TODAY), {text: "Expired 25 Dec 2026 · 5 days ago", tone: "expired"});
check("status: expired yesterday (singular)", renewalStatus("2026-12-29", TODAY).text, "Expired 29 Dec 2026 · 1 day ago");

// 3. Parsing GET /files/renewals.
const row = (file_id: string, renewal_kind: string, expiry_date: string | null, extra: Record<string, unknown> = {}) =>
    ({file_id, renewal_kind, expiry_date, label: null, original_filename: `${file_id}.pdf`, file_extension: "pdf", folder_id: null, ...extra});
const BODY = {
    renewals: [
        row("f-pass", "passport", "2027-03-12"),
        row("f-ins-a", "insurance", "2028-06-01", {label: "Sample policy A"}),
        row("f-ins-b", "insurance", "2026-12-25", {folder_id: "fold-1"}),
        row("f-dl", "driving_licence", null),
    ],
    count: 4,
};
const items = parseRenewals(BODY)!;
check("parse body: 4 rows, fields kept", [items.length, items[1].label, items[2].folder_id, items[3].expiry_date], [4, "Sample policy A", "fold-1", null]);
check("parse body: not that shape → null", [parseRenewals(null), parseRenewals({}), parseRenewals("<html>"), parseRenewals({renewals: 3})], [null, null, null, null]);
check("parse body: unknown kind / no id skipped, bad date → not recorded",
    parseRenewals({renewals: [row("a", "visa", "2027-01-01"), {renewal_kind: "passport"}, null, row("b", "passport", "31-12-2027")]}),
    [{file_id: "b", renewal_kind: "passport", expiry_date: null, label: null, original_filename: "b.pdf", file_extension: "pdf", folder_id: null}]);

// 4. Cards.
const cards = renewalCards(items, TODAY);
check("cards: one per kind in design order", cards.map((c) => c.kind), RENEWAL_KINDS.map((k) => k.kind));
check("cards: design names and icons", cards.map((c) => [c.name, c.icon]), [["Passport", "ph-airplane-tilt"], ["Driving licence", "ph-car-profile"], ["Insurance policy", "ph-shield-check"]]);
check("cards: passport shows its date", [cards[0].item?.file_id, cards[0].status.tone, cards[0].more], ["f-pass", "soon", 0]);
check("cards: kind without a date reads not recorded but keeps its file", [cards[1].item?.file_id, cards[1].status.text], ["f-dl", NOT_RECORDED]);
check("cards: several of a kind → soonest (expired first) + more", [cards[2].item?.file_id, cards[2].status.tone, cards[2].more], ["f-ins-b", "expired", 1]);
check("cards: dated beats undated of the same kind",
    renewalCards([row("u", "passport", null), row("d", "passport", "2030-01-01")].map((r) => parseRenewals({renewals: [r]})![0]), TODAY)[0].item?.file_id, "d");
check("cards: nothing marked → three empty cards", renewalCards([], TODAY).map((c) => [c.item, c.more, c.status.tone]), [[null, 0, "none"], [null, 0, "none"], [null, 0, "none"]]);
check("cards: never carry a filename in the status line", cards.every((c) => !/\.pdf|Sample policy/.test(c.status.text)), true);

// 5. Dialog validation.
check("input: kind + date ok, kind alone ok", [renewalInputError("passport", "2027-03-12"), renewalInputError("insurance", "")], [null, null]);
check("input: date without kind", renewalInputError(null, "2027-03-12"), "Pick the document type for this date.");
check("input: unknown kind", renewalInputError("visa", "2027-03-12"), "Pick the document type.");
check("input: bad date", [renewalInputError("passport", "2027-02-30"), renewalInputError("passport", "1990-01-01")],
    ["Enter a valid date between 2000 and 2100.", "Enter a valid date between 2000 and 2100."]);

// 6. Wiring (source pins).
const svc = readFileSync("src/services/fileStorageService.ts", "utf8");
const listBody = svc.slice(svc.indexOf("export async function listRenewals"), svc.indexOf("export async function setFileRenewal"));
check("service: GET files/renewals uncached; 404/405 → null, others rethrow",
    /axios\.get\('files\/renewals', \{cache: false\}/.test(listBody) && /if \(status === 404 \|\| status === 405\) return null;\s*throw e;/.test(listBody), true);
check("service: PUT files/<id>/renewal with both fields, evicting vault lists",
    /mutateVault\(\(\) => queueRequest\(\(\) =>\s*axios\.put\(`files\/\$\{fileId\}\/renewal`, \{renewal_kind: renewalKind, expiry_date: expiryDate\}/.test(svc), true);
const files = readFileSync("src/pages/Files/Files.tsx", "utf8");
check("Files: renewals refresh after every vault list load", /setLoadError\(false\);\s*void refreshRenewals\(\);/.test(files), true);
check("Files: cards built from renewalCards; old BE keeps a disabled stub",
    files.includes("renewalCards(renewals ?? [], new Date())") && /Array\.isArray\(renewals\) \? \(/.test(files) && files.includes("Expiry dates need a server update that isn't live yet"), true);
check("Files: card CTA reads Add date / Edit", files.includes("{c.item?.expiry_date ? 'Edit' : 'Add date'}"), true);
check("Files: file menu has Set expiry date… only when supported",
    /\{Array\.isArray\(renewals\) && \(\s*<button type="button" role="menuitem" onClick=\{\(\) => \{ openRenewalForFile\(contextMenu\.file!\); closeContextMenu\(\); \}\}>/.test(files), true);
check("Files: dialog names the file through nameOf (Names hidden respected)",
    files.includes("const docName = editFile ? nameOf(editFile) : editItem ? nameOf(editItem) : null;") && files.includes("<option key={f.id} value={f.id}>{nameOf(f)}</option>"), true);
check("Files: save validates first, Remove clears both fields",
    files.includes("const err = clear ? null : renewalInputError(kind, date);") && files.includes("await setFileRenewal(fileId, clear ? null : kind, clear ? null : (date.trim() || null));"), true);
check("Files: no hard-coded disabled 'Read from document' left", files.includes("Read from document"), false);

if (failures > 0) {
    console.log(`\n${failures} renewals check(s) FAILED`);
    process.exit(1);
}
console.log("\nAll renewals checks passed");
