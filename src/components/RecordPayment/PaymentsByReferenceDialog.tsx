import React, {useEffect, useRef, useState} from "react";
import {createPortal} from "react-dom";
import useModalA11y from "../../hooks/useModalA11y";
import {fetchPaymentsByReference} from "../../services/freelanceService";
import {displayMoney} from "../../utils/currencySymbol";
import {dayLabel} from "../../utils/freelanceDashboardView";
import {readRefGroup, type RefGroup} from "../../utils/bankReference";
import styles from "./RecordPaymentDialog.module.scss";

/**
 * ak-ehv8 (BE ak-elax): every payment that carries one bank reference, across
 * invoices and customers: the parts of one bank credit. Totals are the BE's
 * (INR = each payment's stored INR, never re-converted); nothing is summed here.
 */
interface Props {
    reference: string;
    onClose: () => void;
}

const PaymentsByReferenceDialog: React.FC<Props> = ({reference, onClose}) => {
    const panelRef = useRef<HTMLDivElement>(null);
    const closeRef = useRef<HTMLButtonElement>(null);
    const [group, setGroup] = useState<RefGroup | null>(null);
    const [state, setState] = useState<"loading" | "ready" | "error">("loading");

    useModalA11y({
        open: true,
        panelRef: panelRef as React.RefObject<HTMLElement>,
        firstFocusableRef: closeRef as React.RefObject<HTMLElement>,
    });
    // Opened over the invoice drawer, whose own Escape (on document) would close
    // it too: take Escape in the capture phase so only this dialog closes.
    useEffect(() => {
        const onKey = (e: KeyboardEvent) => {
            if (e.key !== "Escape") return;
            e.stopPropagation();
            onClose();
        };
        window.addEventListener("keydown", onKey, true);
        return () => window.removeEventListener("keydown", onKey, true);
    }, [onClose]);

    useEffect(() => {
        let live = true;
        setState("loading");
        fetchPaymentsByReference(reference)
            .then((res) => {
                if (!live) return;
                const g = res.status === 200 ? readRefGroup(res.data) : null;
                setGroup(g);
                setState(g ? "ready" : "error");
            })
            .catch(() => live && setState("error"));
        return () => {
            live = false;
        };
    }, [reference]);

    return createPortal(
        <div className={`dialog-backdrop ${styles.backdrop}`} onMouseDown={onClose} role="presentation">
            <div
                ref={panelRef}
                className={`dialog ${styles.panel}`}
                role="dialog"
                aria-modal="true"
                aria-label={`Payments with reference ${reference}`}
                onMouseDown={(e) => e.stopPropagation()}
            >
                <span className={styles.title}>Reference {reference}</span>
                {state === "loading" && <span className={styles.sub} role="status">Loading payments…</span>}
                {state === "error" && <span className={styles.error} role="alert">Couldn't load the payments for this reference.</span>}
                {state === "ready" && group && (
                    group.paymentCount === 0 ? (
                        <span className={styles.sub} role="status">No payments carry this reference.</span>
                    ) : (
                        <>
                            <span className={styles.sub}>
                                {group.paymentCount} payment{group.paymentCount === 1 ? "" : "s"} across {group.invoiceCount} invoice{group.invoiceCount === 1 ? "" : "s"}
                                {group.byCurrency.length > 0 ? ` · ${group.byCurrency.map((c) => displayMoney(c.amount, c.currency)).join(" + ")}` : ""}
                                {group.totalInr !== null && !(group.byCurrency.length === 1 && group.byCurrency[0].currency === "INR")
                                    ? ` · ${displayMoney(group.totalInr, "INR")} as booked`
                                    : ""}
                            </span>
                            <ul className={styles.splitList} aria-label="Payments">
                                {group.payments.map((p) => (
                                    <li key={p.paymentId} className={styles.splitRow}>
                                        <span className={styles.splitMain}>
                                            <span>{p.invoiceNumber}{p.customer ? ` · ${p.customer}` : ""}</span>
                                            <span className={styles.hint}>
                                                {dayLabel(p.receivedDate) ?? "Date unknown"}{p.method ? ` · ${p.method}` : ""}
                                            </span>
                                        </span>
                                        <span className={styles.splitAmount}>
                                            {p.originalAmount !== null && p.originalCurrency
                                                ? displayMoney(p.originalAmount, p.originalCurrency)
                                                : displayMoney(p.inrAmount, "INR")}
                                            {p.originalCurrency && p.originalCurrency !== "INR" && p.inrAmount !== null && (
                                                <span className={styles.hint}>{displayMoney(p.inrAmount, "INR")}</span>
                                            )}
                                        </span>
                                    </li>
                                ))}
                            </ul>
                        </>
                    )
                )}
                <div className={styles.actions}>
                    <button ref={closeRef} type="button" className="btn btn-secondary" onClick={onClose}>Close</button>
                </div>
            </div>
        </div>,
        document.body,
    );
};

export default PaymentsByReferenceDialog;
