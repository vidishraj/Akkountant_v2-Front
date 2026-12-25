// ak-alg5 I9-I11: Investments landing / MF tabs show server figures and "—",
// never placeholder zeros. Source checks (the helpers are page-local).
import {readFileSync} from "node:fs";

let failures = 0;
const check = (label: string, ok: boolean): void => {
    console.log(`${ok ? "ok  " : "FAIL"} ${label}`);
    if (!ok) failures += 1;
};

const land = readFileSync("src/pages/Investments/InvestmentsLanding.tsx", "utf8");
check("I9: card Change % prefers the server changePct", /const changePct = v\.change === null \? null : v\.changePct \?\? \(/.test(land));
check("I10: Gold 'Earned' is signed (no '₹-1.2K')", /Earned \{signedMoneyOrDash\(c\.change, \{compact: true\}\)\}/.test(land) && !/Earned \{c\.change === null \? "—" : `₹\$\{formatCompact\(c\.change\)\}`\}/.test(land));
check("I11: trade counts are '—' before load", /realized\?\.tradeCount \?\? "—"/.test(land) && /fo\?\.tradeCount \?\? "—"/.test(land) && !/tradeCount \?\? 0/.test(land));
check("I11: a trade without a price has px null, not 0", /: null\);\n {4}return \{qty, px: rawPx, value: rawPx === null \? null : qty \* rawPx\};/.test(land));
check("I11: price and value cells render '—' for null", /\{px === null \? "—" : `₹\$\{formatCurrency\(px\)\}`\}/.test(land) && /\{value === null \? "—" : `₹\$\{formatCompact\(value\)\}`\}/.test(land));
for (const f of ["src/components/MSNHome/MFOrders.tsx", "src/components/MSNHome/MFSips.tsx"]) {
    const src = readFileSync(f, "utf8");
    const loadingAt = src.indexOf("if ((loading || !errored) && data === null) {");
    const authAt = src.indexOf("if (!kiteState.isAuthenticated) {");
    check(`I11: ${f} shows loading until the first fetch settles`, loadingAt > 0);
    check(`I11: ${f} still checks disconnected first`, authAt > 0 && authAt < loadingAt);
}

if (failures > 0) {
    console.log(`\n${failures} landingPolish check(s) FAILED`);
    process.exit(1);
}
console.log("\nAll landingPolish checks passed");
