// Checks for ak-mfse (Stocks rail formatting + keys), ak-u2du (a failed Kite
// GTT/alerts load is not "none") and the ak-hpnu source fixes. Synthetic data.
//   npx esbuild src/components/MSNHome/stocksRail.check.ts --bundle --platform=node --format=esm \
//     --outfile=node_modules/.cache/stocksRail.check.mjs && node node_modules/.cache/stocksRail.check.mjs
import {readFileSync} from "node:fs";
import {alertKey, alertThreshold, gttKey, inr} from "./stocksRailFormat.ts";
import {kiteSliceView} from "../../utils/kiteSlice.ts";
import {setMoneyMasked} from "../WealthDigest/formatters.ts";

let failures = 0;
const check = (label: string, actual: unknown, expected: unknown): void => {
    if (JSON.stringify(actual) === JSON.stringify(expected)) {
        console.log(`ok   ${label}`);
        return;
    }
    failures += 1;
    console.log(`FAIL ${label}: got ${JSON.stringify(actual)}, want ${JSON.stringify(expected)}`);
};

// ── ak-mfse (2): sign before the rupee; masked hides the sign ──
check("inr positive", inr(1200), "₹1,200.00");
check("inr negative is −₹ (not ₹-)", inr(-1200.5), "−₹1,200.50");
check("inr null → —", inr(null), "—");
check("inr NaN → —", inr(Number.NaN), "—");
setMoneyMasked(true);
check("inr masked negative hides the sign", inr(-1200.5), "₹••••");
setMoneyMasked(false);

// ── ak-mfse (1): the threshold is in the watched attribute's unit ──
check("LTP alert → rupees", alertThreshold({lhs_attribute: "LastTradedPrice", rhs_constant: 2450.5}), "₹2,450.50");
check("other price attribute → rupees", alertThreshold({lhs_attribute: "ClosePrice", rhs_constant: 100}), "₹100.00");
check("percent attribute → %", alertThreshold({lhs_attribute: "DayChangePercent", rhs_constant: -2.5}), "−2.5%");
check("volume attribute → plain count", alertThreshold({lhs_attribute: "VolumeTraded", rhs_constant: 1500000}), "15,00,000");
check("open interest → plain count, no ₹", alertThreshold({lhs_attribute: "OpenInterest", rhs_constant: 2500}), "2,500");
// review m1: rupee changes are rupees, unknown attributes stay rupees, and
// Hide amounts masks every non-percent threshold (as inr() did before).
check("DayChange → rupees", alertThreshold({lhs_attribute: "DayChange", rhs_constant: -12.5}), "−₹12.50");
check("IntraDayChange → rupees", alertThreshold({lhs_attribute: "IntraDayChange", rhs_constant: 40}), "₹40.00");
check("AverageTradePrice → rupees", alertThreshold({lhs_attribute: "AverageTradePrice", rhs_constant: 99}), "₹99.00");
check("unknown attribute → rupees (the old default)", alertThreshold({lhs_attribute: "SomethingNew", rhs_constant: 5}), "₹5.00");
check("missing attribute → rupees", alertThreshold({rhs_constant: 5}), "₹5.00");
check("quantity → plain count", alertThreshold({lhs_attribute: "LastTradedQuantity", rhs_constant: 1200}), "1,200");
setMoneyMasked(true);
check("masked: LTP threshold hidden", alertThreshold({lhs_attribute: "LastTradedPrice", rhs_constant: 2450.5}), "₹••••");
check("masked: DayChange threshold hidden", alertThreshold({lhs_attribute: "DayChange", rhs_constant: -12.5}), "₹••••");
check("masked: volume threshold hidden", alertThreshold({lhs_attribute: "VolumeTraded", rhs_constant: 1500000}), "••••");
check("masked: unknown attribute hidden", alertThreshold({lhs_attribute: "SomethingNew", rhs_constant: 5}), "₹••••");
check("masked: percent stays (not an amount)", alertThreshold({lhs_attribute: "DayChangePercent", rhs_constant: -2.5}), "−2.5%");
setMoneyMasked(false);
check("instrument-vs-instrument → the other symbol", alertThreshold({lhs_attribute: "LastTradedPrice", rhs_tradingsymbol: "SYNTH-B"}), "SYNTH-B");
check("no constant, no symbol → —", alertThreshold({lhs_attribute: "LastTradedPrice"}), "—");

