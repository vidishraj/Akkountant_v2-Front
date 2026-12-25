import React, {useEffect, useRef, useState} from "react";
import {createPortal} from "react-dom";
import useModalA11y from "../../hooks/useModalA11y";
import {useMessage} from "../../contexts/MessageContext";
import {fetchCustomerById, fetchPaymentsByReference, fetchSplitSuggestion, recordInvoicePayment} from "../../services/freelanceService";
import {parseTdsRate, splitLineRequest, sumMoneyTexts} from "../../utils/recordPayment";
import {displayMoney} from "../../utils/currencySymbol";
import {dayLabel} from "../../utils/freelanceDashboardView";
import {
    clearLineNonces,
    keptTotal,
    lineNonce,
    lineResult,
    linesToRecord,
    readBankRefInput,
    readRefGroup,
    readSplitSuggestion,
    skipReasonText,
    type LineResult,
    type NonceStore,
    type RefGroup,
    type SplitSuggestion,
} from "../../utils/bankReference";
import styles from "./RecordPaymentDialog.module.scss";

/**
 * ak-ehv8 (BE ak-elax): record ONE bank credit across a customer's open
 * invoices. The server suggests an oldest-due-first split (read-only); the
 * user ticks the lines to keep, and each kept line is recorded as its own
 * payment with the same bank reference. One nonce per line, kept in
 * sessionStorage, so retrying the batch (even after a reload) replays the
 * lines already recorded instead of recording them twice. No sum check:
 * unticked lines simply stay unrecorded.
 *
 * ak-kb2h (q2f6, absorbs ak-xnqc): for an INR credit with a TDS rate (the
 * Record payment dialog's, else the customer's default; editable, blank = a
 * plain split) the server's split leaves room for TDS on the customer's base
 * and pre-fills each line's TDS. Each TDS figure is editable and is what gets
 * stored: the line is recorded as {bankCredit, tdsAmount, tdsRate}.
 */

export interface SplitTarget {
    customerId: string;
    customer?: string;
    currency?: string;
    /** ak-kb2h: the Record payment dialog's TDS rate, when TDS was on there. */
    tdsRate?: string;
}

interface Props {
    target: SplitTarget;
    onClose: () => void;
    onRecorded: () => void;
}

