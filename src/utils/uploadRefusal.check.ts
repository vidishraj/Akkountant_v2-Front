// Checks for utils/uploadRefusal.ts (ak-eymx). No test runner:
//   npx esbuild src/utils/uploadRefusal.check.ts --bundle --platform=node --format=esm \
//     --outfile=node_modules/.cache/uploadRefusal.check.mjs && node node_modules/.cache/uploadRefusal.check.mjs
import {NPS_UPLOAD_DISABLED_CODE, uploadRefusalMessage} from "./uploadRefusal.ts";

let failures = 0;
const check = (label: string, actual: unknown, expected: unknown): void => {
    if (JSON.stringify(actual) === JSON.stringify(expected)) {
        console.log(`ok   ${label}`);
        return;
    }
    failures += 1;
    console.log(`FAIL ${label}: got ${JSON.stringify(actual)}, want ${JSON.stringify(expected)}`);
};

const MSG = "NPS statement upload is turned off. Nothing was changed.";
const err = (status: unknown, data: unknown) => ({response: {status, data}});

check("409 + NPS code → server message", uploadRefusalMessage(err(409, {error: MSG, code: NPS_UPLOAD_DISABLED_CODE})), MSG);
check("message is trimmed", uploadRefusalMessage(err(409, {error: `  ${MSG}\n`, code: NPS_UPLOAD_DISABLED_CODE})), MSG);
check("other 409 code → null (generic text)", uploadRefusalMessage(err(409, {error: MSG, code: "SOMETHING_ELSE"})), null);
check("NPS code on a non-409 → null", uploadRefusalMessage(err(400, {error: MSG, code: NPS_UPLOAD_DISABLED_CODE})), null);
check("missing / empty / non-string error → null",
    [undefined, "", "   ", 42].map((e) => uploadRefusalMessage(err(409, {error: e, code: NPS_UPLOAD_DISABLED_CODE}))), [null, null, null, null]);
check("no response (network error) → null", [uploadRefusalMessage(new Error("Network Error")), uploadRefusalMessage(null), uploadRefusalMessage(undefined)], [null, null, null]);
check("non-object body → null", uploadRefusalMessage(err(409, "<html>Conflict</html>")), null);
const long = uploadRefusalMessage(err(409, {error: "x".repeat(1000), code: NPS_UPLOAD_DISABLED_CODE}));
check("very long message is capped at 400 chars", long?.length, 400);

if (failures > 0) {
    console.log(`\n${failures} uploadRefusal check(s) FAILED`);
    process.exit(1);
}
console.log("\nAll uploadRefusal checks passed");
