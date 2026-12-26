// ak-gatr (BE ak-9g5b 86c6f9a): the upload result names unknown-cost sells, and
// how many of them are back-dated (stored, a subset of unknownCostSells). SYNTHETIC counts only.
//   npx esbuild src/utils/uploadResult.check.ts --bundle --platform=node --format=esm \
//     --outfile=node_modules/.cache/uploadResult.check.mjs && node node_modules/.cache/uploadResult.check.mjs
import {readFileSync} from "node:fs";
import {uploadResult, uploadReviewNotes} from "./uploadResult";

// fkqi F23 merged the wording into uploadResult(asset, details) -> {type, message}.
const msg = (d: Parameters<typeof uploadResult>[1]): string => uploadResult("stocks", d).message;

let failures = 0;
const check = (label: string, ok: boolean): void => {
    console.log(`${ok ? "ok  " : "FAIL"} ${label}`);
    if (!ok) failures += 1;
};

const eq = {readFromStatement: {buy: 5, sold: 3}, inserted: {buy: 5, sold: 2}};
check("equity, nothing to review: no note, not a warning", msg({...eq, unknownCostSells: 0, backDatedSells: 0}) === "File read successfully. Bought 5 · Sold 2 (1 entry was already recorded or skipped)." && uploadResult("stocks", {...eq, unknownCostSells: 0}).type === "success");
check("older server (no new keys): same wording, no note", msg(eq) === "File read successfully. Bought 5 · Sold 2 (1 entry was already recorded or skipped).");
check("one back-dated sell (also counted as unknown cost) is one note, not two", msg({...eq, backDatedSells: 1, unknownCostSells: 1}) === "File read successfully. Bought 5 · Sold 2 (1 entry was already recorded or skipped). 1 sale with unknown cost (1 dated before a later trade): enter the cost in Equity history.");
check("never says a back-dated sell was not stored", !msg({...eq, backDatedSells: 2, unknownCostSells: 3}).includes("not stored"));
check("unknown-cost total, with the back-dated part", uploadReviewNotes({...eq, backDatedSells: 2, unknownCostSells: 3})[0] === "3 sales with unknown cost (2 dated before a later trade): enter the cost in Equity history");
check("unknown cost only", uploadReviewNotes({...eq, unknownCostSells: 2})[0] === "2 sales with unknown cost: enter the cost in Equity history");
check("back-dated without the unknown count (older server): still named", uploadReviewNotes({...eq, backDatedSells: 1})[0] === "1 sale with unknown cost (1 dated before a later trade): enter the cost in Equity history");
check("string digit counts are read", uploadReviewNotes({...eq, unknownCostSells: "2"}).length === 1);
check("junk / negative / fractional counts are ignored", uploadReviewNotes({...eq, backDatedSells: -1, unknownCostSells: "x"}).length === 0 && uploadReviewNotes({...eq, unknownCostSells: 1.5}).length === 0);
check("mutual-fund style result unchanged", msg({total_rows: 10, inserted: 8, duplicates: 1, skipped: 1}) === "File read successfully. Inserted 8, Duplicates 1, Skipped 1");
check("no details: a warning, not success (fkqi F23)", uploadResult("stocks", undefined).type === "warning");
check("review notes make the result a warning", uploadResult("stocks", {...eq, unknownCostSells: 2}).type === "warning");
{
    const src = readFileSync("src/components/FileUploadComponent/FileUpload.tsx", "utf8");
    check("dialog uses the shared wording", src.includes("const outcome = uploadResult(asset, response?.data?.Details);") && !src.includes("function resultMessage"));
    check("the toast takes the outcome's type (a warning when there are review notes)", src.includes("setPayload({type: outcome.type, message: outcome.message});"));
}

if (failures > 0) {
    console.log(`\n${failures} failure(s)`);
    process.exit(1);
}
console.log("\nall uploadResult checks passed");
