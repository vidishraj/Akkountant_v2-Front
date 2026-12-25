// ak-woby (ak-yr1w G3): a cold load where several asset summaries fail
// stacked one toast per asset ("Error fetching EPG ppf. Please try
// again!", ~40% of a phone screen). Failures that share a `group` merge
// into ONE toast naming the assets in plain words.

export const LOAD_FAILURE_GROUP = "asset-load";

const NAMES: Record<string, string> = {
    stocks: "stocks",
    mf: "mutual funds",
    mutualfunds: "mutual funds",
    mutual_funds: "mutual funds",
    pf: "PPF",
    nps: "NPS",
    epf: "EPF",
    ppf: "PPF",
    gold: "gold",
    fo: "F&O",
};

/** "ppf" → "PPF", "mf" → "mutual funds"; an unknown key is shown as-is. */
export function assetLoadName(serviceType: string | null | undefined): string {
    const k = (serviceType ?? "").trim();
    return NAMES[k.toLowerCase()] ?? (k || "some data");
}

/** Distinct labels in first-seen order. */
export function addLabel(labels: readonly string[], label: string): string[] {
    return labels.includes(label) ? [...labels] : [...labels, label];
}

/** "Couldn't load PPF and gold. Please try again." (Oxford-comma-free list.) */
export function loadFailureMessage(labels: readonly string[]): string {
    const l = labels.filter(Boolean);
    const list = l.length <= 1
        ? (l[0] ?? "some data")
        : `${l.slice(0, -1).join(", ")} and ${l[l.length - 1]}`;
    return `Couldn't load ${list}. Please try again.`;
}
