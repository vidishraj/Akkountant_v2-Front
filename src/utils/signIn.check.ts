// Checks for utils/signIn.ts (ak-5tbv). No test runner:
//   npx esbuild src/utils/signIn.check.ts --bundle --platform=node --format=esm \
//     --outfile=node_modules/.cache/signIn.check.mjs && node node_modules/.cache/signIn.check.mjs
import {safeReturnPath, signInErrorMessage} from "./signIn.ts";

let failures = 0;
const check = (label: string, actual: unknown, expected: unknown): void => {
    if (JSON.stringify(actual) === JSON.stringify(expected)) {
        console.log(`ok   ${label}`);
        return;
    }
    failures += 1;
    console.log(`FAIL ${label}: got ${JSON.stringify(actual)}, want ${JSON.stringify(expected)}`);
};

// PrivateRoute builds `/login?returnUrl=${encodeURIComponent(path)}`; the
// router decodes it once, so the page receives the plain path.
const roundTrip = (path: string) =>
    new URLSearchParams(`returnUrl=${encodeURIComponent(path)}`).get("returnUrl");
check("in-app path with query survives one decode", safeReturnPath(roundTrip("/transactions?view=calendar&q=a%20b")), "/transactions?view=calendar&q=a%20b");
check("encoded %2F in a query value is not decoded twice", safeReturnPath(roundTrip("/files?name=a%2Fb")), "/files?name=a%2Fb");
check("missing → /home", [safeReturnPath(null), safeReturnPath(""), safeReturnPath("   ")], ["/home", "/home", "/home"]);
check("absolute URL refused", safeReturnPath("https://evil.example/x"), "/home");
check("protocol-relative refused", [safeReturnPath("//evil.example"), safeReturnPath("/\\evil.example")], ["/home", "/home"]);
check("javascript: refused", safeReturnPath("javascript:alert(1)"), "/home");
check("relative path refused", safeReturnPath("home"), "/home");
check("control characters refused", safeReturnPath("/home\n//evil"), "/home");
check("the sign-in page itself → /home (no loop)", [safeReturnPath("/login"), safeReturnPath("/login?returnUrl=%2Fhome"), safeReturnPath("/LOGIN")], ["/home", "/home", "/home"]);
check("a path that merely starts with 'login' is kept", safeReturnPath("/loginhistory"), "/loginhistory");

check("wrong password → plain text", signInErrorMessage({code: "auth/invalid-credential"}), "That email and password don't match. Try again.");
check("network → plain text", signInErrorMessage({code: "auth/network-request-failed"}), "Couldn't reach the sign-in service. Check your connection and try again.");
check("unknown code never echoes the SDK message", signInErrorMessage(Object.assign(new Error("Firebase: Error (auth/internal-error)."), {code: "auth/internal-error"})), "Couldn't sign you in. Try again.");
check("non-error input", signInErrorMessage(undefined), "Couldn't sign you in. Try again.");

if (failures > 0) {
    console.log(`\n${failures} signIn check(s) FAILED`);
    process.exit(1);
}
console.log("\nAll signIn checks passed");
