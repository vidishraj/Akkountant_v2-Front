import {useCallback, useEffect, useRef, useState} from "react";
import {fetchInvoicePayments, undoInvoicePayment} from "../../services/freelanceService";
import {useMessage} from "../../contexts/MessageContext";
import {dayLabel} from "../../utils/freelanceDashboardView";
import {
    balanceText,
    isOverpaid,
    overpaidMayBeFxDrift,
    paymentAmountText,
    readLedgerSummary,
    undoBody,
    undoErrorMessage,
    type LedgerSummary,
} from "../../utils/invoiceLedger";
import ownStyles from "./InvoiceManager.module.scss";

/**
 * ak-eke8 (BE ak-metr): the invoice drawer's payments ledger. Every payment
 * on the invoice with its FX detail ("≈" when converted at a later day's
 * rate), the balance in the server's balance currency, an overpaid state,
 * "Record payment…" and a per-payment Undo (two-step, sends the outstanding
 * shown so a stale screen can't undo against a moved balance).
 */
interface Props {
    invoiceNumber: string;
    /** Bump to reload (e.g. after Record payment). */
    refreshKey: number;
    /** Opens the existing Record payment dialog; hidden when absent. */
    onRecord?: () => void;
    /** A payment was undone: the caller refreshes invoices/status. */
    onChanged: () => void;
}

const errorCode = (data: unknown): string | null => {
    const c = (data as {error_code?: unknown} | null)?.error_code;
    return typeof c === "string" ? c : null;
};

