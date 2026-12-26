import {useEffect, useMemo, useState} from "react";
import DestructiveConfirmDialog from "../DestructiveConfirmDialog/DestructiveConfirmDialog.tsx";
import {ASSET_SERVICE_TYPE, deleteAllSpecFor} from "../../utils/assetDelete.ts";
import StaleFeedBanner from "../DataFreshness/StaleFeedBanner.tsx";
import InvestmentEmails from "../InvestmentEmails/InvestmentEmails.tsx";
import RatesModal from "../RatesModal.tsx";
import FileUploadDialog from "../FileUploadComponent/FileUpload.tsx";
import {useMSNContext} from "../../contexts/MSNContext.tsx";
import {fetchRates} from "../../services/investmentService.ts";
import {useMessage} from "../../contexts/MessageContext.tsx";
import {useAgentChatBridge} from "../../contexts/AgentChatBridgeContext.tsx";
import AssetDetailShell, {type AssetAction, type HeroMetric} from "../AssetDetail/AssetDetailShell.tsx";
import {amountOrNull, interestReconciliation, sumRows, sumRowsOrNull, totalLabel} from "../../utils/epgTotals.ts";
import {assetHeroGate} from "../../utils/portfolioTotals.ts";
// ak-m49e: hero math moved (byte-identical) to a shared util so the
// Investments landing cards show the same CAGR / Return as this page.
import {countContributions, deriveHero, epgInterestTiles, epgRowUnknownTitle, epgUnknownNote, getAccountAge} from "../../utils/epgHero.ts";
import {epgReturnMetric} from "../../utils/serverInvestments.ts";
import {formatCurrency, isMoneyMasked, moneyColorOrNeutral, moneyTone, signedMoney, signedMoneyOrDash} from "../WealthDigest/formatters.ts";
import {formatDateString} from "../../utils/util.tsx";
import type {EPGResponse} from "../../utils/interfaces.ts";
import style from "./EPGHome.module.scss";
import {draftCommand} from "../../utils/agentDraft";
import ScrollFade from "../ScrollFade/ScrollFade.tsx";

/**
 * FE-5 (ak-20zo) Investment detail — EPG variants (EPF / PPF / Gold).
 *
 * Replaces the pre-FE-5 EPGHome stack with a Nocturne-native page
 * parameterized by asset type, not forked. Routes mapped by
 * `InvestmentDetail.tsx` from `/investments/:asset` → `state.selectedCard.*`.
 *
 * Hero + metrics are inlined here (hero derivation in `utils/epgHero.ts`).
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
    /** ak-m4k2 (BE ak-otmy): PPF accrual running balance is null from the first unknown month. */
    amount: number | null;
    /** ak-rtwd: null when the gold rate is missing (BE ak-z5md row `priced: false`). */
    interest: number | null;
    quantity?: number;
    goldType?: string;
}

/** ak-m4k2: "₹1,234.00", or "—" when the amount is unknown. */
const rupeesOrDash = (v: number | null): string => (v === null ? "—" : `₹${formatCurrency(v)}`);

// Design `ADD` prompts — handed to the Investment Assistant, which asks for
// confirmation before writing anything. EPF has no add flow in the design.
/**
 * ak-tvmj: table dates per design — "Oct 12, 2026" for a day, "Oct 2026" for
 * a month (PPF accrual rows). Calendar dates and the BE's HTTP-dates are
 * formatted in UTC so they never shift a day.
 */
const DAY_FMT = new Intl.DateTimeFormat("en-US", {month: "short", day: "numeric", year: "numeric", timeZone: "UTC"});
const MONTH_FMT = new Intl.DateTimeFormat("en-US", {month: "short", year: "numeric", timeZone: "UTC"});
function fmtEpgDate(value: string | null | undefined): string {
    if (!value) return "—";
    const day = /^(\d{4}-\d{2}-\d{2})/.exec(value);
    if (day) {
        const d = new Date(`${day[1]}T00:00:00Z`);
        if (!Number.isNaN(d.getTime())) return DAY_FMT.format(d);
    }
    const month = /^(\d{4})-(\d{2})$/.exec(value);
    if (month) {
        const d = new Date(Date.UTC(Number(month[1]), Number(month[2]) - 1, 1));
        if (!Number.isNaN(d.getTime())) return MONTH_FMT.format(d);
    }
    const parsed = new Date(value);
    if (!Number.isNaN(parsed.getTime())) return DAY_FMT.format(parsed);
    return formatDateString(value);
}