const newNonce = (): string =>
    typeof crypto !== "undefined" && "randomUUID" in crypto
        ? crypto.randomUUID()
        : `p-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
const todayLocal = (): string => new Date().toLocaleDateString("en-CA");
const sessionStore = (): NonceStore | null => {
    try {
        return typeof sessionStorage !== "undefined" ? sessionStorage : null;
    } catch {
        return null;
    }
};

const RESULT_TEXT: Record<LineResult, string> = {
    recorded: "Recorded",
    already: "Already recorded",
    conflict: "Something different was already recorded here",
    failed: "Not recorded",
};

const SplitPaymentDialog: React.FC<Props> = ({target, onClose, onRecorded}) => {
    const panelRef = useRef<HTMLDivElement>(null);
    const firstRef = useRef<HTMLInputElement>(null);
    const {setPayload} = useMessage();
    const [step, setStep] = useState<"form" | "review">("form");
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [amount, setAmount] = useState("");
    const [currency, setCurrency] = useState((target.currency || "INR").toUpperCase());
    const [receivedDate, setReceivedDate] = useState(todayLocal());
    const [method, setMethod] = useState("bank_transfer");
    const [bankRef, setBankRef] = useState("");
    const [note, setNote] = useState("");
    const [plan, setPlan] = useState<SplitSuggestion | null>(null);
    const [kept, setKept] = useState<Set<string>>(new Set());
    const [results, setResults] = useState<Record<string, LineResult>>({});
    // Payments that already carry this reference (a re-opened, part-recorded credit).
    const [existing, setExisting] = useState<RefGroup | null>(null);
    const [tdsRate, setTdsRate] = useState(target.tdsRate ?? "");
    const rateTouched = useRef(!!target.tdsRate);
    // Per-line TDS as typed (pre-filled from the plan's suggestedTds).
    const [lineTds, setLineTds] = useState<Record<string, string>>({});

    // The customer's default rate pre-fills the (editable) rate for an INR credit.
    useEffect(() => {
        if (rateTouched.current) return;
        let live = true;
        fetchCustomerById(target.customerId)
            .then((c) => {
                if (live && !rateTouched.current && typeof c?.defaultTdsRate === "number" && c.defaultTdsRate > 0) setTdsRate(String(c.defaultTdsRate));
            })
            .catch(() => undefined);
        return () => {
            live = false;
        };
    }, [target.customerId]);

    useModalA11y({
        open: true,
        panelRef: panelRef as React.RefObject<HTMLElement>,
        firstFocusableRef: firstRef as React.RefObject<HTMLElement>,
    });
    useEffect(() => {
        const onKey = (e: KeyboardEvent) => {
            if (e.key === "Escape" && !busy) onClose();
        };
        document.addEventListener("keydown", onKey);
        return () => document.removeEventListener("keydown", onKey);
    }, [busy, onClose]);

    const suggest = async () => {
        const n = Number(amount);
        if (!amount.trim() || !Number.isFinite(n) || n <= 0) return setError("Enter the amount the bank credited");
        if (!/^\d+(\.\d{1,2})?$/.test(amount.trim())) return setError("Use at most 2 decimals");
        const ref = readBankRefInput(bankRef);
        if (!ref.ok) return setError(ref.error);
        // The reference is what ties the split payments together (and lets a
        // retry replay safely), so it is required here.
        if (ref.value === null) return setError("Enter the bank reference of the credit (UTR or similar)");
        if (!/^\d{4}-\d{2}-\d{2}$/.test(receivedDate) || receivedDate > todayLocal()) return setError("Pick the date it was received (not in the future)");
        let rate: string | undefined;
        if (currency === "INR" && tdsRate.trim()) {
            const r = parseTdsRate(tdsRate);
            if (!r.ok) return setError(r.error);
            rate = String(r.value);
        }
        setBusy(true);
        setError(null);
        try {
            const [res, prior] = await Promise.all([
                fetchSplitSuggestion(target.customerId, n, currency, rate),
                fetchPaymentsByReference(ref.value).catch(() => null),
            ]);
            const group = prior && prior.status === 200 ? readRefGroup(prior.data) : null;
            setExisting(group && group.paymentCount > 0 ? group : null);
            const s = res.status === 200 ? readSplitSuggestion(res.data) : null;
            if (!s) {
                const code = (res.data as {error_code?: unknown} | null)?.error_code;
                const msg = (res.data as {error?: unknown} | null)?.error;
                setError(code === "CUSTOMER_NOT_FOUND"
                    ? "This customer wasn't found."
                    : code === "VALIDATION" && typeof msg === "string" ? msg : "Couldn't get a split suggestion. Please try again.");
                return;
            }
            setPlan(s);
            setLineTds(Object.fromEntries(s.allocations.filter((l) => l.suggestedTds > 0).map((l) => [l.invoiceId, l.suggestedTds.toFixed(2)])));
            setKept(new Set(s.allocations.filter((l) => l.suggested > 0).map((l) => l.invoiceId)));
            setResults({});
            setStep("review");
        } catch {
            setError("Couldn't reach the server. Try again.");
        } finally {
            setBusy(false);
        }
    };

    const record = async () => {
        if (!plan) return;
        const ref = readBankRefInput(bankRef);
        if (!ref.ok || ref.value === null) return;
        // Only lines not yet recorded (a retry skips what already went through).
        const todo = linesToRecord(plan.allocations, kept).filter((l) => !["recorded", "already"].includes(results[l.invoiceId] ?? ""));
        if (todo.length === 0) return;
        const ctx = {currency: plan.currency, receivedDate, method, note, bankReference: ref.value, tdsRate: plan.tdsRate};
        // Validate every line before sending any, so a bad TDS can't leave a half-recorded batch.
        for (const line of todo) {
            const v = splitLineRequest(line, ctx, lineTds[line.invoiceId] ?? "", "validate-only", todayLocal());
            if (!v.ok) return setError(`${line.invoiceNumber}: ${v.error}`);
        }
        setBusy(true);
        setError(null);
        const next: Record<string, LineResult> = {...results};
        let stop = false;
        for (const line of todo) {
            if (stop) break;
            const nonce = lineNonce(sessionStore(), ref.value, line.invoiceId, newNonce);
            try {
                const built = splitLineRequest(line, ctx, lineTds[line.invoiceId] ?? "", nonce, todayLocal());
                if (!built.ok) throw new Error(built.error);
                const res = await recordInvoicePayment(line.invoiceId, built.body);
                next[line.invoiceId] = lineResult(res.status, res.data);
            } catch {
                next[line.invoiceId] = "failed";
            }
            // A conflict means the batch's state isn't what this screen thinks: stop and refresh.
            if (next[line.invoiceId] === "conflict") stop = true;
            setResults({...next});
        }
        setBusy(false);
        const all = linesToRecord(plan.allocations, kept);
        const done = all.filter((l) => next[l.invoiceId] === "recorded" || next[l.invoiceId] === "already").length;
        if (done === all.length) {
            clearLineNonces(sessionStore(), ref.value);
            setPayload({type: "success", message: `Recorded ${done} payment${done === 1 ? "" : "s"} with reference ${ref.value}.`});
            onRecorded();
            onClose();
            return;
        }
        if (done > 0) onRecorded();
        setError(stop
            ? `Part of the credit with reference ${ref.value} was already recorded with different details, so the rest was not sent. Close this and check the invoice's payments before recording more.`
            : `${done} of ${all.length} recorded. The rest can be retried safely: lines already recorded are not recorded again.`);
    };

    const toggle = (invoiceId: string) =>
        setKept((prev) => {
            const nextSet = new Set(prev);
            if (nextSet.has(invoiceId)) nextSet.delete(invoiceId);
            else nextSet.add(invoiceId);
            return nextSet;
        });

    const started = Object.keys(results).length > 0;
    const toRecord = plan ? linesToRecord(plan.allocations, kept) : [];
    const recordingTotal = plan ? keptTotal(plan.allocations, kept) : 0;
    const tdsPlan = !!plan && plan.tdsRate !== null && plan.currency === "INR";
    const recordingTds = tdsPlan ? sumMoneyTexts(toRecord.map((l) => lineTds[l.invoiceId] ?? "")) : null;

    return createPortal(
        <div className={`dialog-backdrop ${styles.backdrop}`} onMouseDown={() => !busy && onClose()} role="presentation">
            <div
                ref={panelRef}
                className={`dialog ${styles.panel}`}
                role="dialog"
                aria-modal="true"
                aria-label="Split one bank credit across invoices"
                onMouseDown={(e) => e.stopPropagation()}
            >
                <span className={styles.title}>Split a bank credit{target.customer ? ` · ${target.customer}` : ""}</span>
                <span className={styles.sub}>
                    One credit that pays several invoices. The suggestion settles the oldest due invoice first; untick any line you don't want to record.
                </span>

                {step === "form" ? (
                    <form
                        className={styles.form}
                        onSubmit={(e) => {
                            e.preventDefault();
                            void suggest();
                        }}
                    >
                        <div className={styles.amountRow}>
                            <div className="field">
                                <label htmlFor="sp-amount">Amount credited *</label>
                                <input id="sp-amount" ref={firstRef} className="input" type="number" min={0} step="0.01" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)}/>
                            </div>
                            <div className="field">
                                <label htmlFor="sp-cur">Currency</label>
                                <select id="sp-cur" className="input" value={currency} onChange={(e) => setCurrency(e.target.value)}>
                                    {Array.from(new Set([currency, "INR", "USD", "EUR", "GBP", "AUD"])).map((c) => (
                                        <option key={c} value={c}>{c}</option>
                                    ))}
                                </select>
                            </div>
                        </div>
                        <div className="field">
                            <label htmlFor="sp-ref">Bank reference *</label>
                            <input id="sp-ref" className="input" maxLength={100} value={bankRef} onChange={(e) => setBankRef(e.target.value)} placeholder="UTR / transaction reference" autoCapitalize="characters" spellCheck={false}/>
                            <span className={styles.hint}>Every payment in the split carries it, so they can be found together later.</span>
                        </div>
                        <div className="field">
                            <label htmlFor="sp-date">Payment Date</label>
                            <input id="sp-date" className="input" type="date" max={todayLocal()} value={receivedDate} onChange={(e) => setReceivedDate(e.target.value)}/>
                        </div>
                        <div className="field">
                            <label htmlFor="sp-method">Payment Method</label>
                            <select id="sp-method" className="input" value={method} onChange={(e) => setMethod(e.target.value)}>
                                <option value="bank_transfer">Bank Transfer</option>
                                <option value="upi">UPI</option>
                                <option value="check">Check</option>
                                <option value="paypal">PayPal</option>
                                <option value="other">Other</option>
                            </select>
                        </div>
                        <div className="field">
                            <label htmlFor="sp-note">Note</label>
                            <input id="sp-note" className="input" maxLength={2000} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Optional, added to each payment"/>
                        </div>
                        {currency === "INR" && (
                            <div className="field">
                                <label htmlFor="sp-tds-rate">TDS rate (%)</label>
                                <input
                                    id="sp-tds-rate"
                                    className="input"
                                    inputMode="decimal"
                                    value={tdsRate}
                                    onChange={(e) => {
                                        rateTouched.current = true;
                                        setTdsRate(e.target.value);
                                    }}
                                    placeholder="Blank if no TDS was deducted"
                                />
                                <span className={styles.hint}>
                                    With a rate, each invoice's TDS is suggested on the client's TDS base; you can edit each one before recording.
                                </span>
                            </div>
                        )}
                        {currency !== "INR" && (
                            <span className={styles.hint}>
                                The server converts each line to INR at the day's rate. Record lines separately if you need the exact INR the bank credited for each.
                            </span>
                        )}
                        {error && <span className={styles.error} role="alert">{error}</span>}
                        <div className={styles.actions}>
                            <button type="button" className="btn btn-secondary" onClick={onClose} disabled={busy}>Cancel</button>
                            <button type="submit" className="btn btn-primary" disabled={busy}>
                                <i className={`ph ${busy ? "ph-circle-notch" : "ph-list-numbers"}`} aria-hidden/>
                                {busy ? "Working…" : "Suggest split"}
                            </button>
                        </div>
                    </form>
                ) : plan && (
                    <div className={styles.form}>
                        {plan.allocations.length === 0 ? (
                            <span className={styles.sub} role="status">
                                No open {plan.currency} invoices for this customer to split across.
                            </span>
                        ) : (
                            <ul className={styles.splitList} aria-label="Suggested split">
                                {plan.allocations.map((l) => {
                                    const res = results[l.invoiceId];
                                    const settled = res === "recorded" || res === "already";
                                    return (
                                        <li key={l.invoiceId} className={styles.splitRow}>
                                            <label className={styles.splitCheck}>
                                                <input
                                                    type="checkbox"
                                                    checked={kept.has(l.invoiceId) && l.suggested > 0}
                                                    disabled={busy || l.suggested <= 0 || settled || started}
                                                    onChange={() => toggle(l.invoiceId)}
                                                />
                                                <span className={styles.splitMain}>
                                                    <span>{l.invoiceNumber}</span>
                                                    <span className={styles.hint}>
                                                        {l.dueDate ? `due ${dayLabel(l.dueDate) ?? l.dueDate}` : "no due date"}
                                                        {" · outstanding "}{displayMoney(l.outstanding, plan.currency)}
                                                    </span>
                                                </span>
                                            </label>
                                            <span className={styles.splitAmount}>
                                                {l.suggested > 0 ? displayMoney(l.suggested, plan.currency) : "—"}
                                                {tdsPlan && l.suggested > 0 && kept.has(l.invoiceId) && (
                                                    <label className={styles.splitTds}>
                                                        <span>+ TDS ₹</span>
                                                        <input
                                                            id={`sp-tds-${l.invoiceId}`}
                                                            className="input"
                                                            inputMode="decimal"
                                                            aria-label={`TDS deducted on ${l.invoiceNumber}`}
                                                            value={lineTds[l.invoiceId] ?? ""}
                                                            placeholder="0"
                                                            disabled={busy || settled || started}
                                                            onChange={(e) => setLineTds((prev) => ({...prev, [l.invoiceId]: e.target.value}))}
                                                        />
                                                    </label>
                                                )}
                                                {res && <span className={res === "failed" || res === "conflict" ? styles.error : styles.hint}>{RESULT_TEXT[res]}</span>}
                                            </span>
                                        </li>
                                    );
                                })}
                            </ul>
                        )}
                        {existing && (
                            <span className={styles.error} role="note">
                                {existing.paymentCount} payment{existing.paymentCount === 1 ? "" : "s"} already carry this reference
                                {" ("}{existing.payments.map((p) => p.invoiceNumber).join(", ")}{")"}. If this credit was recorded before, don't record it again.
                            </span>
                        )}
                        {plan.skipped.length > 0 && (
                            <span className={styles.hint}>
                                Not included: {plan.skipped.map((s) => `${s.invoiceNumber} (${skipReasonText(s.reason)})`).join("; ")}.
                            </span>
                        )}
                        <span className={styles.sub} role="status">
                            Recording {displayMoney(recordingTotal, plan.currency)} of {displayMoney(plan.amount, plan.currency)}
                            {tdsPlan ? ` credited${recordingTds !== null && recordingTds > 0 ? ` + ${displayMoney(recordingTds, "INR")} TDS at ${plan.tdsRate}% (${plan.tdsBase === "gross" ? "incl. GST" : "before GST"})` : ""}` : ""}
                            {plan.unallocated > 0 ? ` · ${displayMoney(plan.unallocated, plan.currency)} doesn't fit any open invoice and stays unrecorded` : ""}.
                        </span>
                        {error && <span className={styles.error} role="alert">{error}</span>}
                        <div className={styles.actions}>
                            <button type="button" className="btn btn-secondary" onClick={() => (started ? onClose() : setStep("form"))} disabled={busy}>
                                {started ? "Close" : "Back"}
                            </button>
                            <button type="button" className="btn btn-primary" onClick={() => void record()} disabled={busy || toRecord.length === 0 || Object.values(results).includes("conflict")}>
                                <i className={`ph ${busy ? "ph-circle-notch" : "ph-check"}`} aria-hidden/>
                                {busy ? "Recording…" : started ? "Retry the rest" : `Record ${toRecord.length} payment${toRecord.length === 1 ? "" : "s"}`}
                            </button>
                        </div>
                    </div>
                )}
            </div>
        </div>,
        document.body,
    );
};

export default SplitPaymentDialog;
