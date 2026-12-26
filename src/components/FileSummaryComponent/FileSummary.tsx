import React from "react";
import {bankMonogram, bankName} from "../../utils/bankLabels.ts";
import {useFileFilterContext} from "../../contexts/FileFilterContext.tsx";
import {useFilterContext} from "../../contexts/FilterContext.tsx";
import styles from "./FileSummary.module.scss";
import {FileDetails} from "../../utils/interfaces.ts";

/**
 * ak-wfur: Statements summary strip per Transactions.dc.html › Statements —
 * Statements count · Transactions count | per-bank chips (mono + count +
 * name). Clear moved to the filter row (design). Counts are unchanged:
 * statements = BE file total, transactions = the ledger's current total.
 */
interface FileSummaryProps {
    files?: FileDetails[];
    /** ak-h28x: false while the ledger total is loading or failed → "—", not 0. */
    transactionsKnown?: boolean;
    /** ak-86w4: false while the statements load is pending or failed → "—", not 0. */
    statementsKnown?: boolean;
}

const FileSummary: React.FC<FileSummaryProps> = ({files, transactionsKnown = true, statementsKnown = true}) => {
    const {state} = useFileFilterContext();
    const {state: filterState} = useFilterContext();
    // ak-86w4: never reduce over a non-array (a malformed response used to crash here).
    const data = statementsKnown ? (Array.isArray(files) ? files : Array.isArray(state.fileDetails) ? state.fileDetails : []) : [];

    const bankCounts = data.reduce((acc: Record<string, number>, file) => {
        const bank = file.bank || "Unknown";
        acc[bank] = (acc[bank] || 0) + 1;
        return acc;
    }, {});

    // fkqi F16: the chips count this page only; the Statements total is
    // across every page. Say so whenever there's more than this page.
    const chipsPageOnly = statementsKnown && state.fileCount > data.length && data.length > 0;

    return (
        <div className={styles.strip}>
            <div className={styles.total}>
                <i className="ph ph-file-text" aria-hidden="true"/>
                <span className={styles.totalText}>
                    <span className={styles.totalValue}>{statementsKnown ? state.fileCount.toLocaleString("en-IN") : "—"}</span>
                    <span className={styles.totalLabel}>Statements</span>
                </span>
            </div>
            <div className={styles.total} title="Rows in the ledger's current view">
                <i className="ph ph-receipt" aria-hidden="true"/>
                <span className={styles.totalText}>
                    <span className={styles.totalValue}>{transactionsKnown ? filterState.transactionCount.toLocaleString("en-IN") : "—"}</span>
                    <span className={styles.totalLabel}>Transactions</span>
                </span>
            </div>
            <span className={styles.divider} aria-hidden="true"/>
            <div className={styles.chips}>
                {chipsPageOnly && <span className={styles.chipsScope}>On this page</span>}
                {Object.entries(bankCounts).map(([bank, count]) => (
                    <span key={bank} className={styles.chip}>
                        <span className={styles.chipMono} aria-hidden="true">{bankMonogram(bank)}</span>
                        <strong className={styles.chipCount}>{count}</strong>
                        <span className={styles.chipName}>{bankName(bank)}</span>
                    </span>
                ))}
            </div>
        </div>
    );
};

export default FileSummary;
