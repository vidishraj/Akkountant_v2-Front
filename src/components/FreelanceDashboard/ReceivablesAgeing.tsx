import {useEffect, useState} from "react";
import {fetchReceivablesAgeing} from "../../services/freelanceService";
import {displayMoney} from "../../utils/currencySymbol"; // ak-glom: masked while Hide amounts is on
import {AGEING_LABEL, ageingApprox, ageingTotalText, bucketNativeText, readAgeing, type Ageing} from "../../utils/invoiceLedger";
import {dayLabel} from "../../utils/freelanceDashboardView";
import ownStyles from "./FreelanceDashboard.module.scss";

/**
 * ak-eke8 (BE ak-metr): receivables ageing, unpaid invoices by days past due
 * (not due / 1-30 / 31-60 / 61-90 / 90+). Native amounts per currency are
 * exact; the INR figures are "≈" (today's rate, same conversion as Unpaid
 * Value); a bucket whose rate is missing shows "—", and an incomplete total
 * is shown as "≥ ≈ ₹X" (the known part).
 */
const ReceivablesAgeing = ({refreshKey = 0}: {refreshKey?: number}) => {
    const [data, setData] = useState<Ageing | null>(null);
    const [state, setState] = useState<"loading" | "ready" | "error">("loading");

    useEffect(() => {
        let live = true;
        setState("loading");
        fetchReceivablesAgeing()
            .then((raw) => {
                if (!live) return;
                const a = readAgeing(raw);
                setData(a);
                setState(a ? "ready" : "error");
            })
            .catch(() => {
                if (live) setState("error");
            });
        return () => {
            live = false;
        };
    }, [refreshKey]);

    const anyOpen = data ? data.buckets.some((b) => b.count > 0) : false;
    const pastDue = data ? data.buckets.filter((b) => b.bucket !== "not_due").reduce((s, b) => s + b.count, 0) : 0;

    return (
        <div className={ownStyles.sideCard}>
            <span className={ownStyles.sideTitle}>Receivables ageing</span>
            {state === "loading" && <span className={ownStyles.sideEmpty}>Loading…</span>}
            {state === "error" && <span className={ownStyles.sideEmpty}>Ageing couldn't be loaded.</span>}
            {state === "ready" && data && !anyOpen && <span className={ownStyles.sideEmpty}>Nothing outstanding.</span>}
            {state === "ready" && data && anyOpen && (
                <>
                    <div className={ownStyles.ageTotal}>
                        <span className={ownStyles.ageTotalValue}>{ageingTotalText(data)}</span>
                        <span className={ownStyles.curCount}>
                            {/* Review m6: by due date (incl. part-paid), not the "overdue" status count. */}
                            outstanding · {pastDue} past their due date{data.asOf ? ` · as of ${dayLabel(data.asOf) ?? data.asOf}` : ""}
                        </span>
                    </div>
                    <table className={ownStyles.ageTable}>
                        <caption className={ownStyles.srOnly}>Unpaid invoices by days past due</caption>
                        <thead>
                            <tr>
                                <th scope="col">Age</th>
                                <th scope="col" className={ownStyles.right}>Invoices</th>
                                <th scope="col" className={ownStyles.right}>Outstanding</th>
                            </tr>
                        </thead>
                        <tbody>
                            {data.buckets.map((b) => (
                                <tr key={b.bucket} className={b.bucket === "over_90" && b.count > 0 ? ownStyles.ageOld : undefined}>
                                    <th scope="row">{AGEING_LABEL[b.bucket]}</th>
                                    <td className={ownStyles.right}>{b.count}</td>
                                    <td className={ownStyles.right} title={bucketNativeText(b)}>
                                        {b.count === 0 ? "—" : b.outstandingInr === null ? "—" : `${ageingApprox(data)}${displayMoney(b.outstandingInr, "INR")}`}
                                        {b.count > 0 && <span className={ownStyles.ageNative}>{bucketNativeText(b)}</span>}
                                    </td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                    {data.customers.length > 0 && (
                        <div className={ownStyles.ageCustomers}>
                            <span className={ownStyles.curCount}>Oldest by client</span>
                            {[...data.customers]
                                .sort((a, b) => (b.oldestDaysPastDue ?? -1) - (a.oldestDaysPastDue ?? -1))
                                .slice(0, 3)
                                .map((c) => (
                                    <div key={c.customer} className={ownStyles.curRow}>
                                        <span className={ownStyles.clientName}>{c.customer}</span>
                                        <span className={ownStyles.curCount}>
                                            {c.oldestDaysPastDue !== null && c.oldestDaysPastDue > 0 ? `${c.oldestDaysPastDue} d` : "not due"}
                                            {" · "}{c.outstandingInr === null ? "—" : `${ageingApprox(data)}${displayMoney(c.outstandingInr, "INR")}`}
                                        </span>
                                    </div>
                                ))}
                        </div>
                    )}
                </>
            )}
        </div>
    );
};

export default ReceivablesAgeing;
