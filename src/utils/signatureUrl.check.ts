// Checks for utils/signatureUrl.ts (ak-ds0q). No test runner:
//   npx esbuild src/utils/signatureUrl.check.ts --bundle --platform=node --format=esm \
//     --outfile=node_modules/.cache/signatureUrl.check.mjs && node node_modules/.cache/signatureUrl.check.mjs
import {signatureDataUrl, uploadedSignatureUrl} from "./signatureUrl.ts";
import type {Signature} from "./interfaces.ts";

let failures = 0;
const check = (label: string, actual: unknown, expected: unknown): void => {
    if (JSON.stringify(actual) === JSON.stringify(expected)) {
        console.log(`ok   ${label}`);
        return;
    }
    failures += 1;
    console.log(`FAIL ${label}: got ${JSON.stringify(actual)}, want ${JSON.stringify(expected)}`);
};

const sig = (id: string, data: string) => ({id, name: "s", signature_data: data, signature_type: "image", is_default: false, user_id: "u", created_at: "", updated_at: ""}) as Signature;

// The bug: the upload response is metadata only; signatureDataUrl used to throw on it.
check("metadata-only record → '' (no throw)", signatureDataUrl({} as Signature), "");
check("null / undefined → ''", [signatureDataUrl(null), signatureDataUrl(undefined)], ["", ""]);
check("data URL passes through", signatureDataUrl(sig("1", "data:image/png;base64,AAA")), "data:image/png;base64,AAA");
check("raw JPEG base64 → jpeg data URL", signatureDataUrl(sig("1", "/9j/AAA")), "data:image/jpeg;base64,/9j/AAA");
check("raw PNG base64 → png data URL", signatureDataUrl(sig("1", "iVBOR")), "data:image/png;base64,iVBOR");

const list = [sig("7", "iVBORseven"), sig("9", "/9j/nine")];
check("uploaded picked from refreshed list by id", uploadedSignatureUrl(list, {id: "9"}), "data:image/jpeg;base64,/9j/nine");
check("numeric id matches string id", uploadedSignatureUrl(list, {id: 7}), "data:image/png;base64,iVBORseven");
check("not in list → '' (keep current selection)", uploadedSignatureUrl(list, {id: "404"}), "");
check("no id → ''", [uploadedSignatureUrl(list, {}), uploadedSignatureUrl(list, null)], ["", ""]);

if (failures > 0) {
    console.log(`\n${failures} signatureUrl check(s) FAILED`);
    process.exit(1);
}
console.log("\nAll signatureUrl checks passed");
