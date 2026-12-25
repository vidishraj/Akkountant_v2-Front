// Checks for ak-m4k2: EPF/PPF hero shows unknown (not ₹0) when the BE sends the
// ak-otmy shape (a month's interest rate is missing): net / netProfit /
// unAccountedProfit null, rateMissing true, invested = the deposit sum, xirr
// null with xirrReason "value_unknown". Synthetic numbers only. No test runner:
//   npx esbuild src/utils/epgUnknown.check.ts --bundle --platform=node --format=esm \
//     --outfile=node_modules/.cache/epgUnknown.check.mjs && node node_modules/.cache/epgUnknown.check.mjs
import {readFileSync} from "node:fs";
import {deriveHero, epgInterestTiles, epgRowUnknownTitle, epgUnknownNote, epgUnknownTitle} from "./epgHero.ts";
import {amountOrNull, sumRowsOrNull} from "./epgTotals.ts";
import {readXirr, xirrTitle} from "./serverInvestments.ts";
import type {EPGResponse} from "./interfaces.ts";

let failures = 0;
const check = (label: string, ok: boolean): void => {
    if (ok) {
        console.log(`ok   ${label}`);
        return;
    }
    failures += 1;
    console.log(`FAIL ${label}`);
};
const asEpg = (o: Record<string, unknown>): EPGResponse => o as unknown as EPGResponse;

const deposits = [{date: "2020-04-01", amount: 1000}];
// ak-otmy unknown shape (synthetic).
const unknownEpf = asEpg({net: null, netProfit: null, unAccountedProfit: null, rateMissing: true, invested: 12345, xirr: null, xirrReason: "value_unknown", deposits, transactions: []});
const unknownPpf = asEpg({net: null, netProfit: null, unAccountedProfit: null, rateMissing: true, invested: 6789, xirr: null, xirrReason: "value_unknown", deposits, transactions: []});
// rateMissing alone (values present but flagged) is unknown too.
const flaggedPpf = asEpg({net: 5000, netProfit: 400, unAccountedProfit: 10, rateMissing: true, invested: 4600, deposits});

for (const [key, s, inv] of [["epf", unknownEpf, 12345], ["ppf", unknownPpf, 6789], ["ppf", flaggedPpf, 4600]] as const) {
    const h = deriveHero(key, s);
    check(`${key} unknown: value null, not 0`, h.currentValue === null);
    check(`${key} unknown: profit null`, h.profit === null);
    check(`${key} unknown: return null`, h.changePercent === null);
    check(`${key} unknown: invested = BE invested (${inv})`, h.invested === inv);
    check(`${key} unknown: still has data (hero renders)`, h.hasData === true);
}

// Known payloads unchanged (same formulas as before).
const knownEpf = deriveHero("epf", asEpg({net: 1200, netProfit: 200, deposits: [{date: "2026-12-01", amount: 1000}]}));
check("epf known: value = net", knownEpf.currentValue === 1200);
check("epf known: invested = net - netProfit", knownEpf.invested === 1000);
check("epf known: profit = netProfit", knownEpf.profit === 200);
const knownPpf = deriveHero("ppf", asEpg({net: 1000, netProfit: 150, unAccountedProfit: 50, deposits: [{date: "2026-12-01", amount: 900}]}));
check("ppf known: value = net + unaccounted", knownPpf.currentValue === 1050);
check("ppf known: invested = net - (netProfit - unaccounted)", knownPpf.invested === 900);
// EPF with no deposits ({}): nothing held, not unknown.
const empty = deriveHero("epf", asEpg({}));
check("epf {}: value 0 (empty, not unknown)", empty.currentValue === 0 && empty.hasData === false);
// Gold unknown path unchanged.
const gold = deriveHero("gold", asEpg({net: null, netProfit: null, unpricedCount: 2, invested: 500}));
check("gold unknown: value null, invested kept, 2 unpriced", gold.currentValue === null && gold.invested === 500 && gold.unpricedCount === 2);

// Notes: gold wording unchanged; EPF/PPF name the interest rate, not gold.
check("gold note unchanged", epgUnknownNote("gold", 2) === "Gold rate unavailable for 2 holdings; value and profit unknown");
check("epf note names the interest rate", epgUnknownNote("epf", 1) === "EPF interest rate unavailable for a month; balance and interest unknown");
check("ppf card title has no 'Gold'", !/gold/i.test(epgUnknownTitle("ppf", 1)) && /PPF interest rate/.test(epgUnknownTitle("ppf", 1)));
check("row title per asset", epgRowUnknownTitle("gold") === "Gold rate unavailable" && !/gold/i.test(epgRowUnknownTitle("epf")));

