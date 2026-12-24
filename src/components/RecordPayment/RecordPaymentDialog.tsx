import React, {useEffect, useRef, useState} from "react";
import {createPortal} from "react-dom";
import useModalA11y from "../../hooks/useModalA11y";
import {useMessage} from "../../contexts/MessageContext";
import {recordInvoicePayment} from "../../services/freelanceService";
import {buildPaymentRequest, paymentOutcome, PaymentDraft} from "../../utils/recordPayment";
import SplitPaymentDialog from "./SplitPaymentDialog";
import styles from "./RecordPaymentDialog.module.scss";

/**
 * ak-0und F35 (design: Freelance.dc.html › dlg pay; contract BE ak-dxh0).
 * Records ONE payment via POST /freelance/invoices/<id>/payments. The server
 * appends it, converts to INR and recomputes the status; nothing is
 * computed here. One nonce per dialog open, reused on retry (idempotent);
 * a 409 NONCE_REUSED mints a fresh one.
 */

export interface PaymentTarget {
    invoiceNumber: string;
    currency?: string;
    /** Pre-fill: the invoice total in its own currency. */
    amount?: number;
    /** ak-ehv8: the invoice's customer; enables "Split one bank credit across invoices". */
    customerId?: string;
    customer?: string;
}

interface Props {
    target: PaymentTarget | null;
    onClose: () => void;
    onRecorded: () => void;
}

