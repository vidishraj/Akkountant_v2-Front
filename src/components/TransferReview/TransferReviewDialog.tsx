import React, {useCallback, useEffect, useRef, useState} from "react";
import useModalA11y from "../../hooks/useModalA11y.ts";
import {useMessage} from "../../contexts/MessageContext.tsx";
import {bankName} from "../../utils/bankLabels.ts";
import {formatLedgerDay} from "../../utils/wireDate.ts";
import {maskAccountIds} from "../../utils/maskAccountIds.ts";
import {txnDisplay} from "../../utils/txnDirection.ts";
import {
    confirmErrorText,
    confirmShouldReload,
    dayGapText,
    evidenceLines,
    legAmountText,
    legSignMismatch,
    tierLabel,
} from "../../utils/transferPairs.ts";
import {formatCurrency} from "../WealthDigest/formatters.ts";
import {
    confirmTransferPair,
    fetchPendingTransferPairs,
    rejectTransferPair,
    TRANSFER_RELOAD_CODES,
    transferErrorCode,
    transferErrorText,
    type TransferLeg,
    type TransferPair,
} from "../../services/transferPairService.ts";
import styles from "./TransferReviewDialog.module.scss";

/**
 * ak-bgbh: review screen for the uncertain own-account transfer pairs
 * (ak-2oln). The Overseer confirms or rejects each suggested pair; nothing
 * changes the In/Out totals until a pair is confirmed (BE: a "suggested"
 * link leaves the sums untouched).
 *
 * Both legs side by side, signed with the gou2 txnDirection rule
 * (amount > 0 money out, < 0 money in). Memos and evidence are masked
 * unless the page-level "Show account numbers" is on.
 */

const PAGE = 50;
const MEMO_MASK = {memo: true, keepFirst4: true} as const;
const CLR_GAIN = "oklch(0.80 0.13 155)";
const CLR_LOSS = "oklch(0.74 0.15 25)";

interface Props {
    open: boolean;
    onClose: () => void;
    /** Ledger totals may change after a confirm — refresh them. */
    onChanged: () => void;
    revealIds?: boolean;
    /** Page "Hide amounts" toggle: amounts render as ₹••••. */
    amountsHidden?: boolean;
}

type RowState = {busy?: "confirm" | "reject"; error?: string};

const Leg: React.FC<{leg: TransferLeg; side: "out" | "in"; reveal: boolean; amountsHidden: boolean}> = (
    {leg, side, reveal, amountsHidden},
) => {
    const dir = txnDisplay(leg.amount);
    const mismatch = legSignMismatch(leg.amount, side);
    return (
        <div className={styles.leg}>
            <span className={styles.legKicker}>
                <i className={`ph ${side === "out" ? "ph-arrow-up-right" : "ph-arrow-down-left"}`} aria-hidden="true"/>
                {side === "out" ? "Money out" : "Money in"}
            </span>
            <span className={styles.legBank}>{bankName(leg.bank)}</span>
            <span
                className={styles.legAmount}
                style={{color: dir && !amountsHidden ? (dir.direction === "credit" ? CLR_GAIN : CLR_LOSS) : undefined}}
            >
                {legAmountText(leg.amount, amountsHidden, formatCurrency)}
            </span>
            <span className={styles.legDate}>{formatLedgerDay(leg.date) ?? "—"}</span>
            <code className={styles.legMemo}>{(reveal ? leg.details : maskAccountIds(leg.details, MEMO_MASK)) || "—"}</code>
            {mismatch && (
                <span className={styles.legWarn}>
                    <i className="ph ph-warning" aria-hidden="true"/>
                    The sign doesn't match {side === "out" ? "money out" : "money in"}. Check before confirming.
                </span>
            )}
        </div>
    );
};

