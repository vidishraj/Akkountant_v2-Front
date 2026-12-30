import React, {useEffect, useRef, useState} from "react";
import {createPortal} from "react-dom";
import useModalA11y from "../../hooks/useModalA11y";
import {useMessage} from "../../contexts/MessageContext";
import {fetchCustomerById, fetchTdsSuggestion, recordInvoicePayment} from "../../services/freelanceService";
import {
    buildPaymentRequest, paymentOutcome, PaymentDraft, readTdsSuggestion, showsAppliedAmount, suggestionFieldText, tdsGrossPreview,
    tdsSuggestionQuery, tdsSuggestionText, type TdsSuggestion,
} from "../../utils/recordPayment";
import {displayMoney} from "../../utils/currencySymbol";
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
    /** ak-ehv8: the invoice's customer; enables "Split one bank credit across invoices".
     *  ak-kb2h: also prefills the customer's default TDS (INR payments). */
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

const grossPrefill = (t: PaymentTarget | null): string => (t?.amount && t.amount > 0 ? String(t.amount) : "");

/**
 * q2f6 amend: with TDS on, the amount field is what the BANK CREDITED, so the
 * prefilled outstanding (a gross) is cleared rather than silently treated as
 * the credit. The TDS field is then pre-filled by the server's suggestion.
 */
const withTdsOn = (d: PaymentDraft): PaymentDraft => ({...d, tdsOn: true, amount: d.tdsOn ? d.amount : ""});

