import React, {useEffect, useState} from "react";
import {fetchAccountBalances} from "../../services/transactionService.ts";
import {accountStatusText, amountView, groupAccounts, GroupedAccounts, isApproxRow, isConvertedForex, isExcluded, newerUnverifiedText} from "../../utils/accountGroups.ts";
import {bankName} from "../../utils/bankLabels.ts";
import {formatLedgerDay} from "../../utils/wireDate.ts";
import {formatCurrency} from "../WealthDigest/formatters.ts";
import type {AccountBalance} from "../../utils/interfaces.ts";
import styles from "./AccountsCard.module.scss";
import {splitAccountLabel} from "../../utils/accountLabel.ts";
import CardLoadState from "../CardLoadState/CardLoadState.tsx";

/**
 * ak-ops3 (BE ak-qzro GET /accountBalances): the real balance per account.
 * The Overseer's ask is to see the BOI balance as savings + the sweep
 * deposits parked under it, so a deposit is grouped under its savings
 * account with a group subtotal.
 *
 * - The headline is the BE's total_balance, verbatim, only when complete
 *   (with the BE's shared as_of): if any account has no balance, it shows "—" with
 *   "N of M accounts known", never a partial sum as the balance (review M1).
 *   Same rule for Total owed.
 * - The only FE sum is a group subtotal, done in paise in
 *   utils/accountGroups: "as of <day>" when every member shares one as_of,
 *   else "—" with why (unknown balance / dates differ; review m1).
 * - Liabilities (cards, loans) are listed apart and never netted in.
 * - A deposit whose latest check against the printed Term Deposit closing
 *   failed gets a warning badge; the card header shows one too.
 * - A missing balance is "—", never ₹0.
 * - No design exists for this card (2026-11-24 export has none); it follows
 *   the Transactions side-card idiom on Nocturne tokens.
 * - A skeleton until the endpoint answers, "Couldn't load · Retry" if it fails
 *   (ak-alg5 H7); it re-reads on Home's reloadKey.
 */

type Phase = "loading" | "ready" | "unavailable";

const KIND_LABEL: Record<string, string> = {
    savings: "Savings",
    current: "Current",
    deposit: "Sweep deposit",
    credit_card: "Card",
    loan: "Loan",
    brokerage: "Brokerage",
};

const accountName = (a: AccountBalance): string =>
    a.label?.trim() || (a.institution ? bankName(a.institution) : "") || "Account";

const kindLabel = (kind: string | null): string =>
    !kind ? "" : KIND_LABEL[kind] ?? kind.replace(/_/g, " ").replace(/^\w/, (c) => c.toUpperCase());

// ak-r4p7 (BE ak-lbze2): "never used", the BE reason for an unknown balance,
// or the as-of wording (card: the statement's total due). Hidden amounts
// also drop the forex native amount.
const asOfText = (a: AccountBalance, hidden: boolean): string => accountStatusText(a, formatLedgerDay, hidden);

interface Props {
    /** Mask amounts (Home's hide-amounts toggle). */
    hidden?: boolean;
    /** Extra class for the outer card (placement spacing). */
    className?: string;
    /** Bump to re-read the balances (Home's reload after an Assistant write). */
    reloadKey?: number;
}

const MASK = "••••";

