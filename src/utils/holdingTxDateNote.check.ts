// Checks for ak-nfma (utils/holdingTransactions.ts transactionDateNote). No test runner:
//   npx esbuild src/utils/holdingTxDateNote.check.ts --bundle --platform=node --format=esm --outfile=/tmp/x.mjs && node /tmp/x.mjs
import {KITE_DATE_NOTE, transactionDateNote} from "./holdingTransactions.ts";

let failed = 0;
function check(name: string, got: unknown, want: unknown) {
    const ok = got === want;
    if (!ok) failed++;
    console.log(`${ok ? "PASS" : "FAIL"} ${name}: got ${JSON.stringify(got)} want ${JSON.stringify(want)}`);
}

check("field absent (older BE) → show the date", transactionDateNote({}), null);
check("syncedFromKite false → show the date", transactionDateNote({syncedFromKite: false, dateNote: "x"}), null);
check("truthy non-boolean is not true", transactionDateNote({syncedFromKite: "true"}), null);
check("BE note, sentence-cased", transactionDateNote({syncedFromKite: true, transactionType: "buy", dateNote: "synced from Kite, real buy date unknown"}), KITE_DATE_NOTE);
check("flag without a note → default", transactionDateNote({syncedFromKite: true, transactionType: "buy"}), KITE_DATE_NOTE);
check("blank note → default", transactionDateNote({syncedFromKite: true, transactionType: "buy", dateNote: "   "}), KITE_DATE_NOTE);
check("non-string note → default", transactionDateNote({syncedFromKite: true, transactionType: "buy", dateNote: 42}), KITE_DATE_NOTE);
check("SELL of a Kite lot keeps its real date", transactionDateNote({syncedFromKite: true, transactionType: "sell", dateNote: "synced from Kite, real buy date unknown"}), null);
check("flag without a transactionType → show the date", transactionDateNote({syncedFromKite: true}), null);
check("BUY in upper case still noted", transactionDateNote({syncedFromKite: true, transactionType: "BUY"}), KITE_DATE_NOTE);
check("other BE wording passes through", transactionDateNote({syncedFromKite: true, transactionType: "buy", dateNote: "imported lot"}), "Imported lot");

if (failed) {
    console.log(`${failed} FAILED`);
    process.exit(1);
}
console.log("all passed");
