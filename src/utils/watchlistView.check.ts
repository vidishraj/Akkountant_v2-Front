// Checks for utils/watchlistView.ts (ak-9dy3, BE ak-fvaj E). No test runner:
//   npx esbuild src/utils/watchlistView.check.ts --bundle --platform=node --format=esm \
//     --outfile=node_modules/.cache/watchlistView.check.mjs && node node_modules/.cache/watchlistView.check.mjs
import {addBodyFor, ltpView, readSymbolSearch, searchStatusText} from "./watchlistView.ts";

let failures = 0;
const check = (label: string, actual: unknown, expected: unknown): void => {
    if (JSON.stringify(actual) === JSON.stringify(expected)) {
        console.log(`ok   ${label}`);
        return;
    }
    failures += 1;
    console.log(`FAIL ${label}: got ${JSON.stringify(actual)}, want ${JSON.stringify(expected)}`);
};

// Search (GET /watchlist/symbols)
const ok = readSymbolSearch({results: [
    {tradingsymbol: "INFY", isin: "INE009A01021", name: "Infosys Limited", exchange: "NSE"},
    {tradingsymbol: "", name: "bad row"},
    {tradingsymbol: "TCS", isin: null, name: null, exchange: "NSE"},
], loading: false});
check("results read; blank-symbol row dropped", ok.kind === "results" ? ok.results.map((r) => r.tradingsymbol) : ok, ["INFY", "TCS"]);
check("list still loading → 'loading' outcome", readSymbolSearch({results: [], loading: true}), {kind: "loading"});
check("loading but some results → show them", readSymbolSearch({results: [{tradingsymbol: "X"}], loading: true}).kind, "results");
check("malformed body → empty results", readSymbolSearch(null), {kind: "results", results: []});
check("missing exchange defaults to NSE", readSymbolSearch({results: [{tradingsymbol: "X"}]}), {kind: "results", results: [{tradingsymbol: "X", isin: null, name: null, exchange: "NSE"}]});

check("status: unavailable (older BE 404)", searchStatusText({kind: "unavailable"}, true), "Search unavailable right now.");
check("status: loading list", searchStatusText({kind: "loading"}, true), "The NSE symbol list is still loading. Try again in a moment.");
check("status: no match", searchStatusText({kind: "results", results: []}, true), "No NSE-listed equity matches.");
check("status: results → nothing to say", searchStatusText(ok, true), null);
check("status: error", searchStatusText("error", true), "Could not search symbols. Try again.");
check("status: empty query → nothing", searchStatusText({kind: "loading"}, false), null);

// Add (POST /watchlist): no instrument_token
check("add body: symbol + exchange + isin", addBodyFor({tradingsymbol: "INFY", isin: "INE009A01021", name: "Infosys", exchange: "NSE"}),
    {tradingsymbol: "INFY", exchange: "NSE", isin: "INE009A01021"});
check("add body: no isin → omitted; never an instrument_token", addBodyFor({tradingsymbol: "TCS", isin: null, name: null, exchange: "NSE"}),
    {tradingsymbol: "TCS", exchange: "NSE"});

// LTP (GET /watchlist/ltp)
check("live price, not stale", ltpView({last_price: 1520.5, stale: false, source: "nse"}),
    {ltp: 1520.5, stale: false, asOfLabel: null, sourceLabel: "Price source: NSE live", dayChange: null, dayChangePct: null, dayLabel: "Day"});
check("stale bhavcopy price → 'as of' date", ltpView({last_price: 1500, stale: true, as_of: "2026-12-11", source: "nse_bhavcopy"}),
    {ltp: 1500, stale: true, asOfLabel: "as of 11 Dec 2026", sourceLabel: "Price source: NSE closing price (bhavcopy)", dayChange: null, dayChangePct: null, dayLabel: "Day · 11 Dec"});
check("stale with a datetime as_of", ltpView({last_price: 10, stale: true, as_of: "2026-12-11T10:00:00Z", source: "last_close"}).asOfLabel, "as of 11 Dec 2026");
check("stale without a date", ltpView({last_price: 10, stale: true}).asOfLabel, "as of an earlier session");
check("null price (no source, e.g. BSE) → '—', no stale chip", ltpView({last_price: null, stale: true, source: null}), {ltp: null, stale: false, asOfLabel: null, sourceLabel: null, dayChange: null, dayChangePct: null, dayLabel: "Day"});
check("0 is never a price", ltpView({last_price: 0}).ltp, null);
check("missing tick → nothing", ltpView(undefined), {ltp: null, stale: false, asOfLabel: null, sourceLabel: null, dayChange: null, dayChangePct: null, dayLabel: "Day"});
check("old BE tick (no stale/source) still renders", ltpView({instrument_token: 1, last_price: 99}), {ltp: 99, stale: false, asOfLabel: null, sourceLabel: null, dayChange: null, dayChangePct: null, dayLabel: "Day"});

// Review M1: day change from previous_close (BE fvaj E), ohlc.close fallback (older BE).
const live = ltpView({last_price: 110, previous_close: 100, stale: false, source: "nse"});
check("day change vs previous_close", [live.dayChange, live.dayChangePct, live.dayLabel], [10, 10, "Day"]);
const oldBe = ltpView({last_price: 95, ohlc: {close: 100}});
check("older BE: ohlc.close fallback", [oldBe.dayChange, oldBe.dayChangePct], [-5, -5]);
check("previous_close wins over ohlc.close", ltpView({last_price: 110, previous_close: 100, ohlc: {close: 50}}).dayChange, 10);
check("no previous close → unknown (not flat 0)", [ltpView({last_price: 110}).dayChange, ltpView({last_price: 110, previous_close: 0}).dayChange], [null, null]);
const st = ltpView({last_price: 1500, previous_close: 1480, stale: true, as_of: "2026-12-11", source: "nse_bhavcopy"});
check("stale: change kept, labelled with the same session date as the chip", [st.dayChange, st.dayLabel, st.asOfLabel], [20, "Day · 11 Dec", "as of 11 Dec 2026"]);
check("stale without a date → 'Last session'", ltpView({last_price: 10, previous_close: 9, stale: true}).dayLabel, "Last session");
check("unknown source shown verbatim", ltpView({last_price: 5, source: "other"}).sourceLabel, "Price source: other");

if (failures > 0) {
    console.log(`\n${failures} watchlistView check(s) FAILED`);
    process.exit(1);
}
console.log("\nAll watchlistView checks passed");
