// Wording for the securities upload result (POST /uploadSecuritiesFile ->
// {Details}). ak-gatr (BE ak-9g5b 86c6f9a): an equity tradebook also reports
// unknownCostSells (sells stored with no known buy cost) and backDatedSells
// (sells dated before a lot's latest stored trade). Back-dated sells ARE
// stored, with an unknown cost, so they are already inside unknownCostSells:
// one note, never added twice.

export interface UploadDetails {
    inserted?: number | {buy?: number; sold?: number};
    total_rows?: number;
    duplicates?: number;
    skipped?: number;
    unknownCostSells?: unknown;
    backDatedSells?: unknown;
}

/** A count from the server: a non-negative integer (string digits allowed), else 0. */
const count = (v: unknown): number => {
    const n = typeof v === "number" ? v : typeof v === "string" && /^\d+$/.test(v.trim()) ? Number(v) : NaN;
    return Number.isInteger(n) && n > 0 ? n : 0;
};

const plural = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;

/** The follow-up note for an equity import; [] when there is nothing to review. */
export function uploadReviewNotes(details: UploadDetails | undefined): string[] {
    const back = count(details?.backDatedSells);
    // Back-dated sells are a subset of the unknown-cost ones; an older server
    // may not count them there, so take the larger as the total.
    const unknown = Math.max(count(details?.unknownCostSells), back);
    if (unknown === 0) return [];
    const why = back > 0 ? ` (${back} dated before a later trade)` : "";
    return [`${plural(unknown, "sale", "sales")} with unknown cost${why}: enter the cost in Equity history`];
}

/** Same result wording the old dialog produced from response.data.Details, plus the review notes. */
export function uploadResultMessage(details: UploadDetails | undefined): string {
    let base: string;
    if (details?.inserted && typeof details.inserted === "object") {
        base = `File read successfully. Bought ${details.inserted.buy ?? 0} Sold ${details.inserted.sold ?? 0}`;
    } else if (details?.total_rows !== undefined) {
        base = `File read successfully. Inserted ${details.inserted ?? 0}, Duplicates ${details.duplicates ?? 0}, Skipped ${details.skipped ?? 0}`;
    } else {
        base = "File uploaded successfully.";
    }
    const notes = uploadReviewNotes(details);
    return notes.length ? `${base}. ${notes.join(". ")}.` : base;
}