// ── ak-mfse (3): keys never fall back to the index ──
check("gtt key uses the id", gttKey({id: 7}), "gtt-7");
const g1 = gttKey({condition: {exchange: "NSE", tradingsymbol: "SYNTH", trigger_values: [100, 120]}, orders: [{transaction_type: "SELL"}]});
const g2 = gttKey({condition: {exchange: "NSE", tradingsymbol: "SYNTH", trigger_values: [100, 130]}, orders: [{transaction_type: "SELL"}]});
check("id-less GTTs with different triggers get different keys", g1 !== g2, true);
check("alert key uses the uuid", alertKey({uuid: "u-1"}), "alert-u-1");
check("id-less alerts on different thresholds differ",
    alertKey({lhs_tradingsymbol: "SYNTH", lhs_attribute: "LastTradedPrice", operator: ">=", rhs_constant: 100})
    !== alertKey({lhs_tradingsymbol: "SYNTH", lhs_attribute: "LastTradedPrice", operator: ">=", rhs_constant: 110}), true);
const rail = readFileSync("src/components/MSNHome/StocksRail.tsx", "utf8");
check("rail list keys don't use the index", /key=\{[^}]*\?\?\s*i\}/.test(rail) || /\.map\(\((g|a), i\)/.test(rail), false);
check("rail alert values go through alertThreshold", /\{alertThreshold\(a\)\}/.test(rail) && !/inr\(a\.rhs_constant\)/.test(rail), true);

// ── ak-u2du: failed load ≠ empty ──
check("slice loading", kiteSliceView({data: null, loading: true, checked: false}), "loading");
check("slice not fetched yet", kiteSliceView({data: null, loading: false, checked: false}), "idle");
check("slice failed (checked, data null)", kiteSliceView({data: null, loading: false, checked: true}), "failed");
check("slice empty (checked, [])", kiteSliceView({data: [], loading: false, checked: true}), "ready");
check("slice refetch in flight after a failure → loading", kiteSliceView({data: null, loading: true, checked: true}), "loading");
check("rail: failed GTTs render the Couldn't-load state before the empty text",
    /gttsView === "failed" \? \(\s*loadFailed\("GTTs"/.test(rail) && /gttsView === "ready" \? "No active GTTs\."/.test(rail), true);
check("rail: failed alerts render the Couldn't-load state before the empty text",
    /alertsView === "failed" \? \(\s*loadFailed\("price alerts"/.test(rail) && /alertsView === "ready" \? "No active alerts\."/.test(rail), true);
const mon = readFileSync("src/components/KiteMonitoring/KiteMonitoring.tsx", "utf8");
check("monitoring: both panels return LoadFailed on a failed load",
    (mon.match(/if \(view === "failed"\) return <LoadFailed/g) ?? []).length, 2);
check("monitoring: Retry is wired for both panels",
    /onRetry=\{\(\) => void refreshGtts\(false\)\}/.test(mon) && /onRetry=\{\(\) => void refreshAlerts\(false\)\}/.test(mon), true);

// ── ak-hpnu (source) ──
const home = readFileSync("src/pages/Home/Home.tsx", "utf8");
check("Home: Owed-to-you hover note is off while amounts are hidden",
    /title=\{hide \? undefined : unpaidTotalINR\?\.note \?\? undefined\}/.test(home) && !/title=\{unpaidTotalINR\?\.note/.test(home), true);
const header = readFileSync("src/components/Header/Header.tsx", "utf8");
check("Header: signOut returns the signOut promise (dialog busy guard holds)", /return getAuth\(\)\s*\.signOut\(\)/.test(header), true);
const msn = readFileSync("src/components/MSNHome/MSNHome.tsx", "utf8");
check("MSNHome search hint uses isRowUnpriced, not info.error",
    /isRowUnpriced\(r, /.test(msn) && !/r\.info\?\.error \? "Price unavailable"/.test(msn), true);

if (failures > 0) {
    console.log(`\n${failures} stocksRail check(s) FAILED`);
    process.exit(1);
}
console.log("\nAll stocksRail checks passed");
