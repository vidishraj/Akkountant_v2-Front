import {useEffect, useMemo, useState} from "react";
import DestructiveConfirmDialog from "../DestructiveConfirmDialog/DestructiveConfirmDialog.tsx";
import {deleteAllSpecFor} from "../../utils/assetDelete.ts";
import InvestmentEmails from "../InvestmentEmails/InvestmentEmails.tsx";
import DepositModal from "../DepositsComponent.tsx";
import RatesModal from "../RatesModal.tsx";
import {useMSNContext} from "../../contexts/MSNContext.tsx";
import {fetchRates} from "../../services/investmentService.ts";
import {useMessage} from "../../contexts/MessageContext.tsx";
import {useAgentChatBridge} from "../../contexts/AgentChatBridgeContext.tsx";
import AssetDetailShell, {type AssetAction, type HeroMetric} from "../AssetDetail/AssetDetailShell.tsx";
import {formatCurrency} from "../WealthDigest/formatters.ts";
import {formatDateString} from "../../utils/util.tsx";
import type {EPGResponse} from "../../utils/interfaces.ts";
import style from "./EPGHome.module.scss";

/**
 * FE-5 (ak-20zo) Investment detail — EPG variants (EPF / PPF / Gold).
 *
 * Replaces the pre-FE-5 EPGHome stack with a Nocturne-native page
 * parameterized by asset type, not forked. Routes mapped by
 * `InvestmentDetail.tsx` from `/investments/:asset` → `state.selectedCard.*`.
 *
 * Hero + metrics inlined — the legacy `MSNSummary.tsx` is NO LONGER
 * imported here (per FE-5 bead instruction). With MSNHome also stopping
 * its MSNSummary consumption in FE-4, MSNSummary has no remaining
 * importers after this bead merges and can be formally retired in the
 * post-chain P3 orphan-cleanup bead.
 *
 * §23 rule #3 — day_change_known gate: EPG assets have no intraday day
 * change by definition (contributions/accrual, not market-priced ticks),
 * so this page explicitly OMITS the Today line from the hero. Matches
 * FE-4's `deriveMsnHero` EPG-exclusion decision.
 *
 * Cross-cutting:
 * - §2 accounting correctness: hero sums BE-emitted `net`/`netProfit`/
 *   `unAccountedProfit` fields directly. CAGR is a FE-local derivation
 *   from `(1 + total_return) ^ (1/years) - 1` using deposits[0].date as
 *   the anchor — mirrors the pre-FE-5 math byte-for-byte.
 * - §6 INR formatting: shared `formatCurrency` + tabular-nums.
 * - §4 PII containment: no raw receipt / email bodies here.
 * - Delete-all affordance: pre-FE-5 wired the ConfirmationDialog but had
 *   NO trigger button (brief 01 pain point). This bead adds the trash
 *   button to the top strip, same shape as FE-4's MSNHome.
 */

const CLR_GAIN = "oklch(0.80 0.13 155)";
const CLR_LOSS = "oklch(0.74 0.15 25)";

type AssetKey = "epf" | "ppf" | "gold";

interface EpgListRow {
    date: string;
    description?: string;
    amount: number;
    interest: number;
    quantity?: number;
    goldType?: string;
}

// Design `ADD` prompts — handed to the Investment Assistant, which asks for
// confirmation before writing anything. EPF has no add flow in the design.
const ADD_PROMPT: Partial<Record<AssetKey, {label: string; prompt: string}>> = {
    ppf: {label: "Add deposit", prompt: "I want to add a new PPF deposit."},
    gold: {label: "Add purchase", prompt: "I want to add a new Gold purchase."},
};

const ASSET_LABELS: Record<AssetKey, string> = {
    epf: "EPF",
    ppf: "PPF",
    gold: "Gold",
};

function getAccountAge(deposits: {date: string}[]): string {
    if (!deposits || deposits.length === 0) return "—";
    const firstDate = new Date(deposits[0].date);
    if (Number.isNaN(firstDate.getTime())) return "—";
    const now = new Date();
    const diffMs = now.getTime() - firstDate.getTime();
    const totalMonths = Math.floor(diffMs / (30.44 * 24 * 60 * 60 * 1000));
    const years = Math.floor(totalMonths / 12);
    const months = totalMonths % 12;
    return years > 0 ? `${years}y ${months}m` : `${months}m`;
}

