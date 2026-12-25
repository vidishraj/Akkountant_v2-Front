// ak-alg5 I6: a failed Equity / F&O history load shows "Couldn't load · Retry",
// not an endless spinner. Source checks (the reducer is not exported).
//   npx esbuild src/utils/historyLoad.check.ts --bundle --platform=node --format=esm \
//     --outfile=<scratch>/historyLoad.check.mjs && node <scratch>/historyLoad.check.mjs
import {readFileSync} from "node:fs";

let failures = 0;
const check = (label: string, ok: boolean): void => {
    console.log(`${ok ? "ok  " : "FAIL"} ${label}`);
    if (!ok) failures += 1;
};

const ctx = readFileSync("src/contexts/MSNContext.tsx", "utf8");
const fn = (name: string): string => {
    const i = ctx.indexOf(`const ${name} = `);
    return i < 0 ? "" : ctx.slice(i, ctx.indexOf("\n    };", i));
};

for (const [name, key] of [["fetchAndSetFOSummary", "fo"], ["fetchAndSetRealizedPnL", "realizedPnl"]] as const) {
    const body = fn(name);
    const start = body.indexOf(`key: "${key}", value: false`);
    const call = body.search(/return fetch(FOSummary|RealizedPnL)\(/);
    const caught = body.indexOf(".catch(");
    check(`${name}: clears the error before fetching`, start >= 0 && call > start);
    check(`${name}: sets the error in catch`, caught > 0 && body.indexOf(`key: "${key}", value: true`, caught) > caught);
}
check("initial state: no history error", /historyError: \{realizedPnl: false, fo: false\}/.test(ctx));
check("reducer handles HistoryErrorSetter", /case 'HistoryErrorSetter':/.test(ctx));

for (const [file, key, fetcher] of [
    ["src/components/MSNHome/FOSection.tsx", "fo", "fetchAndSetFOSummary"],
    ["src/components/MSNHome/RealizedPnL.tsx", "realizedPnl", "fetchAndSetRealizedPnL"],
] as const) {
    const src = readFileSync(file, "utf8");
    const err = src.indexOf(`data === null && state.historyError.${key}`);
    const spin = src.indexOf("ph-spinner");
    check(`${file}: error branch before the spinner`, err > 0 && spin > err);
    check(`${file}: Retry refetches bypassing the cache`, src.includes(`onClick={() => void ${fetcher}(true)}`));
    check(`${file}: error copy`, /Couldn't load /.test(src.slice(err, spin)));
}

if (failures > 0) {
    console.log(`\n${failures} historyLoad check(s) FAILED`);
    process.exit(1);
}
console.log("\nAll historyLoad checks passed");
