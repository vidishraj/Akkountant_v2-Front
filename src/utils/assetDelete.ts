// ak-k9d8 (safety follow-up to ak-eub4): one source for "which asset does
// Delete all act on".
//
// Before: the confirm dialog named the asset from the page's own precedence
// over selectedCard (MSNHome stocks→mf→nps, EPGHome ppf→epf→gold), while
// MSNContext.deleteComplete() re-derived the target via getServiceType()
// (mf→stocks→ppf→gold→epf→nps). If two selectedCard flags were ever set,
// typing "Stocks" could delete Mutual Funds.
//
// Now the page resolves ONE asset key, builds the spec below from it, shows
// spec.displayName as the word to type, and passes the same spec object into
// the delete call. Nothing downstream re-derives the asset. `confirm` is sent
// in the request body so the server can refuse a mismatch.

export type InvestmentAssetKey = "stocks" | "mf" | "nps" | "epf" | "ppf" | "gold";

export const ASSET_DISPLAY_NAME: Record<InvestmentAssetKey, string> = {
    stocks: "Stocks",
    mf: "Mutual Funds",
    nps: "NPS",
    epf: "EPF",
    ppf: "PPF",
    gold: "Gold",
};

/** BE `serviceType` per asset (matches MSNContext.getContextFromService). */
export const ASSET_SERVICE_TYPE: Record<InvestmentAssetKey, string> = {
    stocks: "Stocks",
    mf: "Mutual_Funds",
    nps: "NPS",
    epf: "EPF",
    ppf: "PF",
    gold: "Gold",
};

export const MARKET_LINKED_KEYS: readonly InvestmentAssetKey[] = ["stocks", "mf", "nps"];

/** The assets with an MSN holdings list (MSNContext lists.{stocks,mf,nps}). */
export type MarketListKey = "stocks" | "mf" | "nps";

export const isMarketListKey = (k: InvestmentAssetKey): k is MarketListKey => MARKET_LINKED_KEYS.includes(k);

export interface DeleteAllSpec {
    assetKey: InvestmentAssetKey;
    /** What the dialog shows and the user must type. */
    displayName: string;
    /** Query param for DELETE deleteAllInvestments. */
    serviceType: string;
    /** Body field the server checks; always equals serviceType. */
    confirm: string;
}

export function deleteAllSpecFor(assetKey: InvestmentAssetKey): DeleteAllSpec {
    const serviceType = ASSET_SERVICE_TYPE[assetKey];
    return {
        assetKey,
        displayName: ASSET_DISPLAY_NAME[assetKey],
        serviceType,
        confirm: serviceType,
    };
}

// ak-4wg4: reading the delete-all response. Since ak-53hk the BE returns
// {asset_type, deleted: {holdings, <child table>: n, ...}} with no
// `message`; the old check `data.message.startsWith(...)` threw on that,
// so a successful delete showed "Error deleting all" and never refreshed.

/** Any 2xx is a success. Body is either the ak-53hk shape or the legacy {message}. */
export function deleteAllSucceeded(status: number, data: unknown): boolean {
    if (!(status >= 200 && status < 300)) return false;
    const d = (data ?? {}) as {error?: unknown; Error?: unknown};
    // Some legacy handlers answer 200 {Error: "..."}; treat both spellings as failure.
    const present = (v: unknown) => v !== undefined && v !== null && v !== "" && v !== false;
    return !present(d.error) && !present(d.Error);
}

/** Holdings removed, when the BE says (ak-53hk `deleted.holdings`). */
export function deletedHoldingsCount(data: unknown): number | null {
    const n = (data as {deleted?: {holdings?: unknown}} | null | undefined)?.deleted?.holdings;
    return typeof n === "number" && Number.isInteger(n) && n >= 0 ? n : null;
}

/** "Deleted 3 Stocks holdings." / "There were no NPS holdings to delete." / generic. */
export function deleteAllSuccessText(displayName: string, data: unknown): string {
    const n = deletedHoldingsCount(data);
    if (n === null) return `Deleted all ${displayName}.`;
    if (n === 0) return `There were no ${displayName} holdings to delete.`;
    return `Deleted ${n} ${displayName} holding${n === 1 ? "" : "s"}.`;
}
