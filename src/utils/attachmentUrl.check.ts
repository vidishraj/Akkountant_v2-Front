// Checks for utils/attachmentUrl.ts (ak-umgl, security). No test runner:
//   npx esbuild src/utils/attachmentUrl.check.ts --bundle --platform=node --format=esm \
//     --outfile=/tmp/attachmentUrl.check.mjs && node /tmp/attachmentUrl.check.mjs
import {attachmentRequestUrl} from "./attachmentUrl.ts";

let failures = 0;
const check = (label: string, actual: unknown, expected: unknown): void => {
    if (JSON.stringify(actual) === JSON.stringify(expected)) {
        console.log(`ok   ${label}`);
        return;
    }
    failures += 1;
    console.log(`FAIL ${label}: got ${JSON.stringify(actual)}, want ${JSON.stringify(expected)}`);
};
const APP = "https://akkountant.example";
const rel = (u: unknown) => attachmentRequestUrl(u, "/api/", APP);
const abs = (u: unknown) => attachmentRequestUrl(u, "https://api.akkountant.example/api/", APP);
const ID = "3f1c2b9e-0000-4000-8000-000000000001";

// ── allowed: the server-built path ──
check("BE path /api/user-files/<uuid>", rel(`/api/user-files/${ID}`), `${APP}/api/user-files/${ID}`);
check("path without /api prefix", rel(`user-files/${ID}`), `${APP}/api/user-files/${ID}`);
check("absolute URL on the API's own origin + prefix", rel(`${APP}/api/user-files/${ID}`), `${APP}/api/user-files/${ID}`);
check("absolute API base (separate host)", abs(`/api/user-files/${ID}`), `https://api.akkountant.example/api/user-files/${ID}`);
check("query kept", rel(`/api/user-files/${ID}?download=1`), `${APP}/api/user-files/${ID}?download=1`);

// ── refused: the token must never leave the app ──
check("other host (the exfil case)", rel("https://attacker.example/api/user-files/x"), null);
check("other host, http", rel("http://attacker.example/steal"), null);
check("protocol-relative //host", rel("//attacker.example/api/user-files/x"), null);
check("look-alike host", rel("https://akkountant.example.attacker.example/api/user-files/x"), null);
check("userinfo trick", rel("https://akkountant.example@attacker.example/api/user-files/x"), null);
check("credentials in URL on our host", rel(`https://u:p@akkountant.example/api/user-files/${ID}`), null);
check("same origin but outside user-files", rel("/api/transactions/export"), null);
check("dot-dot escape out of user-files", rel("/api/user-files/../transactions"), null);
check("encoded dot-dot", rel("/api/user-files/%2e%2e/transactions"), null);
check("prefix alone (no file)", rel("/api/user-files/"), null);
check("javascript:", rel("javascript:alert(1)"), null);
check("data:", rel("data:text/plain,hi"), null);
check("absolute API base: app origin refused", abs(`${APP}/api/user-files/${ID}`), null);
check("garbage", [rel(""), rel(null), rel(42), rel("   ")], [null, null, null, null]);

if (failures > 0) {
    console.log(`\n${failures} attachmentUrl check(s) FAILED`);
    process.exit(1);
}
console.log("\nAll attachmentUrl checks passed");
