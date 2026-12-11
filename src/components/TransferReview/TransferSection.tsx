import React, {useCallback, useEffect, useState} from "react";
import {useMessage} from "../../contexts/MessageContext.tsx";
import {bankName} from "../../utils/bankLabels.ts";
import {formatLedgerDay} from "../../utils/wireDate.ts";
import {maskAccountIds} from "../../utils/maskAccountIds.ts";
import {confirmErrorText, confirmShouldReload, legAmountText} from "../../utils/transferPairs.ts";
import {formatCurrency} from "../WealthDigest/formatters.ts";
import {
    TRANSFER_RELOAD_CODES,
    confirmTransferPair,
    fetchTransferCandidates,
    fetchTransferLinksForRef,
    linkTransferManually,
    rejectTransferPair,
    transferErrorCode,
    transferErrorText,
    unlinkTransferPair,
    type TransferCandidate,
    type TransferLinkForRef,
} from "../../services/transferPairService.ts";
import styles from "./TransferSection.module.scss";

/**
 * ak-bgbh: the transaction drawer's "Transfer" block (ak-2oln).
 *  - linked    → who it pairs with + Unlink (asks first)
 *  - suggested → Confirm / Not a transfer (same as the review screen)
 *  - none      → "Link as transfer…": BE candidates (opposite sign, other
 *                own account, same amount, ±7 days; widen to 31); picking one
 *                ARMS a confirm that shows both legs before anything is saved
 * The drawer mounts this with key={referenceID}, so a late response for a
 * previous transaction can never land on the next one.
 */

const MEMO_MASK = {memo: true, keepFirst4: true} as const;
const LEAVES_IN_OUT = "Both rows leave In/Out — they stop counting as spending and income.";

/** The drawer's own transaction (the leg the user is looking at). */
export interface SelfLeg {
    referenceID: string;
    bank: string;
    date: string;
    amount: number | string;
}

interface Props {
    self: SelfLeg;
    revealIds?: boolean;
    amountsHidden?: boolean;
    /** A link changed: In/Out totals may move — refresh the ledger. */
    onChanged: () => void;
}

const LegLine: React.FC<{label: string; bank: string; date: string; amount: unknown; hidden: boolean}> = (
    {label, bank, date, amount, hidden},
) => (
    <div className={styles.armLeg}>
        <span className={styles.armLabel}>{label}</span>
        <span>{bankName(bank)}</span>
        <span className={styles.armSub}>{formatLedgerDay(date) ?? "—"}</span>
        <span className={styles.armAmount}>{legAmountText(amount, hidden, formatCurrency)}</span>
    </div>
);

