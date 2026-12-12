// ak-3qom: what the transaction drawer may put in an assistant prompt. The
// prompt is shown as the user's chat bubble (and kept in the chat history),
// so it must honour the page's privacy toggles:
// - "Show account numbers" off → the memo goes out masked (maskAccountIds,
//   memo mode), exactly as the drawer shows it;
// - Amounts (ak-glom review m4): the payload carries the REAL figure so the
//   assistant can act on it; "Hide amounts" masks it where the chat DISPLAYS
//   the bubble (AgentChat shown()). Callers pass the raw formatter.

import {maskAccountIds} from "./maskAccountIds.ts";
import type {TxnDisplay} from "./txnDirection.ts";

const MEMO_MASK = {memo: true, keepFirst4: true} as const;

export interface TxnPromptInput {
    memo: string;
    dir: TxnDisplay | null;
    revealIds: boolean;
    amountsHidden: boolean;
    format: (n: number) => string;
}

export interface TxnPromptParts {
    /** Memo for the prompt, or "no description". */
    memo: string;
    /** "₹1,200.00 debit", "₹500.00 own-account transfer out", "a debit (amount hidden)", "amount unknown". */
    amount: string;
}

function directionWords(dir: TxnDisplay): string {
    return dir.direction === "transfer"
        ? `own-account transfer ${dir.transferSide === "in" ? "in" : "out"}`
        : dir.label.toLowerCase();
}

export function txnPromptParts({memo, dir, revealIds, amountsHidden, format}: TxnPromptInput): TxnPromptParts {
    const trimmed = memo.trim();
    const safeMemo = !trimmed ? "no description" : revealIds ? trimmed : maskAccountIds(trimmed, MEMO_MASK);
    // `amountsHidden` is accepted for call-site compatibility but no longer
    // changes the payload (m4): the display masks it instead.
    void amountsHidden;
    const amount = !dir ? "amount unknown" : `₹${format(dir.magnitude)} ${directionWords(dir)}`;
    return {memo: safeMemo, amount};
}
