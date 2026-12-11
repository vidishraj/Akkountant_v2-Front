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
//
// ak-ops3 (BE ak-qzro): an own-account transfer (a BOI sweep to/from the
// sweep deposit, or a linked transfer pair) is neither spend nor income and
// is left out of In/Out. It shows NEUTRAL: "₹X", no sign, no gain/loss
// colour, label "Transfer", icon ⇄. `transferSide` keeps which way it went.

export type TxnDirection = "credit" | "debit" | "transfer";

export interface TxnDisplay {
    direction: TxnDirection;
    label: "Credit" | "Debit" | "Transfer";
    /** "+" money in, "−" (U+2212) money out, "" for an exact zero or a transfer. */
    sign: "+" | "−" | "";
    /** |amount|, for the formatter. */
    magnitude: number;
    /** Phosphor arrow: in ↙, out ↗, own transfer ⇄. */
    icon: "ph-arrow-down-left" | "ph-arrow-up-right" | "ph-arrows-left-right";
    /** Own transfers only: which side of this account the money went. */
    transferSide?: "in" | "out";
}

export interface TxnDisplayOptions {
    /** The row's BE `is_own_transfer` flag (ak-qzro). */
    ownTransfer?: boolean;
}

/**
 * True when the BE marked the row as an own-account transfer. Only an
 * explicit `true` counts: rows from a BE without the field stay credit/debit.
 */
export function isOwnTransfer(row: {is_own_transfer?: unknown} | null | undefined): boolean {
    return row?.is_own_transfer === true;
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
export function txnDisplay(amount: unknown, opts: TxnDisplayOptions = {}): TxnDisplay | null {
    const n = ledgerAmount(amount);
    if (n === null) return null;
    const credit = isCreditAmount(n);
    if (opts.ownTransfer) {
        return {
            direction: "transfer",
            label: "Transfer",
            sign: "",
            magnitude: Math.abs(n),
            icon: "ph-arrows-left-right",
            transferSide: credit ? "in" : "out",
        };
    }
    return {
        direction: credit ? "credit" : "debit",
        label: credit ? "Credit" : "Debit",
        sign: n === 0 ? "" : credit ? "+" : "−",
        magnitude: Math.abs(n),
        icon: credit ? "ph-arrow-down-left" : "ph-arrow-up-right",
    };
}

/** Colour role of a row: credit gain, debit loss, own transfer neutral; null for "—". */
export type TxnTone = "gain" | "loss" | "neutral";
export function txnTone(d: TxnDisplay | null): TxnTone | null {
    if (!d) return null;
    return d.direction === "transfer" ? "neutral" : d.direction === "credit" ? "gain" : "loss";
}
/** Neutral amount colour for own transfers (Nocturne token). */
export const TXN_NEUTRAL_COLOR = "var(--color-neutral-300)";

/** "+₹1,200.00" / "−₹450.00" / "₹5,000.00" (transfer) / "—", with the caller's formatter. */
export function txnAmountText(
    amount: unknown,
    format: (n: number) => string,
    opts: TxnDisplayOptions = {},
): string {
    const d = txnDisplay(amount, opts);
    return d ? `${d.sign}₹${format(d.magnitude)}` : "—";
}
