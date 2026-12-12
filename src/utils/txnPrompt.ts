// ak-3qom: what the transaction drawer may put in an assistant prompt. The
// prompt is shown as the user's chat bubble (and kept in the chat history),
// so it must honour the page's privacy toggles:
// - "Show account numbers" off → the memo goes out masked (maskAccountIds,
//   memo mode), exactly as the drawer shows it;
// - "Hide amounts" on → no figure, only the direction (and any amount in
//   the memo masked); the assistant can read the amount from the reference ID.

import {maskAccountIds} from "./maskAccountIds.ts";
import {maskAmountsInText} from "./maskAmounts.ts";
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
    const idSafe = !trimmed ? "" : revealIds ? trimmed : maskAccountIds(trimmed, MEMO_MASK);
    // Review m1: memos can carry a figure ("SALARY NOV ₹85,000") → masked too while amounts are hidden.
    const safeMemo = !idSafe ? "no description" : amountsHidden ? maskAmountsInText(idSafe) : idSafe;
    let amount: string;
    if (!dir) amount = "amount unknown";
    else if (amountsHidden) amount = `${dir.direction === "transfer" ? "an" : "a"} ${directionWords(dir)} (amount hidden; read it from the reference)`;
    else amount = `₹${format(dir.magnitude)} ${directionWords(dir)}`;
    return {memo: safeMemo, amount};
}
