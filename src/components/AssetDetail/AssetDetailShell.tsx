import React from "react";
import {useNavigate} from "react-router-dom";
import style from "./AssetDetailShell.module.scss";

/**
 * ak-hbsr: shared asset-detail shell for all six asset pages (Stocks / MF /
 * NPS / EPF / PPF / Gold), per Akkountant Redesign.dc.html "ASSET DETAIL":
 *
 *   ← Investments  [● Stocks] [● Mutual Funds] … (switcher pills)
 *   KICKER                                          [⟳] [Kite sync] … [Delete all…]
 *   ₹31,74,511.17   Invested  Change  % Change …
 *   {children: page-specific tiles}
 *   Holdings                                 Look up  Equity history  F&O history  Emails
 *   {view content}
 *
 * The shell owns layout only — every number arrives pre-computed from the
 * page (no money math here).
 */

export type AssetKey = "stocks" | "mf" | "nps" | "epf" | "ppf" | "gold";

const ASSET_ORDER: {key: AssetKey; label: string}[] = [
    {key: "stocks", label: "Stocks"},
    {key: "mf", label: "Mutual Funds"},
    {key: "nps", label: "NPS"},
    {key: "epf", label: "EPF"},
    {key: "ppf", label: "PPF"},
    {key: "gold", label: "Gold"},
];

export type MetricTone = "positive" | "negative" | "muted";

export interface HeroMetric {
    label: string;
    value: string;
    tone?: MetricTone;
    title?: string;
}

export interface AssetAction {
    key: string;
    icon: string;
    /** Empty label → icon-only button (aria-label/title come from `title`). */
    label: string;
    /** Always says what the button does (tooltip + accessible name). */
    title: string;
    onClick: () => void;
    variant?: "primary" | "secondary" | "quiet";
    disabled?: boolean;
}

export interface ViewLink {
    key: string;
    label: string;
}

interface AssetDetailShellProps {
    asset: AssetKey;
    kicker: string;
    /** Exact hero value in ₹; split into integer + small decimals. */
    heroValue: number;
    heroTitle?: string;
    metrics: HeroMetric[];
    actions: AssetAction[];
    /** Page-specific block between hero and view nav (EPG metric tiles). */
    belowHero?: React.ReactNode;
    primaryView: ViewLink;
    lookups: ViewLink[];
    activeView: string;
    onViewChange: (key: string) => void;
    /** Optional controls rendered beside the view heading (sort, etc.). */
    viewTools?: React.ReactNode;
    /** Override the back link (e.g. close an open holding detail first). */
    onBack?: () => void;
    backLabel?: string;
    /**
     * ak-v6xr: optional right rail (design: Stocks' Kite / Monitoring /
     * Reconciliation cards). When present, the view nav + content sit in a
     * `section` (flex 999 1 560px) beside an `aside` (flex 1 1 320px), both
     * under the hero; when absent the layout is unchanged.
     */
    rail?: React.ReactNode;
    children: React.ReactNode;
}

const inrParts = (value: number): {int: string; dec: string} => {
    const s = Math.abs(value).toLocaleString("en-IN", {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
    });
    const dot = s.lastIndexOf(".");
    const sign = value < 0 ? "−" : "";
    return {int: `${sign}₹${dot >= 0 ? s.slice(0, dot) : s}`, dec: dot >= 0 ? s.slice(dot) : ""};
};