const AccountsCard: React.FC<Props> = ({hidden = false, className, reloadKey = 0}) => {
    const [phase, setPhase] = useState<Phase>("loading");
    const [data, setData] = useState<GroupedAccounts | null>(null);
    const [attempt, setAttempt] = useState(0);

    useEffect(() => {
        let live = true;
        fetchAccountBalances()
            .then((res) => {
                if (!live) return;
                setData(groupAccounts(res));
                setPhase("ready");
            })
            .catch(() => {
                if (!live) return;
                // ak-alg5 review n1: a failed refresh keeps the balances already shown.
                setPhase((p) => (p === "ready" ? "ready" : "unavailable"));
            });
        return () => {
            live = false;
        };
    }, [reloadKey, attempt]);

    if (phase !== "ready" || !data) {
        return (
            <section className={`${styles.card} ${className ?? ""}`} aria-label="Accounts" aria-busy={phase === "loading" || undefined}>
                <div className={styles.head}>
                    <h5 className={styles.title}>Accounts</h5>
                </div>
                <CardLoadState
                    phase={phase === "loading" ? "loading" : "error"}
                    what="account balances"
                    onRetry={() => {
                        setPhase("loading");
                        setAttempt((a) => a + 1);
                    }}
                />
            </section>
        );
    }

    const money = (v: number | null): string => (hidden ? MASK : v === null ? "—" : `₹${formatCurrency(v)}`);
    // ak-r4p7: liabilities are amounts OWED (below zero reads "₹X in credit");
    // a converted forex balance is "≈" (today's rate).
    const rowMoney = (v: number | null, liability: boolean, approx = false): string => {
        const m = amountView(v, liability, approx);
        return hidden ? MASK : m.value === null ? "—" : `${m.prefix}₹${formatCurrency(m.value)}${m.suffix}`;
    };
    const owedMoney = (v: number | null): string => rowMoney(v, true);
    const accountCount = data.total.count;
    const partial = (t: {complete: boolean; known: number; count: number}): string =>
        t.complete ? "" : ` · ${t.known} of ${t.count} known, so no total`;

    const row = (a: AccountBalance, child = false) => {
        const failed = a.check?.ok === false;
        const verified = a.check?.ok === true;
        const sub = [kindLabel(a.kind), asOfText(a, hidden)].filter(Boolean).join(" · ");
        // ak-kcfd: a newer statement the BE didn't use because it isn't verified.
        const newer = newerUnverifiedText(a, formatLedgerDay);
        return (
            <li key={a.account_id} className={`${styles.row} ${child ? styles.rowChild : ""}`}>
                <span className={styles.rowMain}>
                    <span className={styles.rowName}>
                        {child && <i className="ph ph-arrow-elbow-down-right" aria-hidden="true"/>}
                        {/* ak-woby (yr1w H2): the mask never gets ellipsized away. */}
                        {(() => {
                            const parts = splitAccountLabel(accountName(a));
                            return (
                                <>
                                    <span className={styles.rowNameText} title={accountName(a)}>{parts.name}</span>
                                    {parts.mask && <span className={styles.nameMask}>{parts.mask}</span>}
                                    {parts.tail && <span className={styles.rowNameText}>{parts.tail}</span>}
                                </>
                            );
                        })()}
                        {failed && (
                            <span
                                className={styles.warnBadge}
                                title={a.check
                                    ? `Doesn't match the printed Term Deposit closing for ${formatLedgerDay(a.check.period_end) ?? a.check.period_end}`
                                    + (a.check.printed_closing !== null && !hidden ? ` (₹${formatCurrency(a.check.printed_closing)})` : "")
                                    : undefined}
                            >
                                <i className="ph ph-warning" aria-hidden="true"/> Check
                            </span>
                        )}
                        {verified && (
                            <i
                                className={`ph ph-seal-check ${styles.okIcon}`}
                                title={`Matches the printed Term Deposit closing (${formatLedgerDay(a.check!.period_end) ?? a.check!.period_end})`}
                                aria-label="Matches statement"
                            />
                        )}
                    </span>
                    {sub && <span className={styles.rowSub}>{sub}</span>}
                    {newer && (
                        <span className={`${styles.rowSub} ${styles.rowNote}`}>
                            <i className="ph ph-hourglass-medium" aria-hidden="true"/> {newer}
                        </span>
                    )}
                </span>
                <span
                    className={`${styles.rowAmt} ${a.balance === null ? styles.unknown : ""}`}
                    title={isExcluded(a) ? "Not counted in the totals" : isConvertedForex(a) && a.fx_rate_source ? `Converted at today's rate (${a.fx_rate_source})` : undefined}
                >
                    {rowMoney(a.balance, a.is_liability, isApproxRow(a))}
                </span>
            </li>
        );
    };

    return (
        <section className={`${styles.card} ${className ?? ""}`} aria-label="Accounts">
            <div className={styles.head}>
                <h5 className={styles.title}>Accounts</h5>
                {data.mismatches.length > 0 && (
                    <span className={styles.warnBadge} role="note" title="A deposit balance doesn't match its statement">
                        <i className="ph ph-warning" aria-hidden="true"/>
                        {data.mismatches.length === 1 ? "1 to check" : `${data.mismatches.length} to check`}
                    </span>
                )}
            </div>

            {data.total.count === 0 && data.owed.count === 0 ? (
                <span className={styles.hint}>No accounts yet · they appear after a statement import</span>
            ) : (
                <>
                    <div className={styles.total}>
                        <span className={`${styles.totalValue} ${data.total.complete ? "" : styles.unknown}`}>
                            {money(data.total.value)}
                        </span>
                        <span className={styles.hint}>
                            Total balance
                            {data.total.asOf && ` · as of ${formatLedgerDay(data.total.asOf) ?? data.total.asOf}`}
                            {data.total.complete && !data.total.asOf && data.total.count > 1 && " · dates vary"}
                            {` · ${accountCount} ${accountCount === 1 ? "account" : "accounts"}`}
                            {partial(data.total)}
                            {data.liabilities.length > 0 ? " · liabilities not netted" : ""}
                        </span>
                    </div>

                    <ul className={styles.list}>
                        {data.assets.map((g) => (
                            <React.Fragment key={g.account.account_id}>
                                {row(g.account)}
                                {g.children.map((c) => row(c, true))}
                                {g.children.length > 0 && (
                                    <li className={styles.subtotal}>
                                        <span>
                                            {accountName(g.account)} incl. deposits
                                            {g.subtotalAsOf && ` · as of ${formatLedgerDay(g.subtotalAsOf) ?? g.subtotalAsOf}`}
                                            {g.subtotalIssue === "dates_differ" && " · dates differ, not added"}
                                            {g.subtotalIssue === "unknown_balance" && " · a balance is unknown"}
                                        </span>
                                        <span className={`${styles.rowAmt} ${g.subtotal === null ? styles.unknown : ""}`}>
                                            {money(g.subtotal)}
                                        </span>
                                    </li>
                                )}
                            </React.Fragment>
                        ))}
                    </ul>

                    {data.liabilities.length > 0 && (
                        <>
                            <span className={styles.sectionLabel}>Liabilities · not netted in</span>
                            <ul className={styles.list}>
                                {data.liabilities.map((a) => row(a))}
                            </ul>
                            <div className={styles.subtotal}>
                                <span>Total owed{partial(data.owed)}</span>
                                <span className={`${styles.rowAmt} ${data.owed.complete ? "" : styles.unknown}`}>
                                    {owedMoney(data.owed.value)}
                                </span>
                            </div>
                        </>
                    )}
                </>
            )}
        </section>
    );
};

export default AccountsCard;