const InvoicePaymentsLedger = ({invoiceNumber, refreshKey, onRecord, onChanged}: Props) => {
    const {setPayload} = useMessage();
    const [summary, setSummary] = useState<LedgerSummary | null>(null);
    const [state, setState] = useState<"loading" | "ready" | "error">("loading");
    const [loadError, setLoadError] = useState<string>("");
    const [armedId, setArmedId] = useState<string | null>(null);
    const [undoingId, setUndoingId] = useState<string | null>(null);
    const seq = useRef(0);
    // Review m5: synchronous re-entrancy guard (state updates are async, so a
    // fast double click could start two undos before undoingId is set).
    const undoingRef = useRef(false);

    const load = useCallback(async () => {
        const my = ++seq.current;
        setState("loading");
        try {
            const res = await fetchInvoicePayments(invoiceNumber);
            if (my !== seq.current) return; // a newer load (or another invoice) won
            const s = res.status === 200 ? readLedgerSummary(res.data) : null;
            if (s) {
                setSummary(s);
                setState("ready");
            } else {
                setSummary(null);
                setLoadError(errorCode(res.data) === "AMBIGUOUS_INVOICE"
                    ? "More than one invoice has this number, so its payments can't be shown."
                    : "Payments couldn't be loaded.");
                setState("error");
            }
        } catch {
            if (my !== seq.current) return;
            setSummary(null);
            setLoadError("Payments couldn't be loaded.");
            setState("error");
        }
    }, [invoiceNumber]);

    useEffect(() => {
        setArmedId(null);
        void load();
    }, [load, refreshKey]);

    const undo = async (paymentId: string) => {
        if (!summary || undoingRef.current) return;
        const body = undoBody(summary);
        if (!body) return; // paid unknown: Undo isn't offered (no guard to send)
        undoingRef.current = true;
        setUndoingId(paymentId);
        try {
            const res = await undoInvoicePayment(summary.invoiceId, paymentId, body);
            const next = readLedgerSummary((res.data as {summary?: unknown} | null)?.summary ?? res.data);
            if (res.status === 200) {
                if (next) setSummary(next);
                else void load();
                setPayload({type: "success", message: "Payment undone. The invoice status was recalculated."});
                onChanged();
            } else {
                const code = errorCode(res.data);
                // STALE_BALANCE carries the current summary: show it as-is.
                if (next) setSummary(next);
                else if (code === "PAYMENT_NOT_FOUND") void load();
                setPayload({type: "error", message: undoErrorMessage(code)});
                if (code === "PAYMENT_NOT_FOUND") onChanged();
            }
        } catch {
            setPayload({type: "error", message: undoErrorMessage(null)});
        } finally {
            undoingRef.current = false;
            setUndoingId(null);
            setArmedId(null);
        }
    };

    return (
        <section className={ownStyles.drawerSection} aria-busy={state === "loading" || undefined}>
            <div className={ownStyles.ledgerHead}>
                <span className={ownStyles.drawerSectionTitle}>Payments</span>
                {onRecord && summary?.status !== "paid" && (
                    <button type="button" className={`btn btn-ghost ${ownStyles.btn125}`} onClick={onRecord}>
                        <i className="ph ph-plus-circle" aria-hidden="true"/> Record payment…
                    </button>
                )}
            </div>

            {state === "loading" && !summary && <p className={ownStyles.ledgerMuted}>Loading payments…</p>}
            {state === "error" && (
                <p className={ownStyles.ledgerMuted} role="status">
                    {loadError}{" "}
                    <button type="button" className={ownStyles.linkBtn} onClick={() => void load()}>Retry</button>
                </p>
            )}

            {summary && (
                <>
                    <dl className={ownStyles.drawerDL}>
                        <dt>Paid</dt>
                        <dd>{balanceText(summary, summary.paid)}</dd>
                        {isOverpaid(summary) ? (
                            <>
                                <dt>Overpaid by</dt>
                                <dd className={ownStyles.ledgerOverpaid}>
                                    <i className="ph ph-warning" aria-hidden="true"/> {balanceText(summary, summary.overpaidBy, true)}
                                    {overpaidMayBeFxDrift(summary) && (
                                        <span className={ownStyles.paymentFxDetail}>
                                            Small enough that it may be exchange-rate drift, not a real overpayment.
                                        </span>
                                    )}
                                </dd>
                            </>
                        ) : (
                            <>
                                <dt>Outstanding</dt>
                                <dd className={summary.outstanding ? ownStyles.balanceDue : undefined}>
                                    {balanceText(summary, summary.outstanding, true)}
                                </dd>
                            </>
                        )}
                    </dl>
                    {summary.balanceApproximate && (
                        <p className={ownStyles.ledgerMuted}>
                            Shown in INR: a payment was in another currency or recorded before exchange rates were kept. The balance (≈) uses today's rate; Paid is what was booked.
                        </p>
                    )}

                    {summary.payments.length === 0 ? (
                        <p className={ownStyles.ledgerMuted}>No payments recorded yet.</p>
                    ) : (
                        <ul className={ownStyles.ledgerList}>
                            {summary.payments.map((p) => (
                                <li key={p.id} className={ownStyles.ledgerRow}>
                                    <div className={ownStyles.ledgerMain}>
                                        <span className={ownStyles.ledgerAmount}>{paymentAmountText(p)}</span>
                                        <span className={ownStyles.ledgerMeta}>
                                            {dayLabel(p.receivedDate) ?? "Date unknown"}
                                            {p.method ? ` · ${p.method}` : ""}
                                            {p.notes ? ` · ${p.notes}` : ""}
                                        </span>
                                    </div>
                                    {armedId === p.id ? (
                                        <span className={ownStyles.ledgerConfirm}>
                                            <button
                                                type="button"
                                                className={`btn btn-secondary ${ownStyles.btn125}`}
                                                onClick={() => void undo(p.id)}
                                                disabled={undoingId !== null}
                                            >
                                                {undoingId === p.id ? "Undoing…" : "Confirm undo"}
                                            </button>
                                            <button type="button" className={`btn btn-ghost ${ownStyles.btn125}`} onClick={() => setArmedId(null)}>
                                                Keep
                                            </button>
                                        </span>
                                    ) : (
                                        <button
                                            type="button"
                                            className={`btn btn-ghost ${ownStyles.btn125}`}
                                            onClick={() => setArmedId(p.id)}
                                            disabled={undoingId !== null || undoBody(summary) === null}
                                            title={undoBody(summary) === null ? "Undo needs the paid amount, which isn't known right now" : undefined}
                                            aria-label={`Undo payment of ${paymentAmountText(p)} received ${dayLabel(p.receivedDate) ?? ""}`}
                                        >
                                            Undo
                                        </button>
                                    )}
                                </li>
                            ))}
                        </ul>
                    )}
                </>
            )}
        </section>
    );
};

export default InvoicePaymentsLedger;