const ADD_PROMPT: Partial<Record<AssetKey, {label: string; prompt: string}>> = {
    ppf: {label: "Add deposit", prompt: "I want to add a new PPF deposit."},
    gold: {label: "Add purchase", prompt: "I want to add a new Gold purchase."},
};

const ASSET_LABELS: Record<AssetKey, string> = {
    epf: "EPF",
    ppf: "PPF",
    gold: "Gold",
};

type EpgTileInfo =
    // ak-m4k2: null = unknown (a month's interest rate is missing, BE ak-otmy) → "—".
    | {type: "interest"; depositCount: number; accountAge: string; pendingInterest: number | null; totalInterest: number | null}
    | {type: "gold"; purchaseCount: number; totalWeight: number; typeCounts: Record<string, number>}
    | null;

function interestTile(label: string, v: number | null): {label: string; value: string; tone?: "positive" | "negative"} {
    if (v === null) return {label, value: "—"};
    // ak-glom m1: no gain/loss tone while amounts are hidden.
    return {label, value: `₹${formatCurrency(v)}`, tone: moneyTone(v) === null ? undefined : v >= 0 ? "positive" : "negative"};
}

/** ak-hbsr: metric tiles under the hero (design: sentence-case labels). */
function buildTiles(m: EpgTileInfo): {label: string; value: string; tone?: "positive" | "negative"}[] {
    if (!m) return [];
    if (m.type === "interest") {
        return [
            {label: "Deposits", value: String(m.depositCount)},
            {label: "Account age", value: m.accountAge},
            interestTile("Pending interest", m.pendingInterest),
            interestTile("Total interest", m.totalInterest),
        ];
    }
    return [
        {label: "Purchases", value: String(m.purchaseCount)},
        {label: "Total weight", value: `${m.totalWeight.toFixed(2)}g`},
        ...Object.entries(m.typeCounts).map(([type, count]) => ({label: `${type} gold`, value: String(count)})),
    ];
}