/**
 * Hero derivation — mirrors the pre-FE-5 MSNSummary EPG branches
 * byte-for-byte so numbers stay stable under reviewer scrutiny.
 *
 * - EPF  : net=net; invested=net-netProfit; current=net; CAGR on account age.
 * - Gold : net=net; invested=net-netProfit; current=net; non-annualized % if age<1yr,
 *          CAGR otherwise (same as pre-FE-5).
 * - PPF  : net=net; invested=net-(netProfit-unaccounted); current=net+unaccounted;
 *          CAGR on account age using `current`.
 */
function deriveHero(
    assetKey: AssetKey,
    summary: EPGResponse | undefined,
): {
    currentValue: number;
    invested: number;
    profit: number;
    changePercent: number;
    hasData: boolean;
} {
    if (!summary) return {currentValue: 0, invested: 0, profit: 0, changePercent: 0, hasData: false};
    const net = Number(summary.net) || 0;
    const netProfit = Number(summary.netProfit) || 0;
    const deposits = summary.deposits || [];

    if (assetKey === "epf") {
        const invested = net - netProfit;
        const currentValue = net;
        let changePercent = 0;
        if (invested > 0 && deposits.length > 0) {
            const firstDate = new Date(deposits[0].date);
            const years = (Date.now() - firstDate.getTime()) / (365.25 * 24 * 60 * 60 * 1000);
            if (years >= 1) {
                changePercent = (Math.pow(currentValue / invested, 1 / years) - 1) * 100;
            } else if (years > 0) {
                changePercent = (netProfit / invested) * 100;
            }
        }
        return {currentValue, invested, profit: netProfit, changePercent, hasData: net !== 0};
    }

    if (assetKey === "gold") {
        const invested = net - netProfit;
        const currentValue = net;
        const changePercent = invested !== 0 ? (netProfit / invested) * 100 : 0;
        return {currentValue, invested, profit: netProfit, changePercent, hasData: net !== 0};
    }

    // PPF
    const unaccounted = Number(summary.unAccountedProfit || 0);
    const invested = net - (netProfit - unaccounted);
    const currentValue = net + unaccounted;
    let changePercent = 0;
    if (invested > 0 && deposits.length > 0) {
        const firstDate = new Date(deposits[0].date);
        const years = (Date.now() - firstDate.getTime()) / (365.25 * 24 * 60 * 60 * 1000);
        if (years >= 1) {
            changePercent = (Math.pow(currentValue / invested, 1 / years) - 1) * 100;
        } else if (years > 0) {
            changePercent = (netProfit / invested) * 100;
        }
    }
    return {currentValue, invested, profit: netProfit, changePercent, hasData: net !== 0};
}

type EpgTileInfo =
    | {type: "interest"; depositCount: number; accountAge: string; pendingInterest: number; totalInterest: number}
    | {type: "gold"; purchaseCount: number; totalWeight: number; typeCounts: Record<string, number>}
    | null;

/** ak-hbsr: metric tiles under the hero (design: sentence-case labels). */
function buildTiles(m: EpgTileInfo): {label: string; value: string; tone?: "positive" | "negative"}[] {
    if (!m) return [];
    if (m.type === "interest") {
        return [
            {label: "Deposits", value: String(m.depositCount)},
            {label: "Account age", value: m.accountAge},
            {
                label: "Pending interest",
                value: `₹${formatCurrency(m.pendingInterest)}`,
                tone: m.pendingInterest >= 0 ? "positive" : "negative",
            },
            {
                label: "Total interest",
                value: `₹${formatCurrency(m.totalInterest)}`,
                tone: m.totalInterest >= 0 ? "positive" : "negative",
            },
        ];
    }
    return [
        {label: "Purchases", value: String(m.purchaseCount)},
        {label: "Total weight", value: `${m.totalWeight.toFixed(2)}g`},
        ...Object.entries(m.typeCounts).map(([type, count]) => ({label: `${type} gold`, value: String(count)})),
    ];
}