const TransferSection: React.FC<Props> = ({self, revealIds = false, amountsHidden = false, onChanged}) => {
    const {setPayload} = useMessage();
    const referenceID = self.referenceID;
    const [link, setLink] = useState<TransferLinkForRef | null>(null);
    const [loaded, setLoaded] = useState(false);
    const [loadError, setLoadError] = useState<string | null>(null);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [armUnlink, setArmUnlink] = useState(false);
    const [picking, setPicking] = useState(false);
    const [days, setDays] = useState(7);
    const [candidates, setCandidates] = useState<TransferCandidate[] | null>(null);
    const [armed, setArmed] = useState<TransferCandidate | null>(null);

    const load = useCallback(async () => {
        setLoaded(false);
        setLoadError(null);
        try {
            const items = await fetchTransferLinksForRef(referenceID);
            setLink(items.find((i) => i.status === "linked" || i.status === "suggested") ?? null);
        } catch (e) {
            // Unknown state: never offer "Link as transfer" on top of it.
            setLink(null);
            setLoadError(transferErrorText(e, "Couldn't check whether this is a transfer."));
        } finally {
            setLoaded(true);
        }
    }, [referenceID]);

    useEffect(() => {
        void load();
    }, [load]);

    const resetPicker = () => {
        setArmUnlink(false);
        setPicking(false);
        setCandidates(null);
        setArmed(null);
    };

    const run = async (fn: () => Promise<unknown>, ok: string, isConfirm = false) => {
        setBusy(true);
        setError(null);
        try {
            await fn();
            setPayload({type: "success", message: ok});
            resetPicker();
            onChanged();
            await load();
        } catch (e) {
            const code = transferErrorCode(e);
            // Confirm adds 409 INVALID_PAIR (card-debit leg) to the reload set.
            const reload = isConfirm ? confirmShouldReload(e) : !!code && TRANSFER_RELOAD_CODES.has(code);
            if (reload) {
                // Already done (repeat submit) or stale: not a failure —
                // say so, then refresh this block and the ledger.
                setPayload({type: "info", message: isConfirm ? confirmErrorText(e) : transferErrorText(e)});
                resetPicker();
                onChanged();
                await load();
            } else {
                setError(transferErrorText(e));
            }
        } finally {
            setBusy(false);
        }
    };

    const findCandidates = async (d: number) => {
        setDays(d);
        setPicking(true);
        setCandidates(null);
        setArmed(null);
        setError(null);
        try {
            setCandidates(await fetchTransferCandidates(referenceID, d));
        } catch (e) {
            setCandidates([]);
            setError(transferErrorText(e, "Couldn't look for matching transactions."));
        }
    };

    if (!loaded) return null;

    const counterpart = link ? `${bankName(link.counterpartyBank)} · ref ${link.counterpartyRef}` : "";
    const memo = (s: string) => (revealIds ? s : maskAccountIds(s, MEMO_MASK)) || "—";

    return (
        <div className={styles.section}>
            <span className={styles.kicker}>Transfer between your accounts</span>

            {loadError && (
                <span className={styles.error} role="alert">
                    {loadError}{" "}
                    <button type="button" className={styles.inlineBtn} onClick={() => void load()}>Retry</button>
                </span>
            )}

            {link?.status === "linked" && (
                <>
                    <span className={styles.line}>
                        <i className="ph ph-arrows-left-right" aria-hidden="true"/>
                        Linked with {counterpart}. Not counted as spending or income.
                    </span>
                    {!armUnlink ? (
                        <button type="button" className={`btn btn-secondary ${styles.smallBtn}`} disabled={busy} onClick={() => setArmUnlink(true)}>
                            Unlink…
                        </button>
                    ) : (
                        <div className={styles.confirmRow}>
                            <span className={styles.hint}>
                                Unlinking counts both transactions as spending and income again, and this pair won't
                                be suggested again.
                            </span>
                            <button type="button" className={`btn btn-ghost ${styles.smallBtn}`} disabled={busy} onClick={() => setArmUnlink(false)}>
                                Keep linked
                            </button>
                            <button
                                type="button"
                                className={`btn btn-primary ${styles.smallBtn}`}
                                disabled={busy}
                                onClick={() => void run(() => unlinkTransferPair(link.id), "Transfer unlinked")}
                            >
                                {busy ? "Unlinking…" : "Unlink"}
                            </button>
                        </div>
                    )}
                </>
            )}

            {link?.status === "suggested" && (
                <>
                    <span className={styles.line}>
                        <i className="ph ph-question" aria-hidden="true"/>
                        Possibly a transfer with {counterpart}, waiting for your review.
                    </span>
                    <span className={styles.hint}>Confirming: {LEAVES_IN_OUT}</span>
                    <div className={styles.confirmRow}>
                        <button
                            type="button"
                            className={`btn btn-secondary ${styles.smallBtn}`}
                            disabled={busy}
                            onClick={() => void run(() => rejectTransferPair(link.id), "Marked as not a transfer")}
                        >
                            Not a transfer
                        </button>
                        <button
                            type="button"
                            className={`btn btn-primary ${styles.smallBtn}`}
                            disabled={busy}
                            onClick={() => void run(() => confirmTransferPair(link.id), "Transfer confirmed", true)}
                        >
                            <i className="ph ph-check" aria-hidden="true"/>Confirm transfer
                        </button>
                    </div>
                </>
            )}

            {!link && !loadError && !picking && (
                <button type="button" className={`btn btn-ghost ${styles.smallBtn} ${styles.start}`} onClick={() => void findCandidates(7)}>
                    <i className="ph ph-link" aria-hidden="true"/>Link as transfer…
                </button>
            )}

            {!link && !loadError && picking && !armed && (
                <div className={styles.picker}>
                    <span className={styles.hint}>
                        Same amount, the other direction, another of your accounts, within {days} days:
                    </span>
                    {candidates === null ? (
                        <span className={styles.hint}>Looking…</span>
                    ) : candidates.length === 0 ? (
                        <span className={styles.hint}>
                            No matching transaction found.
                            {days < 31 && (
                                <>
                                    {" "}
                                    <button type="button" className={styles.inlineBtn} onClick={() => void findCandidates(31)}>
                                        Search 31 days
                                    </button>
                                </>
                            )}
                        </span>
                    ) : (
                        <ul className={styles.candidates}>
                            {candidates.map((c) => (
                                <li key={c.referenceID}>
                                    <button type="button" className={styles.candidate} onClick={() => setArmed(c)}>
                                        <span className={styles.candTop}>
                                            <span>{bankName(c.bank)}</span>
                                            <span>{legAmountText(c.amount, amountsHidden, formatCurrency)}</span>
                                        </span>
                                        <span className={styles.candSub}>
                                            {formatLedgerDay(c.date) ?? "—"}
                                            {typeof c.dayGap === "number" ? ` · ${c.dayGap === 0 ? "same day" : `${c.dayGap}d apart`}` : ""}
                                        </span>
                                        <code className={styles.candMemo}>{memo(c.details)}</code>
                                    </button>
                                </li>
                            ))}
                        </ul>
                    )}
                    <button type="button" className={`btn btn-ghost ${styles.smallBtn}`} onClick={resetPicker}>
                        Cancel
                    </button>
                </div>
            )}

            {!link && armed && (
                // M1: nothing is saved until the user confirms both legs.
                <div className={styles.picker} role="group" aria-label="Confirm link as transfer">
                    <span className={styles.line}>
                        <i className="ph ph-link" aria-hidden="true"/>
                        Link these two as one transfer?
                    </span>
                    <div className={styles.armLegs}>
                        {armed.debitRef === referenceID ? (
                            <>
                                <LegLine label="Money out (this)" bank={self.bank} date={self.date} amount={self.amount} hidden={amountsHidden}/>
                                <LegLine label="Money in" bank={armed.bank} date={armed.date} amount={armed.amount} hidden={amountsHidden}/>
                            </>
                        ) : (
                            <>
                                <LegLine label="Money out" bank={armed.bank} date={armed.date} amount={armed.amount} hidden={amountsHidden}/>
                                <LegLine label="Money in (this)" bank={self.bank} date={self.date} amount={self.amount} hidden={amountsHidden}/>
                            </>
                        )}
                    </div>
                    <span className={styles.hint}>{LEAVES_IN_OUT}</span>
                    <div className={styles.confirmRow}>
                        <button type="button" className={`btn btn-ghost ${styles.smallBtn}`} disabled={busy} onClick={() => setArmed(null)}>
                            Back
                        </button>
                        <button
                            type="button"
                            className={`btn btn-primary ${styles.smallBtn}`}
                            disabled={busy}
                            onClick={() => void run(() => linkTransferManually(armed.debitRef, armed.creditRef), "Linked as a transfer")}
                        >
                            {busy ? "Linking…" : "Link as transfer"}
                        </button>
                    </div>
                </div>
            )}

            {error && <span className={styles.error} role="alert">{error}</span>}
        </div>
    );
};

export default TransferSection;
