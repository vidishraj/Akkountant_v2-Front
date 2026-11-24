import type {MSNListResponse} from "../../utils/interfaces.ts";

// ak-amhf: holdings sort keys + labels (design segmented control:
// Name · P&L · P&L% · Value · Day). Lives outside the components so the
// sort state can sit in MSNHome (beside the "Holdings" heading) while
// MSNList applies it.
export type HoldingsSortKey = "name" | "pnl" | "pnlPct" | "value" | "dayChange";

export const HOLDINGS_SORT_OPTIONS: {key: HoldingsSortKey; label: string}[] = [
    {key: "name", label: "Name"},
    {key: "pnl", label: "P&L"},
    {key: "pnlPct", label: "P&L%"},
    {key: "value", label: "Value"},
    {key: "dayChange", label: "Day"},
];

/** Stable per-row key shared by MSNList and MSNHome (search opens a row by it). */
export const holdingRowKey = (row: MSNListResponse): string => `${row.buyCode}${row.buyID}`;