const SUGGEST_DEBOUNCE_MS = 350;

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
        tdsOn: false, tdsAmount: "", tdsRate: "", tdsSection: "", tdsCertificateRef: "", appliedAmount: "",
    });
    // ak-kb2h: the customer's default TDS, shown as "from the customer's default".
    const [tdsDefaultNote, setTdsDefaultNote] = useState<string | null>(null);
    // q2f6 amend: until the user edits "TDS deducted", it follows the rate's suggestion.
    const [tdsTouched, setTdsTouched] = useState(false);
    const tdsTouchedRef = useRef(false);
    tdsTouchedRef.current = tdsTouched;
    // Review m2: the customer default (fetched async) only fills an untouched draft.
    const draftTouched = useRef(false);
    // q2f6 per-client TDS base: the server's suggestion (computed on the
    // customer's base, before GST by default); the FE never re-derives it.
    const [suggestion, setSuggestion] = useState<TdsSuggestion | null>(null);

    const open = target !== null;
    useModalA11y({
        open,
        panelRef: panelRef as React.RefObject<HTMLElement>,
        firstFocusableRef: firstRef as React.RefObject<HTMLElement>,
        onBack: () => { if (!busy) onClose(); },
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
            tdsOn: false,
            tdsAmount: "",
            tdsRate: "",
            tdsSection: "",
            tdsCertificateRef: "",
            appliedAmount: "",
        });
        setTdsDefaultNote(null);
        setTdsTouched(false);
        draftTouched.current = false;
        // ak-kb2h (BE ak-q2f6): the server never applies the default itself;
        // the FE prefills the rate, which only SUGGESTS an editable TDS amount.
        const cur = (target.currency || "INR").toUpperCase();
        if (!target.customerId || cur !== "INR") return;
        let live = true;
        fetchCustomerById(target.customerId)
            .then((c) => {
                if (!live || draftTouched.current || typeof c?.defaultTdsRate !== "number" || !(c.defaultTdsRate > 0)) return;
                setDraft((d) => withTdsOn({
                    ...d,
                    tdsRate: String(c.defaultTdsRate),
                    tdsSection: c.defaultTdsSection || "",
                }));
                setTdsDefaultNote("Rate prefilled from this customer's default; check the TDS against Form 26AS.");
            })
            .catch(() => undefined); // no default → plain payment, as before
        return () => {
            live = false;
        };
    }, [target]);

    // Fetch the suggestion as the credit / rate change (debounced; the latest
    // request wins). It fills the TDS field only until the user edits it.
    const suggestQuery = target && draft.tdsOn && draft.currency.toUpperCase() === "INR"
        ? tdsSuggestionQuery(draft.amount, draft.tdsRate ?? "")
        : null;
    const suggestKey = suggestQuery ? `${suggestQuery.bankCredit}|${suggestQuery.tdsRate ?? ""}` : "";
    useEffect(() => {
        setSuggestion(null);
        // Review n1: a pre-fill for the old credit/rate is stale the moment the
        // key changes, so an untouched field is cleared (never left showing a
        // figure for different inputs if the new request fails or has none).
        if (!tdsTouchedRef.current) setDraft((d) => (d.tdsAmount ? {...d, tdsAmount: ""} : d));
        if (!target || !suggestKey) return;
        const [bankCredit, rate] = suggestKey.split("|");
        let live = true;
        const timer = window.setTimeout(() => {
            fetchTdsSuggestion(target.invoiceNumber, rate ? {bankCredit, tdsRate: rate} : {bankCredit})
                .then((raw) => {
                    if (!live) return;
                    const sug = readTdsSuggestion(raw);
                    setSuggestion(sug);
                    const text = suggestionFieldText(sug);
                    if (text !== null) setDraft((d) => (d.tdsOn ? {...d, tdsAmount: tdsTouchedRef.current ? d.tdsAmount : text} : d));
                })
                .catch(() => undefined); // no suggestion: the user types the TDS
        }, SUGGEST_DEBOUNCE_MS);
        return () => {
            live = false;
            window.clearTimeout(timer);
        };
    }, [target, suggestKey]);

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
                target={{customerId: target.customerId, customer: target.customer, currency: target.currency,
                    tdsRate: draft.tdsOn && draft.currency.toUpperCase() === "INR" && (draft.tdsRate ?? "").trim() ? draft.tdsRate : undefined}}
                onClose={onClose}
                onRecorded={onRecorded}
            />
        );
    }

    const set = (k: keyof PaymentDraft) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => {
        const v = e.target.value;
        draftTouched.current = true;
        if (k === "tdsAmount") setTdsTouched(true);
        setDraft((d) => {
            const next = {...d, [k]: v};
            // Review m1: TDS is INR-only, so leaving INR switches it off.
            if (k === "currency" && v.toUpperCase() !== "INR") next.tdsOn = false;
            return next;
        });
    };
    const toggleTds = (on: boolean) => {
        draftTouched.current = true;
        setDraft((d) => (on ? withTdsOn(d) : {...d, tdsOn: false, amount: d.amount.trim() ? d.amount : grossPrefill(target)}));
    };
    const nonInr = draft.currency.toUpperCase() !== "INR";
    // ak-zs9p (BE ak-b6v7): the invoice currency (the dialog opens on it).
    const invoiceCurrency = (target?.currency || "INR").toUpperCase();
    const showApplied = showsAppliedAmount(draft.currency, invoiceCurrency);
    const tds = !nonInr && draft.tdsOn === true;
    const amountLabel = tds ? "Credited to bank *" : "Amount received *";
    const gross = tds ? tdsGrossPreview(draft.amount, draft.tdsAmount ?? "") : null;

    const submit = async () => {
        const built = buildPaymentRequest(draft, nonce, todayLocal(), invoiceCurrency);
        if (!built.ok) {
            setError(built.error);
            return;
        }
        setBusy(true);
        setError(null);
        try {
            const res = await recordInvoicePayment(target.invoiceNumber, built.body);
            const out = paymentOutcome(res.status, res.data, target.invoiceNumber, {paymentCurrency: draft.currency, invoiceCurrency});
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
                            <label htmlFor="rp-amount">{amountLabel}</label>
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
                    {showApplied && (
                        <div className="field">
                            <label htmlFor="rp-applied">Settles in {invoiceCurrency} (optional)</label>
                            <input id="rp-applied" className="input" type="number" min={0} step="0.01" inputMode="decimal" placeholder={`What this covers of the ${invoiceCurrency} invoice`} value={draft.appliedAmount ?? ""} onChange={set("appliedAmount")}/>
                            <span className={styles.hint}>
                                Without it the server converts at today's rate, which is approximate for an earlier date.
                            </span>
                        </div>
                    )}
                    {!nonInr && (
                        <div className={styles.tds}>
                            <label className={styles.check}>
                                <input
                                    type="checkbox"
                                    checked={draft.tdsOn === true}
                                    onChange={(e) => toggleTds(e.target.checked)}
                                />
                                TDS deducted by the client
                            </label>
                            {tds && (
                                <>
                                    <div className={styles.tdsRow}>
                                        <div className="field">
                                            <label htmlFor="rp-tds-amt">TDS deducted (₹) *</label>
                                            <input id="rp-tds-amt" className="input" inputMode="decimal" value={draft.tdsAmount} onChange={set("tdsAmount")} placeholder="As on Form 26AS"/>
                                        </div>
                                        <div className="field">
                                            <label htmlFor="rp-tds-rate">Rate (%)</label>
                                            <input id="rp-tds-rate" className="input" inputMode="decimal" value={draft.tdsRate} onChange={set("tdsRate")} placeholder="Optional, e.g. 10"/>
                                        </div>
                                        <div className="field">
                                            <label htmlFor="rp-tds-sec">Section</label>
                                            <input id="rp-tds-sec" className="input" maxLength={10} value={draft.tdsSection} onChange={set("tdsSection")} placeholder="e.g. 194J"/>
                                        </div>
                                    </div>
                                    <div className="field">
                                        <label htmlFor="rp-tds-cert">Form 16A reference</label>
                                        <input id="rp-tds-cert" className="input" maxLength={50} value={draft.tdsCertificateRef} onChange={set("tdsCertificateRef")} placeholder="Optional; can be added later"/>
                                    </div>
                                    <span className={styles.hint}>
                                        {gross !== null
                                            ? `Settles ${displayMoney(gross, "INR")} of the invoice (credited + TDS). `
                                            : "The invoice is settled by what was credited plus the TDS. "}
                                        {tdsSuggestionText(suggestion) ? `${tdsSuggestionText(suggestion)} ` : ""}
                                        A rate only suggests the TDS; enter the amount actually deducted.
                                        {tdsDefaultNote ? ` ${tdsDefaultNote}` : ""}
                                    </span>
                                </>
                            )}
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
