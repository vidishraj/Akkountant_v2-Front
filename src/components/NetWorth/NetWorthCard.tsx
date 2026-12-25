import React, {useEffect, useState} from "react";
import {useNavigate} from "react-router-dom";
import {fetchNetWorth, fetchReviewCounts} from "../../services/netWorthService.ts";
import {onUserSettingsChanged} from "../../services/userSettingsService.ts";
import {netWorthView, NetWorthView, ReviewHubView, reviewItemsView} from "../../utils/netWorthView.ts";
import {formatLedgerDay} from "../../utils/wireDate.ts";
import {formatCurrency, isMoneyMasked} from "../WealthDigest/formatters.ts";
import styles from "./NetWorthCard.module.scss";
import {useAmountsHidden} from "../../contexts/PrivacyContext.tsx";
import type {NetWorthResponse} from "../../utils/interfaces.ts";
import CardLoadState from "../CardLoadState/CardLoadState.tsx";

/**
 * ak-glom (BE ak-lg69): Home "Net worth" card and the review hub.
 * - Net worth = the BE headline (ak-0ziu): accounts + investments, minus
 *   liabilities only when the user's setting says so; shown ONLY when complete; otherwise "—" plus what's missing. The FE adds
 *   nothing up (utils/netWorthView).
 * - Liabilities are an amount owed, listed apart; a card in credit reads
 *   "In credit ₹X" (never "Owed −₹X"), with the card statement date.
 * - Money goes through the shared formatter, so the app-wide Hide amounts
 *   switch masks it; no sign while masked (direction would leak).
 * - No design exists for this card; it follows the Home right-rail card idiom
 *   on Nocturne tokens.
 * - Net worth shows a skeleton until its endpoint answers and "Couldn't load
 *   · Retry" if it fails (ak-alg5 H7); it re-reads on Home's reloadKey.
 */

const money = (v: number | null): string => {
    if (v === null) return "—";
    if (isMoneyMasked()) return `₹${formatCurrency(v)}`;
    return `${v < 0 ? "−" : ""}₹${formatCurrency(Math.abs(v))}`;
};

export const NetWorthCard: React.FC<{reloadKey?: number}> = ({reloadKey = 0}) => {
    // ak-glom (m2): derive the view at render so the Hide amounts switch
    // (no remount) re-labels liabilities neutrally.
    const {amountsHidden} = useAmountsHidden();
    const [raw, setRaw] = useState<NetWorthResponse | null>(null);
    const [phase, setPhase] = useState<"loading" | "ready" | "error">("loading");
    const [attempt, setAttempt] = useState(0);
    const view: NetWorthView | null = netWorthView(raw, {hidden: amountsHidden});

    useEffect(() => {
        let live = true;
        let seq = 0;
        const load = () => {
            const my = ++seq;
            fetchNetWorth()
                .then((res) => {
                    if (live && my === seq) {
                        setRaw(res);
                        setPhase("ready");
                    }
                })
                .catch(() => {
                    // ak-alg5 review n1: a failed refresh keeps the figures already
                    // shown (as Jobs / Visitors do); only a first load fails to the error.
                    if (live && my === seq) setPhase((p) => (p === "ready" ? "ready" : "error"));
                });
        };
        load();
        // ak-0ziu: the headline follows the "Subtract loans and card dues"
        // setting; refetch when the account menu saves it.
        const off = onUserSettingsChanged(load);
        return () => {
            live = false;
            off();
        };
    }, [reloadKey, attempt]);

    if (!view) {
        // A 200 the view can't read is a failed load too.
        return (
            <section className={styles.card} aria-label="Net worth" aria-busy={phase === "loading" || undefined}>
                <h5 className={styles.title}>Net worth</h5>
                <CardLoadState
                    phase={phase === "loading" ? "loading" : "error"}
                    what="net worth"
                    onRetry={() => {
                        setPhase("loading");
                        setAttempt((a) => a + 1);
                    }}
                />
            </section>
        );
    }
    const asOf = view.asOf ? formatLedgerDay(view.asOf) ?? view.asOf : null;

    return (
        <section className={styles.card} aria-label="Net worth">
            <h5 className={styles.title}>Net worth</h5>
            <div className={styles.total}>
                <span className={`${styles.totalValue} ${view.netWorth === null ? styles.unknown : ""}`}>
                    {money(view.netWorth)}
                </span>
                <span className={styles.hint}>
                    {view.netWorth !== null
                        ? `${view.basisText}${asOf ? ` · as of ${asOf}` : ""}`
                        : `${view.basisText} · not shown until every part is known: ${view.missing.join(" · ")}`}
                </span>
            </div>
            <dl className={styles.parts}>
                {view.parts.map((p) => (
                    <div key={p.key} className={styles.part}>
                        <dt>
                            <span className={styles.partLabel}>{p.label}</span>
                            {p.note && <span className={styles.partNote}>{p.note}</span>}
                        </dt>
                        <dd className={p.value === null ? styles.unknown : undefined}>{money(p.value)}</dd>
                    </div>
                ))}
            </dl>
        </section>
    );
};

export const ReviewHub: React.FC = () => {
    const navigate = useNavigate();
    const [data, setData] = useState<ReviewHubView | null>(null);

    useEffect(() => {
        let live = true;
        fetchReviewCounts()
            .then((res) => {
                if (live) setData(reviewItemsView(res));
            })
            .catch(() => {
                if (live) setData(null);
            });
        return () => {
            live = false;
        };
    }, []);

    if (!data) return null;

    return (
        <section className={styles.card} aria-label="To review">
            <div className={styles.head}>
                <h5 className={styles.title}>To review</h5>
                {(data.total > 0 || !data.complete) && (
                    <span className={styles.count} title={data.complete ? undefined : "Some counts couldn't be loaded"}>
                        {data.total}{data.complete ? "" : "+"}
                    </span>
                )}
            </div>
            {data.items.length === 0 ? (
                <span className={styles.hint}>Nothing waiting for you</span>
            ) : (
                <ul className={styles.list}>
                    {data.items.map((i) => {
                        const body = (
                            <>
                                <span className={styles.itemCount}>{i.count ?? "—"}</span>
                                <span className={styles.itemLabel}>
                                    {i.label}{i.count === null ? " · couldn't load" : ""}
                                </span>
                            </>
                        );
                        const href = i.href;
                        return (
                            <li key={i.key}>
                                {/* ak-1bkb: an item with nothing to open (a server-side fix) is plain text. */}
                                {href === null ? (
                                    <span className={`${styles.item} ${styles.itemStatic}`}>{body}</span>
                                ) : (
                                    <a
                                        href={href}
                                        className={styles.item}
                                        onClick={(e) => {
                                            e.preventDefault();
                                            navigate(href);
                                        }}
                                    >
                                        {body}
                                        <i className="ph ph-caret-right" aria-hidden="true"/>
                                    </a>
                                )}
                            </li>
                        );
                    })}
                </ul>
            )}
        </section>
    );
};
