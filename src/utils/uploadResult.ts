// fkqi slice 2, F23 + F24: what the investment-statement upload dialog says.
// BE /uploadSecuritiesFile → {Details}. Stocks / NPS / EPF all return
// {readFromStatement: {buy, sold}, inserted: {buy, sold}} (EPF "buy" =
// deposits). The legacy {total_rows, inserted, duplicates, skipped} shape is
// kept for compatibility.
// ak-gatr (BE ak-9g5b 86c6f9a): an equity tradebook also reports
// unknownCostSells (sells stored with no known buy cost) and backDatedSells
// (sells dated before a lot's latest stored trade). Back-dated sells ARE
// stored, with an unknown cost, so they are already inside unknownCostSells:
// one note, never added twice.

export type UploadAsset = "stocks" | "nps" | "epf";

export interface UploadDetails {
    readFromStatement?: {buy?: number; sold?: number};
    inserted?: number | {buy?: number; sold?: number};
    total_rows?: number;
    duplicates?: number;
    skipped?: number;
    unknownCostSells?: unknown;
    backDatedSells?: unknown;
}

export interface UploadOutcome {
    type: "success" | "info" | "warning";
    message: string;
}

/** A count from the server: a non-negative integer (string digits allowed), else 0. */
const n = (v: unknown): number => {
    const x = typeof v === "number" ? v : typeof v === "string" && /^\d+$/.test(v.trim()) ? Number(v) : NaN;
    return Number.isInteger(x) && x > 0 ? x : 0;
};
const plural = (count: number, one: string, many: string): string => `${count.toLocaleString("en-IN")} ${count === 1 ? one : many}`;

/** ak-gatr: the follow-up note for an equity import; [] when there is nothing to review. */
export function uploadReviewNotes(details: UploadDetails | null | undefined): string[] {
    const back = n(details?.backDatedSells);
    // Back-dated sells are a subset of the unknown-cost ones; an older server
    // may not count them there, so take the larger as the total.
    const unknown = Math.max(n(details?.unknownCostSells), back);
    if (unknown === 0) return [];
    const why = back > 0 ? ` (${back} dated before a later trade)` : "";
    return [`${plural(unknown, "sale", "sales")} with unknown cost${why}: enter the cost in Equity history`];
}

/** The dialog's result: what was read and added, plus any review notes (which make it a warning). */
export function uploadResult(asset: UploadAsset, details: UploadDetails | null | undefined): UploadOutcome {
    const base = readResult(asset, details);
    const notes = uploadReviewNotes(details);
    if (notes.length === 0) return base;
    // ak-gatr: sales stored with an unknown cost need his review.
    return {type: "warning", message: `${base.message.replace(/\.$/, "")}. ${notes.join(". ")}.`};
}

function readResult(asset: UploadAsset, details: UploadDetails | null | undefined): UploadOutcome {
    const ins = details?.inserted;
    if (ins && typeof ins === "object") {
        const insBuy = n(ins.buy);
        const insSold = n(ins.sold);
        const inserted = insBuy + insSold;
        const rfs = details?.readFromStatement;
        const read = rfs ? n(rfs.buy) + n(rfs.sold) : null;
        if (read === 0) {
            return {type: "warning", message: "No entries were found in this file. Check it's the right statement."};
        }
        if (inserted === 0) {
            return {
                type: "info",
                // Read-but-not-inserted covers duplicates AND rows the BE skipped
                // (e.g. NPS/EPF rows it rejects), so don't claim they're all recorded.
                message: read ? `Nothing new was added: the ${plural(read, "entry", "entries")} in this file were already recorded or skipped.` : "Nothing new was added from this file.",
            };
        }
        const already = read !== null && read > inserted ? ` (${plural(read - inserted, "entry was", "entries were")} already recorded or skipped)` : "";
        const added = asset === "epf"
            ? `Added ${plural(insBuy, "deposit", "deposits")}`
            : asset === "nps"
                ? `Added ${plural(insBuy, "contribution", "contributions")}`
                : `Bought ${insBuy.toLocaleString("en-IN")} · Sold ${insSold.toLocaleString("en-IN")}`;
        return {type: "success", message: `File read successfully. ${added}${already}.`};
    }
    if (details?.total_rows !== undefined) {
        const message = `File read successfully. Inserted ${n(ins)}, Duplicates ${n(details.duplicates)}, Skipped ${n(details.skipped)}`;
        return {type: n(ins) > 0 ? "success" : "info", message};
    }
    return {type: "warning", message: "The file was uploaded, but nothing was reported as read. Check the totals before relying on them."};
}

/** F24: what the BE actually parses per asset (Stocks: Zerodha equity tradebook Excel; NPS / EPF: PDF statements). */
export const UPLOAD_FORMATS: Record<UploadAsset, {hint: string; wrongType: string; mimes: readonly string[]; ext: RegExp; accept: string}> = {
    stocks: {
        hint: "Zerodha equity tradebook · XLSX",
        wrongType: "Unsupported file. Use the XLSX tradebook.",
        mimes: ["application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"],
        ext: /\.xlsx$/i,
        accept: ".xlsx",
    },
    nps: {hint: "NPS statement · PDF", wrongType: "Unsupported file. Use the PDF statement.", mimes: ["application/pdf"], ext: /\.pdf$/i, accept: ".pdf"},
    epf: {hint: "EPF passbook · PDF", wrongType: "Unsupported file. Use the PDF passbook.", mimes: ["application/pdf"], ext: /\.pdf$/i, accept: ".pdf"},
};

export function isAcceptedUpload(asset: UploadAsset, file: {type: string; name: string}): boolean {
    const f = UPLOAD_FORMATS[asset];
    return f.mimes.includes(file.type) || f.ext.test(file.name);
}