const EPGHome = () => {
    const {state, fetchAndSetUserSecurities, deleteComplete, getServiceType, AllInfoForEpf} = useMSNContext();
    const {setPayload} = useMessage();
    const {setCommand} = useAgentChatBridge();

    const [depositsOpen, setDepositsOpen] = useState(false);
    const [ratesOpen, setRatesOpen] = useState(false);
    const [ratesData, setRatesData] = useState<any[]>([]);
    const [deleteConfirmation, setDeleteConfirmation] = useState(false);
    const [view, setView] = useState<"deposits" | "emails">("deposits");

    const assetKey: AssetKey = state.selectedCard.ppf
        ? "ppf"
        : state.selectedCard.epf
            ? "epf"
            : "gold";
    const isPPF = assetKey === "ppf";
    const isEPF = assetKey === "epf";
    const isGold = assetKey === "gold";
    const label = ASSET_LABELS[assetKey];

    const summary = state.summaries[assetKey] as EPGResponse | undefined;

    const listState: EpgListRow[] = useMemo(() => {
        const transactions = summary?.transactions || [];
        return transactions.map((item: any) => ({
            date: item.date,
            amount: item.amount,
            interest: item.interest,
            description: isEPF || isGold ? item.description : undefined,
            quantity: isGold ? item.quant : undefined,
            goldType: isGold ? item.goldType : undefined,
        }));
    }, [summary, isEPF, isGold]);

    const hero = useMemo(() => deriveHero(assetKey, summary), [assetKey, summary]);

    useEffect(() => {
        fetchAndSetUserSecurities();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    // Reset tab when switching between EPG assets.
    useEffect(() => {
        setView("deposits");
    }, [assetKey]);

    const metricsInfo: EpgTileInfo = useMemo(() => {
        if (!summary) return null;
        const netProfit = Number(summary.netProfit) || 0;
        const deposits = summary.deposits || [];
        const transactions = summary.transactions || [];

        if (isPPF || isEPF) {
            const unaccounted = Number(summary.unAccountedProfit) || 0;
            return {
                type: "interest" as const,
                depositCount: deposits.length,
                accountAge: getAccountAge(deposits),
                pendingInterest: unaccounted,
                totalInterest: netProfit,
            };
        }
        // Gold
        const totalWeight = transactions.reduce(
            (sum, t: any) => sum + Number(t.quant || 0),
            0,
        );
        const typeCounts: Record<string, number> = {};
        transactions.forEach((t: any) => {
            const key = `${t.goldType || "?"}K`;
            typeCounts[key] = (typeCounts[key] || 0) + 1;
        });
        return {
            type: "gold" as const,
            purchaseCount: deposits.length,
            totalWeight,
            typeCounts,
        };
    }, [summary, isEPF, isPPF]);


    // ak-k9d8: the dialog word and the delete target come from this ONE spec.
    const deleteSpec = deleteAllSpecFor(assetKey);
    const handleDeleteAll = () => {
        setDeleteConfirmation(false);
        deleteComplete(deleteSpec);
    };

    const openRates = () => {
        fetchRates(getServiceType())
            .then((response) => {
                setRatesData(response.data.data);
                setRatesOpen(true);
            })
            .catch(() => {
                setPayload({
                    type: "error",
                    message: "Error while fetching rates. Please try later",
                });
            });
    };

    const emailCategory =
        isEPF ? "epf_passbook" : isGold ? "gold_receipt" : "investment_confirmation";

    if (!summary) return <div className={style.empty}/>;

    const toneOf = (v: number) => (v > 0 ? "positive" : v < 0 ? "negative" : undefined) as
        | "positive"
        | "negative"
        | undefined;

    // Hero metrics — design: Invested · Change · CAGR (EPF/PPF) | Return (Gold).
    // §23 rule #3: EPG has no intraday day change, so no Today metric.
    const metrics: HeroMetric[] = [
        {label: "Invested", value: `₹${formatCurrency(hero.invested)}`},
        {
            label: "Change",
            value: `${hero.profit >= 0 ? "+" : "−"}₹${formatCurrency(Math.abs(hero.profit))}`,
            tone: toneOf(hero.profit),
        },
        {
            label: isGold ? "Return" : "CAGR",
            value: `${hero.changePercent >= 0 ? "+" : "−"}${Math.abs(hero.changePercent).toFixed(2)}%`,
            tone: toneOf(hero.changePercent),
        },
    ];

    // Action row (design order). Upload (EPF passbook) is omitted until
    // ak-qjdw wires it; PPF keeps the Deposits list button until ak-tvmj
    // folds the real deposits into the Deposits table.
    const actions: AssetAction[] = [
        {
            key: "refresh",
            icon: "ph-arrow-clockwise",
            label: "",
            title: `Refresh ${label} — re-fetch deposits and totals`,
            onClick: () => void AllInfoForEpf(getServiceType(), true),
        },
        {
            key: "rates",
            icon: "ph-percent",
            label: "Rates",
            title: `Show the ${label} rate table`,
            onClick: openRates,
        },
    ];
    if (isPPF) {
        actions.push({
            key: "deposit-list",
            icon: "ph-list-bullets",
            label: "Deposit list",
            title: "Show every PPF deposit you've made",
            onClick: () => setDepositsOpen(true),
        });
    }
    const add = ADD_PROMPT[assetKey];
    if (add) {
        actions.push({
            key: "add",
            icon: "ph-sparkle",
            label: add.label,
            title: `Opens the Investment Assistant to record a ${isGold ? "purchase" : "deposit"} — nothing is saved until you confirm`,
            variant: "primary",
            onClick: () => setCommand({type: "send_message", payload: add.prompt, timestamp: Date.now()}),
        });
    }
    actions.push({
        key: "delete-all",
        icon: "ph-trash",
        label: "Delete all…",
        title: `Delete all ${label} data (asks you to type to confirm)`,
        variant: "quiet",
        onClick: () => setDeleteConfirmation(true),
    });

    const tiles = buildTiles(metricsInfo);

    return (
        <>
            <AssetDetailShell
                asset={assetKey}
                kicker={label}
                heroValue={hero.currentValue}
                heroTitle={`₹${formatCurrency(hero.currentValue)}`}
                metrics={metrics}
                actions={actions}
                belowHero={
                    tiles.length > 0 ? (
                        <section className={style.metricsGrid}>
                            {tiles.map((t) => (
                                <div className={style.metricsCell} key={t.label}>
                                    <span className={style.metricsLabel}>{t.label}</span>
                                    <span
                                        className={`${style.metricsValue} ${t.tone ? style[("tone_" + t.tone) as "tone_positive"] : ""}`}
                                    >
                                        {t.value}
                                    </span>
                                </div>
                            ))}
                        </section>
                    ) : undefined
                }
                primaryView={{key: "deposits", label: isGold ? "Purchases" : "Deposits"}}
                lookups={[{key: "emails", label: "Emails"}]}
                activeView={view}
                onViewChange={(k) => setView(k as "deposits" | "emails")}
            >
                {view === "deposits" ? (
                    listState.length === 0 ? (
                        <div className={style.emptyPanel}>
                            <span className={style.emptyPrimary}>No data!</span>
                            <span className={style.emptySub}>Upload statement or add instrument.</span>
                        </div>
                    ) : (
                        <div className={style.table}>
                            <div
                                className={style.tableHead}
                                style={{
                                    gridTemplateColumns: isPPF
                                        ? "1.2fr 1fr 1fr"
                                        : isGold
                                            ? "1fr 1.4fr 1fr 1fr 0.8fr 0.8fr"
                                            : "1fr 1.4fr 1fr 1fr",
                                }}
                            >
                                <span>Date</span>
                                {!isPPF && <span>Description</span>}
                                <span>Amount</span>
                                <span>Profit</span>
                                {isGold && <span>Qty</span>}
                                {isGold && <span>Type</span>}
                            </div>
                            {listState.map((item, index) => {
                                const profit = Number(item.interest);
                                return (
                                    <div
                                        key={index}
                                        className={style.tableRow}
                                        style={{
                                            gridTemplateColumns: isPPF
                                                ? "1.2fr 1fr 1fr"
                                                : isGold
                                                    ? "1fr 1.4fr 1fr 1fr 0.8fr 0.8fr"
                                                    : "1fr 1.4fr 1fr 1fr",
                                        }}
                                    >
                                        <span>{formatDateString(item.date)}</span>
                                        {!isPPF && <span className={style.tableMuted}>{item.description || "—"}</span>}
                                        <span>₹{formatCurrency(item.amount)}</span>
                                        <span style={{color: profit >= 0 ? CLR_GAIN : CLR_LOSS}}>
                                            {profit >= 0 ? "+" : "−"}₹{formatCurrency(Math.abs(profit))}
                                        </span>
                                        {isGold && <span>{item.quantity}g</span>}
                                        {isGold && <span>{item.goldType}K</span>}
                                    </div>
                                );
                            })}
                        </div>
                    )
                ) : (
                    <InvestmentEmails category={emailCategory}/>
                )}
            </AssetDetailShell>

            <DepositModal
                open={depositsOpen}
                onClose={() => setDepositsOpen(false)}
                data={summary?.deposits || []}
                title={assetKey}
            />
            <RatesModal
                open={ratesOpen}
                onClose={() => setRatesOpen(false)}
                data={ratesData}
                title={assetKey}
            />
            {/* ak-eub4: type-to-confirm (was a one-click generic Confirm). */}
            <DestructiveConfirmDialog
                open={deleteConfirmation}
                title={`Delete all ${deleteSpec.displayName} data?`}
                body={`This removes every ${deleteSpec.displayName} entry and its deposits. It can't be undone.`}
                confirmWord={deleteSpec.displayName}
                onCancel={() => setDeleteConfirmation(false)}
                onConfirm={handleDeleteAll}
            />
        </>
    );
};

export default EPGHome;
