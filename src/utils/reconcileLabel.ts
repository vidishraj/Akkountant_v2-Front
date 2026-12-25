import type {ReconciliationIssue} from "./interfaces";

// ak-woby L6: human labels for the BE's discrepancy_type codes
// (models/reconciliationIssue.py RECONCILIATION_DISCREPANCY_TYPES plus
// older aliases). An unknown code is humanized rather than shown raw.
const KNOWN: Record<string, string> = {
    missing_from_statement: "Not in your trade statement",
    missing_in_db: "Not in your trade statement",
    missing_from_kite: "Not found on Kite",
    missing_in_kite: "Not found on Kite",
    qty_mismatch: "Quantity doesn't match",
    quantity_mismatch: "Quantity doesn't match",
    price_mismatch: "Price doesn't match",
};

export function humanizeCode(s: string): string {
    const t = s.replace(/[_-]+/g, " ").trim().toLowerCase();
    return t ? t.charAt(0).toUpperCase() + t.slice(1) : "Needs review";
}

export function discrepancyLabel(code: string | null | undefined): string {
    const k = (code ?? "").trim().toLowerCase();
    return KNOWN[k] ?? humanizeCode(k);
}

/** The trade's symbol from the detail payload, or null when absent. */
export function issueSymbolOrNull(i: ReconciliationIssue): string | null {
    const d = i.discrepancy_detail as Record<string, unknown> | null;
    const sym = d && (d.tradingsymbol ?? d.symbol);
    return typeof sym === "string" && sym ? sym : null;
}
