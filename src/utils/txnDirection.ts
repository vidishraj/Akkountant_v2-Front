// ak-gou2: ONE rule for which way a ledger row's money moved.
//
// Data convention (BE mailProcessorTools, bankFormatRules, agent_tools, and
// the reconciliation in_sum/out_sum): a transaction's `amount` is
//   > 0  → DEBIT  (money out)
//   < 0  → CREDIT (money in)
// The ledger, the detail drawer and the Home activity feed had it inverted
// (amount >= 0 / > 0 treated as credit), so money in showed as red "−" and
// money out as green "+". Display only: the stored amounts are right.
//
// Shown as: money in "+₹X" green "Credit" ↙, money out "−₹X" red "Debit" ↗.

export type TxnDirection = "credit" | "debit";

export interface TxnDisplay {
    direction: TxnDirection;
    label: "Credit" | "Debit";
    /** "+" money in, "−" (U+2212) money out, "" for an exact zero. */
    sign: "+" | "−" | "";
    /** |amount|, for the formatter. */
    magnitude: number;
    /** Phosphor arrow: in ↙, out ↗. */
    icon: "ph-arrow-down-left" | "ph-arrow-up-right";
}

/** Ledger amount → number, or null when it isn't a finite number. */
export function ledgerAmount(amount: unknown): number | null {
    if (amount === null || amount === undefined || amount === "") return null;
    const n = typeof amount === "number" ? amount : Number(amount);
    return Number.isFinite(n) ? n : null;
}

/** Credit = money in = NEGATIVE amount. */
export function isCreditAmount(amount: number): boolean {
    return amount < 0;
}

/** How to show a ledger amount, or null when it isn't a number (render "—"). */
export function txnDisplay(amount: unknown): TxnDisplay | null {
    const n = ledgerAmount(amount);
    if (n === null) return null;
    const credit = isCreditAmount(n);
    return {
        direction: credit ? "credit" : "debit",
        label: credit ? "Credit" : "Debit",
        sign: n === 0 ? "" : credit ? "+" : "−",
        magnitude: Math.abs(n),
        icon: credit ? "ph-arrow-down-left" : "ph-arrow-up-right",
    };
}

/** "+₹1,200.00" / "−₹450.00" / "—", with the caller's number formatter. */
export function txnAmountText(amount: unknown, format: (n: number) => string): string {
    const d = txnDisplay(amount);
    return d ? `${d.sign}₹${format(d.magnitude)}` : "—";
}