const TransferReviewDialog: React.FC<Props> = ({open, onClose, onChanged, revealIds = false, amountsHidden = false}) => {
    const {setPayload} = useMessage();
    const panelRef = useRef<HTMLDivElement | null>(null);
    useModalA11y({open, panelRef: panelRef as React.RefObject<HTMLElement>, onBack: () => onClose()});

    const [items, setItems] = useState<TransferPair[]>([]);
    const [total, setTotal] = useState(0);
    const [counts, setCounts] = useState<Record<string, number>>({});
    const [loading, setLoading] = useState(false);
    const [loadError, setLoadError] = useState<string | null>(null);
    const [rows, setRows] = useState<Record<number, RowState>>({});
    // Reviewed by the user in this session (auto-linked pairs never count).
    const [done, setDone] = useState({confirmed: 0, rejected: 0});

    const load = useCallback(async (append = false, offset = 0) => {
        setLoading(true);
        setLoadError(null);
        try {
            const res = await fetchPendingTransferPairs(PAGE, offset);
            setItems((prev) => (append ? [...prev, ...res.items.filter((n) => !prev.some((p) => p.id === n.id))] : res.items));
            setTotal(res.total);
            setCounts(res.counts);
        } catch (e) {
            setLoadError(transferErrorText(e, "Couldn't load the transfers to review."));
        } finally {
            setLoading(false);
        }
    }, []);

    useEffect(() => {
        if (!open) return;
        setRows({});
        setDone({confirmed: 0, rejected: 0});
        void load();
    }, [open, load]);

    useEffect(() => {
        if (!open) return;
        const onKey = (e: KeyboardEvent) => {
            if (e.key === "Escape") handleClose();
        };
        document.addEventListener("keydown", onKey);
        return () => document.removeEventListener("keydown", onKey);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [open]);

    const handleClose = () => onClose();

    const decide = async (pair: TransferPair, action: "confirm" | "reject") => {
        setRows((r) => ({...r, [pair.id]: {busy: action}}));
        try {
            if (action === "confirm") await confirmTransferPair(pair.id);
            else await rejectTransferPair(pair.id);
            setItems((list) => list.filter((p) => p.id !== pair.id));
            setTotal((t) => Math.max(0, t - 1));
            // Keep the BE counts in step without a refetch.
            setCounts((c) => ({
                ...c,
                suggested: Math.max(0, (c.suggested ?? 0) - 1),
                ...(action === "confirm"
                    ? {linked: (c.linked ?? 0) + 1}
                    : {rejected: (c.rejected ?? 0) + 1}),
            }));
            // A confirm moves In/Out at once — refresh the ledger now.
            onChanged();
            setDone((d) => (action === "confirm" ? {...d, confirmed: d.confirmed + 1} : {...d, rejected: d.rejected + 1}));
            setRows((r) => {
                const next = {...r};
                delete next[pair.id];
                return next;
            });
        } catch (e) {
            const code = transferErrorCode(e);
            // Confirm adds 409 INVALID_PAIR (card-debit leg) to the reload set.
            const reload = action === "confirm" ? confirmShouldReload(e) : !!code && TRANSFER_RELOAD_CODES.has(code);
            const text = action === "confirm" ? confirmErrorText(e) : transferErrorText(e);
            if (reload) {
                // Already done / stale / never a transfer: say so, then
                // reload the list (and the ledger).
                setPayload({type: "info", message: text});
                onChanged();
                await load();
                return;
            }
            setRows((r) => ({...r, [pair.id]: {error: text}}));
        }
    };

    if (!open) return null;

    const pending = total;
    const linked = counts.linked;
    const rejected = counts.rejected;

    return (
        <div className={styles.backdrop} onMouseDown={handleClose} role="presentation">
            <div
                ref={panelRef}
                className={styles.panel}
                role="dialog"
                aria-modal="true"
                aria-labelledby="bgbh-transfer-title"
                tabIndex={-1}
                onMouseDown={(e) => e.stopPropagation()}
            >
                <div className={styles.header}>
                    <div className={styles.titleBlock}>
                        <span className={styles.title} id="bgbh-transfer-title">
                            <i className="ph ph-arrows-left-right" aria-hidden="true"/>
                            Review transfers between your accounts
                        </span>
                        <span className={styles.sub}>
                            These look like money moved between two of your own accounts. Confirming takes both
                            rows out of In/Out (they stop counting as spending and income); reject if they aren't
                            one transfer.
                        </span>
                    </div>
                    <button type="button" className={`btn btn-icon ${styles.closeBtn}`} onClick={handleClose} aria-label="Close">
                        <i className="ph ph-x" aria-hidden="true"/>
                    </button>
                </div>

                <div className={styles.progress} aria-live="polite">
                    <span><strong>{pending}</strong> to review</span>
                    {typeof linked === "number" && <span title="Includes pairs linked automatically">{linked} linked</span>}
                    {typeof rejected === "number" && <span>{rejected} not transfers</span>}
                    {(done.confirmed > 0 || done.rejected > 0) && (
                        <span className={styles.progressSession}>
                            This session: {done.confirmed} confirmed · {done.rejected} rejected
                        </span>
                    )}
                </div>

                <div className={styles.body}>
                    {loadError ? (
                        <div className={styles.state} role="alert">
                            {loadError}{" "}
                            <button type="button" className="btn btn-ghost" onClick={() => void load()}>Retry</button>
                        </div>
                    ) : loading && items.length === 0 ? (
                        <div className={styles.state}>Loading transfers…</div>
                    ) : items.length === 0 ? (
                        <div className={styles.state}>
                            <i className="ph ph-check-circle" aria-hidden="true"/> Nothing left to review.
                        </div>
                    ) : (
                        <ul className={styles.list}>
                            {items.map((pair) => {
                                const st = rows[pair.id] ?? {};
                                const gap = dayGapText(pair.dayGap);
                                const tier = tierLabel(pair.tier);
                                const ev = evidenceLines(pair.evidence, revealIds);
                                return (
                                    <li key={pair.id} className={styles.card}>
                                        <div className={styles.cardMeta}>
                                            {pair.kind && <span className="tag tag-neutral">{pair.kind}</span>}
                                            {tier && <span className="tag tag-outline">{tier}</span>}
                                            {gap && <span className={styles.gap}>{gap}</span>}
                                        </div>
                                        <div className={styles.legs}>
                                            <Leg leg={pair.debit} side="out" reveal={revealIds} amountsHidden={amountsHidden}/>
                                            <i className={`ph ph-arrow-right ${styles.legsArrow}`} aria-hidden="true"/>
                                            <Leg leg={pair.credit} side="in" reveal={revealIds} amountsHidden={amountsHidden}/>
                                        </div>
                                        {ev.length > 0 && (
                                            <ul className={styles.evidence} aria-label="Why this was suggested">
                                                {ev.map((line, i) => <li key={i}>{line}</li>)}
                                            </ul>
                                        )}
                                        {st.error && <span className={styles.error} role="alert">{st.error}</span>}
                                        <div className={styles.actions}>
                                            <button
                                                type="button"
                                                className={`btn btn-secondary ${styles.smallBtn}`}
                                                disabled={!!st.busy}
                                                onClick={() => void decide(pair, "reject")}
                                            >
                                                {st.busy === "reject" ? "Rejecting…" : "Not a transfer"}
                                            </button>
                                            <button
                                                type="button"
                                                className={`btn btn-primary ${styles.smallBtn}`}
                                                disabled={!!st.busy}
                                                onClick={() => void decide(pair, "confirm")}
                                            >
                                                <i className="ph ph-check" aria-hidden="true"/>
                                                {st.busy === "confirm" ? "Confirming…" : "Confirm transfer"}
                                            </button>
                                        </div>
                                    </li>
                                );
                            })}
                        </ul>
                    )}
                    {!loadError && items.length > 0 && items.length < total && (
                        <button
                            type="button"
                            className={`btn btn-ghost ${styles.more}`}
                            disabled={loading}
                            onClick={() => void load(true, items.length)}
                        >
                            {loading ? "Loading…" : `Show more (${total - items.length} left)`}
                        </button>
                    )}
                </div>
            </div>
        </div>
    );
};

export default TransferReviewDialog;