const AssetDetailShell: React.FC<AssetDetailShellProps> = ({
    asset,
    kicker,
    heroValue,
    heroTitle,
    metrics,
    actions,
    belowHero,
    primaryView,
    lookups,
    activeView,
    onViewChange,
    viewTools,
    onBack,
    backLabel = "Investments",
    rail,
    children,
}) => {
    const navigate = useNavigate();
    const hero = inrParts(heroValue);

    return (
        <div className={style.root} data-asset={asset}>
            <div className={style.switchRow}>
                <button
                    type="button"
                    className={`btn btn-ghost ${style.backBtn}`}
                    onClick={onBack ?? (() => navigate("/investments"))}
                >
                    <i className="ph ph-arrow-left" aria-hidden/>
                    {backLabel}
                </button>
                <nav className={style.pills} aria-label="Asset type">
                    {ASSET_ORDER.map((a) => (
                        <button
                            key={a.key}
                            type="button"
                            className={`${style.pill} ${a.key === asset ? style.pillActive : ""}`}
                            aria-current={a.key === asset ? "page" : undefined}
                            onClick={() => a.key !== asset && navigate(`/investments/${a.key}`)}
                        >
                            <span className={`${style.pillDot} ${style[("dot_" + a.key) as "dot_stocks"]}`} aria-hidden/>
                            {a.label}
                        </button>
                    ))}
                </nav>
            </div>

            <section className={style.hero}>
                <div className={style.heroMain}>
                    <span className={style.kicker}>{kicker}</span>
                    <span className={style.heroValue} title={heroTitle}>
                        {hero.int}
                        <span className={style.heroDec}>{hero.dec}</span>
                    </span>
                </div>
                <div className={style.metrics}>
                    {metrics.map((m) => (
                        <div key={m.label} className={style.metric}>
                            <span className={style.metricLabel}>{m.label}</span>
                            <span
                                className={`${style.metricValue} ${m.tone ? style[("tone_" + m.tone) as "tone_positive"] : ""}`}
                                title={m.title}
                            >
                                {m.value}
                            </span>
                        </div>
                    ))}
                </div>
                <span className={style.spacer}/>
                <div className={style.actions}>
                    {actions.map((b) => (
                        <button
                            key={b.key}
                            type="button"
                            onClick={b.onClick}
                            disabled={b.disabled}
                            title={b.title}
                            aria-label={b.label ? undefined : b.title}
                            className={`btn ${b.variant === "primary" ? "btn-primary" : "btn-secondary"} ${style.actionBtn} ${
                                b.label ? "" : `btn-icon ${style.actionIcon}`
                            } ${b.variant === "quiet" ? style.actionQuiet : ""}`}
                        >
                            <i className={`ph ${b.icon}`} aria-hidden/>
                            {b.label}
                        </button>
                    ))}
                </div>
            </section>

            {belowHero}

            {rail ? (
                <div className={style.withRail}>
                    <section className={style.railMain}>
                    <div className={style.viewNav}>
                        <button
                            type="button"
                            className={`${style.viewHeading} ${activeView === primaryView.key ? style.viewHeadingActive : ""}`}
                            onClick={() => onViewChange(primaryView.key)}
                            aria-pressed={activeView === primaryView.key}
                        >
                            {primaryView.label}
                        </button>
                        {viewTools}
                        <span className={style.spacer}/>
                        {lookups.length > 0 && <span className={style.lookupLabel}>Look up</span>}
                        {lookups.map((l) => (
                            <button
                                key={l.key}
                                type="button"
                                className={`btn btn-ghost ${style.lookupBtn} ${activeView === l.key ? style.lookupActive : ""}`}
                                onClick={() => onViewChange(l.key)}
                                aria-pressed={activeView === l.key}
                            >
                                {l.label}
                            </button>
                        ))}
                    </div>

                    <div className={style.content}>{children}</div>
                    </section>
                    <aside className={style.rail} aria-label="Account and monitoring">{rail}</aside>
                </div>
            ) : (
                <>
            <div className={style.viewNav}>
                <button
                    type="button"
                    className={`${style.viewHeading} ${activeView === primaryView.key ? style.viewHeadingActive : ""}`}
                    onClick={() => onViewChange(primaryView.key)}
                    aria-pressed={activeView === primaryView.key}
                >
                    {primaryView.label}
                </button>
                {viewTools}
                <span className={style.spacer}/>
                {lookups.length > 0 && <span className={style.lookupLabel}>Look up</span>}
                {lookups.map((l) => (
                    <button
                        key={l.key}
                        type="button"
                        className={`btn btn-ghost ${style.lookupBtn} ${activeView === l.key ? style.lookupActive : ""}`}
                        onClick={() => onViewChange(l.key)}
                        aria-pressed={activeView === l.key}
                    >
                        {l.label}
                    </button>
                ))}
            </div>

            <div className={style.content}>{children}</div>
                </>
            )}
        </div>
    );
};

export default AssetDetailShell;