// Tiles: unknown → null ("—"), known → numbers; a missing pending field is 0.
const tU = epgInterestTiles(unknownPpf);
check("tiles unknown: pending + total null", tU.pendingInterest === null && tU.totalInterest === null);
const tK = epgInterestTiles(asEpg({net: 1000, netProfit: 150, unAccountedProfit: 50}));
check("tiles known: pending 50, total 150", tK.pendingInterest === 50 && tK.totalInterest === 150);
const tEpf = epgInterestTiles(asEpg({net: 1000, netProfit: 150}));
check("tiles known EPF without unAccountedProfit: pending 0", tEpf.pendingInterest === 0 && tEpf.totalInterest === 150);

// Footer: never a partial sum presented as the total.
check("accrual total null when a month is unknown", sumRowsOrNull([{i: 10}, {i: null}], (r) => r.i) === null);
check("accrual total sums in paise when all known", sumRowsOrNull([{i: 0.1}, {i: 0.2}], (r) => r.i) === 0.3);

// PPF accrual running balance (otmy amend): null from the unknown month on.
check("amountOrNull keeps null/undefined/'' unknown", amountOrNull(null) === null && amountOrNull(undefined) === null && amountOrNull("") === null);
check("amountOrNull: non-numeric is unknown, not NaN", amountOrNull("abc") === null && amountOrNull(Number.NaN) === null);
check("amountOrNull: 0 and numeric strings are known", amountOrNull(0) === 0 && amountOrNull("1500.5") === 1500.5);
check("amount footer null when a row amount is unknown", sumRowsOrNull([{a: 100}, {a: amountOrNull(null)}], (r) => r.a) === null);

// XIRR: value_unknown is a known reason with its own tooltip.
const x = readXirr(unknownEpf);
check("xirr reason value_unknown read", x.present && x.xirr === null && x.reason === "value_unknown");
check("xirr tooltip explains the balance", xirrTitle(x) === "XIRR can't be worked out: the balance couldn't be calculated");

// Static: the views no longer coerce unknown to ₹0.
const epg = readFileSync("src/components/EPGHomeComponent/EPGHome.tsx", "utf8");
check("EPGHome: row mapping keeps a null interest null", /item\.interest === null \|\| item\.interest === undefined\s*\?\s*null/.test(epg));
check("EPGHome: accrual rows don't coerce interest (const profit = Number(item.interest))", !/const profit = Number\(item\.interest\)/.test(epg));
check("EPGHome: no Number(summary.netProfit) || 0", !/Number\(summary\.netProfit\)\s*\|\|\s*0/.test(epg));
check("EPGHome: no Number(summary.unAccountedProfit) || 0", !/Number\(summary\.unAccountedProfit\)\s*\|\|\s*0/.test(epg));
check("EPGHome: accrual footer can show '—'", /accrualInterestTotal === null \? "—"/.test(epg));
check("EPGHome: no hard-coded 'Gold rate unavailable' row title", !/title="Gold rate unavailable"/.test(epg));
check("zzgf: unknown note shown once (no tooltip copy of heroNote)", /heroTitle=\{hero\.currentValue === null \? undefined :/.test(epg) && !/heroTitle=\{hero\.currentValue === null \? unknownNote/.test(epg));
{
    const msn = readFileSync("src/components/MSNHome/MSNHome.tsx", "utf8");
    check("zzgf n1: Change / % Change tiles carry no copy of the unpriced note",
        !/label: "(%? ?Change)", value: "—", tone: "muted", title: unpricedNote/.test(msn) && (msn.match(/title: unpricedNote\(/g) || []).length === 0);
    check("zzgf: MSNHome unpriced note shown once (no tooltip copy of heroNote)",
        /heroTitle=\{hero\.currentValue === null \? undefined :/.test(msn) && !/heroTitle=\{hero\.currentValue === null \? unpricedNote/.test(msn));
}
check("EPGHome: row amount mapped through amountOrNull", /amount: amountOrNull\(item\.amount\)/.test(epg));
check("EPGHome: no raw formatCurrency(item.amount) (null would throw)", !/formatCurrency\(item\.amount\)/.test(epg));
check("EPGHome: rows footer is null-aware (sumRowsOrNull on amount)", /mainRowsTotal = sumRowsOrNull\(listState, \(r\) => r\.amount\)/.test(epg));
const landing = readFileSync("src/pages/Investments/InvestmentsLanding.tsx", "utf8");
check("Landing EPG card: no hard-coded gold title", !/`Gold rate unavailable for \$\{c\.unpricedCount\}/.test(landing));

if (failures > 0) {
    console.log(`\n${failures} epgUnknown check(s) FAILED`);
    process.exit(1);
}
console.log("\nAll epgUnknown checks passed");