const newNonce = (): string =>
    typeof crypto !== "undefined" && "randomUUID" in crypto
        ? crypto.randomUUID()
        : `p-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
const todayLocal = (): string => new Date().toLocaleDateString("en-CA");

const RecordPaymentDialog: React.FC<Props> = ({target, onClose, onRecorded}) => {
    const panelRef = useRef<HTMLDivElement>(null);
    const firstRef = useRef<HTMLSelectElement>(null);
    const {setPayload} = useMessage();
    const [nonce, setNonce] = useState(newNonce);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    // ak-ehv8: the split flow replaces this dialog while open.
    const [splitting, setSplitting] = useState(false);
    const [draft, setDraft] = useState<PaymentDraft>({
        amount: "", currency: "INR", receivedDate: todayLocal(), inrAmount: "", method: "bank_transfer", note: "", bankReference: "",
    });

    const open = target !== null;
    useModalA11y({
        open,
        panelRef: panelRef as React.RefObject<HTMLElement>,
        firstFocusableRef: firstRef as React.RefObject<HTMLElement>,
    });

    // Fresh draft + nonce per open.
    useEffect(() => {
        if (!target) return;
        setNonce(newNonce());
        setError(null);
        setSplitting(false);
        setDraft({
            amount: target.amount && target.amount > 0 ? String(target.amount) : "",
            currency: (target.currency || "INR").toUpperCase(),
            receivedDate: todayLocal(),
            inrAmount: "",
            method: "bank_transfer",
            note: "",
            bankReference: "",
        });
    }, [target]);

    useEffect(() => {
        if (!open) return;
        const onKey = (e: KeyboardEvent) => {
            if (e.key === "Escape" && !busy) onClose();
        };
        document.addEventListener("keydown", onKey);
        return () => document.removeEventListener("keydown", onKey);
    }, [open, busy, onClose]);

    if (!target) return null;
    if (splitting && target.customerId) {
        return (
            <SplitPaymentDialog
                target={{customerId: target.customerId, customer: target.customer, currency: target.currency}}
                onClose={onClose}
                onRecorded={onRecorded}
            />
        );
    }

    const set = (k: keyof PaymentDraft) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) =>
        setDraft((d) => ({...d, [k]: e.target.value}));
    const nonInr = draft.currency.toUpperCase() !== "INR";

    const submit = async () => {
        const built = buildPaymentRequest(draft, nonce, todayLocal());
        if (!built.ok) {
            setError(built.error);
            return;
        }
        setBusy(true);
        setError(null);
        try {
            const res = await recordInvoicePayment(target.invoiceNumber, built.body);
            const out = paymentOutcome(res.status, res.data, target.invoiceNumber);
            if (out.newNonce) setNonce(newNonce());
            if (out.done) {
                setPayload({type: out.tone, message: out.message});
                onRecorded();
                onClose();
            } else {
                setError(out.message);
            }
        } catch {
            setError("Couldn't reach the server. Your entry is kept; try again.");
        } finally {
            setBusy(false);
        }
    };

    return createPortal(
        <div className={`dialog-backdrop ${styles.backdrop}`} onMouseDown={() => !busy && onClose()} role="presentation">
            <div
                ref={panelRef}
                className={`dialog ${styles.panel}`}
                role="dialog"
                aria-modal="true"
                aria-label={`Record payment for ${target.invoiceNumber}`}
                onMouseDown={(e) => e.stopPropagation()}
            >
                <span className={styles.title}>Record payment · {target.invoiceNumber}</span>
                <span className={styles.sub}>
                    The payment is added to the invoice and its status is updated. Match it to a credit in Transactions to close the loop.
                </span>
                <form
                    className={styles.form}
                    onSubmit={(e) => {
                        e.preventDefault();
                        void submit();
                    }}
                >
                    <div className="field">
                        <label htmlFor="rp-method">Payment Method *</label>
                        <select id="rp-method" ref={firstRef} className="input" value={draft.method} onChange={set("method")}>
                            <option value="bank_transfer">Bank Transfer</option>
                            <option value="upi">UPI</option>
                            <option value="cash">Cash</option>
                            <option value="check">Check</option>
                            <option value="paypal">PayPal</option>
                            <option value="credit_card">Credit Card</option>
                            <option value="other">Other</option>
                        </select>
                    </div>
                    <div className={styles.amountRow}>
                        <div className="field">
                            <label htmlFor="rp-amount">Amount received *</label>
                            <input id="rp-amount" className="input" type="number" min={0} step="0.01" inputMode="decimal" value={draft.amount} onChange={set("amount")}/>
                        </div>
                        <div className="field">
                            <label htmlFor="rp-cur">Currency</label>
                            <select id="rp-cur" className="input" value={draft.currency} onChange={set("currency")}>
                                {Array.from(new Set([draft.currency, "INR", "USD", "EUR", "GBP", "AUD"])).map((c) => (
                                    <option key={c} value={c}>{c}</option>
                                ))}
                            </select>
                        </div>
                    </div>
                    {nonInr && (
                        <div className="field">
                            <label htmlFor="rp-inr">INR credited (recommended)</label>
                            <input id="rp-inr" className="input" type="number" min={0} step="0.01" inputMode="decimal" placeholder="What the bank actually credited" value={draft.inrAmount} onChange={set("inrAmount")}/>
                            <span className={styles.hint}>
                                Without it the server converts at today's rate, which is approximate for an earlier date.
                            </span>
                        </div>
                    )}
                    <div className="field">
                        <label htmlFor="rp-date">Payment Date</label>
                        <input id="rp-date" className="input" type="date" max={todayLocal()} value={draft.receivedDate} onChange={set("receivedDate")}/>
                    </div>
                    <div className="field">
                        <label htmlFor="rp-ref">Bank reference</label>
                        <input id="rp-ref" className="input" maxLength={100} value={draft.bankReference ?? ""} onChange={set("bankReference")} placeholder="Optional · UTR / transaction reference" autoCapitalize="characters" spellCheck={false}/>
                        <span className={styles.hint}>Use the same reference on every invoice one bank credit paid, so they can be found together.</span>
                    </div>
                    <div className="field">
                        <label htmlFor="rp-note">Note</label>
                        <input id="rp-note" className="input" maxLength={2000} value={draft.note} onChange={set("note")} placeholder="Optional"/>
                    </div>
                    {target.customerId && (
                        <button type="button" className={styles.linkBtn} onClick={() => setSplitting(true)} disabled={busy}>
                            One credit paid several invoices? Split it across them…
                        </button>
                    )}
                    {error && <span className={styles.error} role="alert">{error}</span>}
                    <div className={styles.actions}>
                        <button type="button" className="btn btn-secondary" onClick={onClose} disabled={busy}>Cancel</button>
                        <button type="submit" className="btn btn-primary" disabled={busy}>
                            <i className={`ph ${busy ? "ph-circle-notch" : "ph-check"}`} aria-hidden/>
                            {busy ? "Recording…" : "Record payment"}
                        </button>
                    </div>
                </form>
            </div>
        </div>,
        document.body,
    );
};

export default RecordPaymentDialog;