const EPGHome = () => {
    const {state, deleteComplete, getServiceType, AllInfoForEpf} = useMSNContext();
    const {setPayload} = useMessage();
    const {setCommand} = useAgentChatBridge();

    const [ratesOpen, setRatesOpen] = useState(false);
    const [ratesData, setRatesData] = useState<any[]>([]);
    const [deleteConfirmation, setDeleteConfirmation] = useState(false);
    // ak-qjdw: EPF passbook upload (design: Upload · Rates · Delete all…).
    const [uploadOpen, setUploadOpen] = useState(false);
    const [view, setView] = useState<"deposits" | "emails">("deposits");

    // ak-tvmj (ak-k9d8 review MINOR): null when no EPG flag is set — never a
    // silent default to Gold (mirrors MSNHome), so Delete all can't target
    // the wrong asset.
    const assetKey: AssetKey | null = state.selectedCard.ppf
        ? "ppf"
        : state.selectedCard.epf
            ? "epf"
            : state.selectedCard.gold
                ? "gold"
                : null;
    const isPPF = assetKey === "ppf";
    const isEPF = assetKey === "epf";
    const isGold = assetKey === "gold";
    const label = assetKey ? ASSET_LABELS[assetKey] : "";

    const summary = assetKey ? (state.summaries[assetKey] as EPGResponse | undefined) : undefined;

    const listState: EpgListRow[] = useMemo(() => {
        const transactions = summary?.transactions || [];
        return transactions.map((item: any) => ({
            date: item.date,
            amount: amountOrNull(item.amount),
            // ak-rtwd: unpriced gold rows carry value/interest null → "—", never ₹0.
            interest: item.priced === false || item.interest === null || item.interest === undefined
                ? null
                : Number(item.interest),
            description: isEPF || isGold ? item.description : undefined,
            quantity: isGold ? item.quant : undefined,
            goldType: isGold ? item.goldType : undefined,
        }));
    }, [summary, isEPF, isGold]);

    // PPF: the ACTUAL deposits (were behind a "Deposit list" modal).
    const ppfDeposits = useMemo(() => (isPPF ? summary?.deposits || [] : []), [summary, isPPF]);

    const hero = useMemo(
        () => (assetKey ? deriveHero(assetKey, summary) : deriveHero("ppf", undefined)),
        [assetKey, summary],
    );

    // ak-4wg4: no fetchAndSetUserSecurities() here. Its list key falls back
    // to "nps" for EPF/PPF/Gold, so it wrote these deposits into lists.nps
    // (polluting NPS and the Today/movers sums); the page never used it.

    // Reset tab when switching between EPG assets.
    useEffect(() => {
        setView("deposits");
    }, [assetKey]);

    const metricsInfo: EpgTileInfo = useMemo(() => {
        if (!summary) return null;
        const deposits = summary.deposits || [];
        const transactions = summary.transactions || [];

        if (isPPF || isEPF) {
            const {pendingInterest, totalInterest} = epgInterestTiles(summary);
            return {
                type: "interest" as const,
                // ak-0m23: interest credits are not deposits.
                depositCount: countContributions(deposits),
                accountAge: getAccountAge(deposits),
                pendingInterest,
                totalInterest,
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

    if (!assetKey || !summary) return <div className={style.empty}/>;

    // ak-k9d8: the dialog word and the delete target come from this ONE spec.
    const deleteSpec = deleteAllSpecFor(assetKey);
    const handleDeleteAll = () => {
        setDeleteConfirmation(false);
        deleteComplete(deleteSpec);
    };

    // ak-tvmj: footers sum EXACTLY the rows rendered above them (paise).
    const rowNoun: [string, string] = isGold ? ["purchase", "purchases"] : ["deposit", "deposits"];
    // ak-m4k2: unknown (null) when any row's amount is unknown, never a partial sum.
    const mainRowsTotal = sumRowsOrNull(listState, (r) => r.amount);
    const ppfDepositsTotal = sumRows(ppfDeposits, (d) => d.amount);
    // ak-m4k2: unknown (null) when any month's interest is unknown.
    const accrualInterestTotal = sumRowsOrNull(listState, (r) => r.interest);
    // ak-8z99: the March round-to-rupee step is in netProfit only; show it so
    // the footer reconciles to the Total interest tile (the tile's own value).
    const accrualReconcile = interestReconciliation(
        accrualInterestTotal,
        metricsInfo?.type === "interest" ? metricsInfo.totalInterest : null,
    );
    const cols = isGold ? style.colsGold : isEPF ? style.colsEpf : style.colsPpfAccrual;

    // ak-glom (M3): no gain/loss tone while amounts are hidden.
    const toneOf = (v: number) => (isMoneyMasked() ? undefined : v > 0 ? "positive" : v < 0 ? "negative" : undefined) as
        | "positive"
        | "negative"
        | undefined;

    const returnMetric = epgReturnMetric(assetKey, summary, hero.changePercent);
    // ak-rtwd (BE ak-z5md) / ak-m4k2 (BE ak-otmy): gold rate or EPF/PPF interest rate missing.
    const unknownNote = assetKey ? epgUnknownNote(assetKey, hero.unpricedCount, hero.employerMissing) : "";
    // Hero metrics — design: Invested · Change · XIRR (was CAGR / Return).
    // §23 rule #3: EPG has no intraday day change, so no Today metric.
    const metrics: HeroMetric[] = [
        // ak-0m23 review M1: unknown cost → "—", never ₹0.
        hero.invested === null
            ? {label: "Invested", value: "—", tone: "muted", title: unknownNote}
            : {label: "Invested", value: `₹${formatCurrency(hero.invested)}`},
        {
            label: "Change",
            // ak-rtwd: unknown when a gold rate is missing.
            value: hero.profit === null ? "—" : signedMoney(hero.profit),
            tone: hero.profit === null ? undefined : toneOf(hero.profit),
        },
        // ak-52lq: BE XIRR (ak-54l6) replaces the FE CAGR (it treated every
        // deposit as made on day one); the old figure is only a fallback.
        returnMetric.percent === null
            ? {label: returnMetric.label, value: "—", tone: "muted", title: returnMetric.title}
            : {
                label: returnMetric.label,
                value: `${returnMetric.percent >= 0 ? "+" : "−"}${Math.abs(returnMetric.percent).toFixed(2)}%`,
                tone: toneOf(returnMetric.percent),
                title: returnMetric.title,
            },
    ];

    // Action row (design order). ak-qjdw: EPF gets Upload (passbook).
    // ak-tvmj: PPF's real deposits are now the Deposits table itself, so the
    // "Deposit list" button + modal are gone.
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
    if (isEPF) {
        actions.splice(1, 0, {
            key: "upload",
            icon: "ph-upload-simple",
            label: "Upload",
            title: "Upload an EPF passbook (PDF, CSV, TXT, XLSX)",
            onClick: () => setUploadOpen(true),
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
            // ak-71dv slice 5: fills the Assistant input; nothing is sent until Send.
            onClick: () => setCommand(draftCommand(add.prompt)),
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
    // ak-4wg4: the context seeds zeros, so until fetchCompleteEPG lands (or
    // after it fails) show "—" / a loading line, never ₹0 / "No deposits yet".
    const heroGate = assetHeroGate(state.summaryStatus[assetKey]);
    const retry = () => void AllInfoForEpf(getServiceType(), true);

    return (
        <>
            <AssetDetailShell
                asset={assetKey}
                heroGate={heroGate}
                onHeroRetry={retry}
                kicker={label}
                heroValue={hero.currentValue}
                // ak-zzgf: the unknown note is already shown under the value; no tooltip copy.
                heroTitle={hero.currentValue === null ? undefined : `₹${formatCurrency(hero.currentValue)}`}
                heroNote={hero.currentValue === null ? unknownNote : undefined}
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
                {/* ak-52lq: "not updating since" for this asset's rate feed. */}
                <StaleFeedBanner asset={ASSET_SERVICE_TYPE[assetKey]}/>
                {view === "deposits" && heroGate !== "ready" ? (
                    <div className={style.emptyPanel} aria-busy={heroGate === "loading" || undefined}>
                        <span className={style.emptyPrimary}>
                            {heroGate === "loading" ? `Loading ${rowNoun[1]}…` : `Couldn't load ${rowNoun[1]}`}
                        </span>
                        {heroGate === "error" && (
                            <button type="button" className="btn btn-secondary" onClick={retry}>Retry</button>
                        )}
                    </div>
                ) : view === "deposits" ? (
                    isPPF ? (
                        <>
                            {/* ak-tvmj: ONE Deposits table of the actual deposits
                                (design). Per-deposit profit isn't in the BE payload,
                                so no PROFIT column; interest stays in the accrual
                                table below (BE values, not re-derived). */}
                            {ppfDeposits.length === 0 ? (
                                <div className={style.emptyPanel}>
                                    <span className={style.emptyPrimary}>No deposits yet</span>
                                    <span className={style.emptySub}>Add a deposit or upload a statement.</span>
                                </div>
                            ) : (
                                <ScrollFade className={style.table}>
                                    <div className={`${style.tableHead} ${style.colsPpfDeposits}`}>
                                        <span>Date</span>
                                        <span>Description</span>
                                        <span className={style.num}>Amount</span>
                                    </div>
                                    {/* ak-woby (yr1w E2): newest first; totals are order-free. */}
                                    {[...ppfDeposits].reverse().map((d, index) => (
                                        <div key={index} className={`${style.tableRow} ${style.colsPpfDeposits}`}>
                                            <span>{fmtEpgDate(d.date)}</span>
                                            <span className={style.tableMuted}>{d.description || "—"}</span>
                                            <span className={style.num}>₹{formatCurrency(Number(d.amount))}</span>
                                        </div>
                                    ))}
                                    <div className={style.tableTotal}>
                                        {totalLabel(ppfDeposits.length, "deposit", "deposits")}{" "}
                                        <span className={style.totalValue}>₹{formatCurrency(ppfDepositsTotal)}</span>
                                    </div>
                                </ScrollFade>
                            )}
                            {listState.length > 0 && (
                                <>
                                    <h5 className={style.subTitle}>Monthly interest accrual</h5>
                                    <ScrollFade className={style.table}>
                                        <div className={`${style.tableHead} ${cols}`}>
                                            <span>Month</span>
                                            <span className={style.num}>Amount</span>
                                            <span className={style.num}>Interest</span>
                                        </div>
                                        {[...listState].reverse().map((item, index) => {
                                            // ak-m4k2: null (rate missing) stays null → "—", not ₹0.
                                            const profit = item.interest;
                                            return (
                                                <div key={index} className={`${style.tableRow} ${cols}`}>
                                                    <span>{fmtEpgDate(item.date)}</span>
                                                    {/* ak-m4k2: unknown balance → "—", never ₹0 / NaN. */}
                                                    <span
                                                        className={style.num}
                                                        title={item.amount === null ? epgRowUnknownTitle(assetKey, hero.employerMissing) : undefined}
                                                    >
                                                        {rupeesOrDash(item.amount)}
                                                    </span>
                                                    {/* ak-71dv slice 3 (D16): a zero month reads neutral, unsigned. */}
                                                    <span
                                                        className={style.num}
                                                        style={{color: moneyColorOrNeutral(profit, CLR_GAIN, CLR_LOSS)}}
                                                        title={profit === null ? epgRowUnknownTitle(assetKey, hero.employerMissing) : undefined}
                                                    >
                                                        {signedMoneyOrDash(profit)}
                                                    </span>
                                                </div>
                                            );
                                        })}
                                        <div className={style.tableTotal}>
                                            <div>
                                                {totalLabel(listState.length, "month", "months")} interest{" "}
                                                <span className={style.totalValue}>
                                                    {accrualInterestTotal === null ? "—" : signedMoney(accrualInterestTotal)}
                                                </span>
                                            </div>
                                            {accrualReconcile.adjustment !== null && accrualReconcile.adjustment !== 0 && accrualReconcile.total !== null && (
                                                <>
                                                    {/* ak-0qxb (ak-8z99 review nit): the line is tile minus the 2 dp rows, so it is
                                                        not only the March round-off; the label and hint say both parts. */}
                                                    <div title="The Total interest tile minus the months above. Mostly the yearly round-off (each March the year's interest is credited rounded to the nearest rupee, PPF Scheme 2019), plus up to half a paisa per month from showing each month to 2 decimals.">
                                                        Rounding difference{" "}
                                                        <span className={style.totalValue}>{signedMoney(accrualReconcile.adjustment)}</span>
                                                    </div>
                                                    <div>
                                                        Total interest{" "}
                                                        <span className={style.totalValue}>₹{formatCurrency(accrualReconcile.total)}</span>
                                                    </div>
                                                </>
                                            )}
                                        </div>
                                    </ScrollFade>
                                </>
                            )}
                        </>
                    ) : listState.length === 0 ? (
                        <div className={style.emptyPanel}>
                            <span className={style.emptyPrimary}>No {rowNoun[1]} yet</span>
                            <span className={style.emptySub}>
                                {isGold ? "Add a purchase or upload a receipt." : "Upload a passbook or statement."}
                            </span>
                        </div>
                    ) : (
                        <ScrollFade className={style.table}>
                            <div className={`${style.tableHead} ${cols}`}>
                                <span>Date</span>
                                <span>Description</span>
                                <span className={style.num}>Amount</span>
                                <span className={style.num}>Profit</span>
                                {isGold && <span className={style.num}>Qty</span>}
                                {isGold && <span className={style.num}>Type</span>}
                            </div>
                            {[...listState].reverse().map((item, index) => {
                                const profit = item.interest;
                                return (
                                    <div key={index} className={`${style.tableRow} ${cols}`}>
                                        <span>{fmtEpgDate(item.date)}</span>
                                        <span className={style.tableMuted}>{item.description || "—"}</span>
                                        <span className={style.num}>{rupeesOrDash(item.amount)}</span>
                                        {profit === null ? (
                                            <span className={`${style.num} ${style.tableMuted}`} title={epgRowUnknownTitle(assetKey, hero.employerMissing)}>—</span>
                                        ) : (
                                            // ak-71dv slice 3 (D16): zero profit neutral and unsigned (was green +₹0.00).
                                            <span className={style.num} style={{color: moneyColorOrNeutral(profit, CLR_GAIN, CLR_LOSS)}}>
                                                {signedMoneyOrDash(profit)}
                                            </span>
                                        )}
                                        {isGold && <span className={style.num}>{item.quantity}g</span>}
                                        {isGold && <span className={style.num}>{item.goldType}K</span>}
                                    </div>
                                );
                            })}
                            <div className={style.tableTotal}>
                                {totalLabel(listState.length, rowNoun[0], rowNoun[1])}{" "}
                                <span className={style.totalValue}>{rupeesOrDash(mainRowsTotal)}</span>
                            </div>
                        </ScrollFade>
                    )
                ) : (
                    <InvestmentEmails category={emailCategory}/>
                )}
            </AssetDetailShell>

            {isEPF && (
                <FileUploadDialog open={uploadOpen} onClose={() => setUploadOpen(false)} asset="epf"/>
            )}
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
