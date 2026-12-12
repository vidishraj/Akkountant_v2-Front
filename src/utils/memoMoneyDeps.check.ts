// ak-glom (review M2): Hide amounts re-renders in place (no remount), so a
// useMemo that FORMATS money must re-run when the switch flips. This static
// check scans every useMemo in src/ and fails if its body calls a money
// formatter, or a known helper that formats money, without listing
// amountsHidden (or Home's alias `hide`) in its deps.
// No test runner:
//   npx esbuild src/utils/memoMoneyDeps.check.ts --bundle --platform=node --format=esm \
//     --outfile=node_modules/.cache/memoMoneyDeps.check.mjs && node node_modules/.cache/memoMoneyDeps.check.mjs
// (run from the repo root: it reads ./src)
import {readdirSync, readFileSync, statSync} from "node:fs";
import {join} from "node:path";

// Direct formatters + helpers known to format money internally.
const MONEY_CALLS = [
    "formatCurrency", "formatCompact", "signedMoney", "moneyFixed", "moneyColor", "moneyTone",
    "invoiceAmount", "txnAmountText", "maskAmountsInText", "transfersExcludedText",
    "unpaidView", "buildTrendPaths", "buildAttentionItems", "deleteRowBody", "money",
    "displayMoney", "balanceText", "paymentAmountText", "ageingTotalText", "bucketNativeText",
];
const CALL = new RegExp(`\\b(${MONEY_CALLS.join("|")})\\(`);
const HIDDEN_DEP = /\b(amountsHidden|hide)\b/;

function walk(dir: string, out: string[] = []): string[] {
    for (const name of readdirSync(dir)) {
        const p = join(dir, name);
        if (statSync(p).isDirectory()) walk(p, out);
        else if (/\.tsx?$/.test(name) && !/\.check\.ts$/.test(name)) out.push(p);
    }
    return out;
}

/** [body, deps] of every useMemo(...) call, by paren matching. */
function memos(src: string): {line: number; body: string; deps: string}[] {
    const found: {line: number; body: string; deps: string}[] = [];
    const re = /useMemo\(/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(src))) {
        let i = re.lastIndex, depth = 1;
        while (i < src.length && depth) {
            const c = src[i];
            if (c === "(") depth += 1;
            else if (c === ")") depth -= 1;
            i += 1;
        }
        const call = src.slice(m.index, i);
        const depsMatch = /\[([^[\]]*)\]\s*,?\s*\)$/.exec(call.replace(/\/\/[^\n]*\n/g, "\n").trim());
        found.push({line: src.slice(0, m.index).split("\n").length, body: call, deps: depsMatch ? depsMatch[1] : ""});
    }
    return found;
}

const offenders: string[] = [];
let scanned = 0;
for (const file of walk("src")) {
    const src = readFileSync(file, "utf8");
    for (const memo of memos(src)) {
        scanned += 1;
        if (CALL.test(memo.body) && !HIDDEN_DEP.test(memo.deps)) {
            offenders.push(`${file}:${memo.line} deps=[${memo.deps.trim()}]`);
        }
    }
}

console.log(`scanned ${scanned} useMemo calls`);
if (offenders.length) {
    console.log(`FAIL money-formatting useMemo without amountsHidden in deps:\n  ${offenders.join("\n  ")}`);
    process.exit(1);
}
console.log("\nAll memoMoneyDeps checks passed");
