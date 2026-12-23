// Checks for ak-nzm7 P2-3 (utils/freelanceUrl.ts + Freelance's in-place navigation; ak-n18d: via the router URL). No test runner:
//   npx esbuild src/utils/freelanceUrl.check.ts --bundle --platform=node --format=esm \
//     --outfile=/tmp/freelanceUrl.check.mjs && node /tmp/freelanceUrl.check.mjs
// Run from the repo root.
import {readFileSync} from "node:fs";
import {freelanceStateFromSearch} from "./freelanceUrl.ts";

let failures = 0;
const check = (label: string, got: unknown, want: unknown): void => {
    const ok = JSON.stringify(got) === JSON.stringify(want);
    if (ok) { console.log(`ok   ${label}`); return; }
    failures += 1;
    console.log(`FAIL ${label}: got ${JSON.stringify(got)} want ${JSON.stringify(want)}`);
};

check("no params → dashboard", freelanceStateFromSearch(""), {top: "dashboard", sub: "create"});
check("?tab=customers", freelanceStateFromSearch("?tab=customers"), {top: "customers", sub: "create"});
check("?tab=invoices&sub=manage", freelanceStateFromSearch("?tab=invoices&sub=manage"), {top: "invoices", sub: "manage"});
check("?sub alone implies invoices", freelanceStateFromSearch("?sub=signer"), {top: "invoices", sub: "signer"});
check("explicit tab wins over sub", freelanceStateFromSearch("?tab=export&sub=manage"), {top: "export", sub: "manage"});
check("unknown tab → dashboard", freelanceStateFromSearch("?tab=nope"), {top: "dashboard", sub: "create"});
check("unknown sub → create", freelanceStateFromSearch("?tab=invoices&sub=nope"), {top: "invoices", sub: "create"});
check("other params ignored", freelanceStateFromSearch("?x=1&tab=settings"), {top: "settings", sub: "create"});

const src = readFileSync("src/pages/Freelance/Freelance.tsx", "utf8");
// ak-n18d: tabs live in the router's URL. The page derives tab + sub from
// useSearchParams on EVERY render, so an in-place navigation to
// /freelance?tab=… (PushBridge, a link) is followed with no remount.
check("tabs read from the router's search params each render",
    /const \[searchParams, setSearchParams\] = useSearchParams\(\);\s*const \{top: activeTopTab, sub: invoiceSub\} = readFreelanceTabs\(searchParams\);/.test(src), true);
check("tab state is not copied into local state (it would go stale on in-place navigation)",
    !/useState<TopTabType>|useState<InvoiceSubType>/.test(src), true);
check("no replaceState behind the router's back (made location.search stale)",
    !src.includes("window.history.replaceState"), true);
check("tab clicks navigate through the router", /setSearchParams\(next\)/.test(src), true);
const tp = readFileSync("src/utils/freelanceUrl.ts", "utf8");
check("one parser: freelanceStateFromSearch delegates to readFreelanceTabs",
    /return readFreelanceTabs\(new URLSearchParams\(search\)\);/.test(tp), true);
if (failures > 0) {
    console.log(`\n${failures} freelanceUrl check(s) FAILED`);
    process.exit(1);
}
console.log("\nAll freelanceUrl checks passed");
