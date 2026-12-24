import {useEffect, useState} from "react";
import {fetchFySummary} from "../../services/freelanceService";
import {displayMoney} from "../../utils/currencySymbol"; // masked while Hide amounts is on
import {FY_INVOICED_ROWS, FY_RECEIVED_ROWS, readFyIncome, type FyIncome} from "../../utils/fyIncome";
import ownStyles from "./FreelanceDashboard.module.scss";

/**
 * ak-kb2h: this FY's income for the CA. Gross received (what settles
 * invoices) / TDS deducted (claimable) / credited to bank, and the GST split.
 * Figures come from the BE as-is; a missing one reads "—".
 */
const FyIncomeCard = ({refreshKey = 0}: {refreshKey?: number}) => {
    const [data, setData] = useState<FyIncome | null>(null);
    const [state, setState] = useState<"loading" | "ready" | "error">("loading");

    useEffect(() => {
        let live = true;
        setState("loading");
        fetchFySummary()
            .then((raw) => {
                if (!live) return;
                const d = readFyIncome(raw);
                setData(d);
                setState(d ? "ready" : "error");
            })
            .catch(() => {
                if (live) setState("error");
            });
        return () => {
            live = false;
        };
    }, [refreshKey]);

    const approx = data?.approximate ? "≈" : "";
    const rows = (list: typeof FY_RECEIVED_ROWS, d: FyIncome) =>
        list.map(([label, key]) => {
            const v = d[key] as number | null;
            return (
                <tr key={key}>
                    <th scope="row">{label}</th>
                    <td className={ownStyles.right}>{v === null ? "—" : `${approx}${displayMoney(v, "INR")}`}</td>
                </tr>
            );
        });

    return (
        <div className={ownStyles.sideCard}>
            <span className={ownStyles.sideTitle}>{data ? `${data.label} income` : "FY income"}</span>
            {state === "loading" && <span className={ownStyles.sideEmpty}>Loading…</span>}
            {state === "error" && <span className={ownStyles.sideEmpty}>FY income couldn't be loaded.</span>}
            {state === "ready" && data && (
                <>
                    <table className={ownStyles.ageTable}>
                        <caption className={ownStyles.srOnly}>Received this FY, by payment date</caption>
                        <tbody>{rows(FY_RECEIVED_ROWS, data)}</tbody>
                    </table>
                    <span className={ownStyles.curCount}>Invoiced this FY (by issue date)</span>
                    <table className={ownStyles.ageTable}>
                        <caption className={ownStyles.srOnly}>Invoiced this FY, by issue date</caption>
                        <tbody>{rows(FY_INVOICED_ROWS, data)}</tbody>
                    </table>
                </>
            )}
        </div>
    );
};

export default FyIncomeCard;
