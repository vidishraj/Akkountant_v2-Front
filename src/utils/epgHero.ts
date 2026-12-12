// ak-m49e: EPG (EPF / PPF / Gold) hero derivation, moved byte-identically
// from components/EPGHomeComponent/EPGHome.tsx (FE-5 ak-20zo) so the asset
// page and the Investments landing cards share ONE formula.
import type {EPGResponse} from "./interfaces.ts";
import {readEpgSummary} from "./portfolioTotals.ts";

export type EpgAssetKey = "epf" | "ppf" | "gold";
type AssetKey = EpgAssetKey;

export function getAccountAge(deposits: {date: string}[]): string {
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
export function deriveHero(
    assetKey: AssetKey,
    summary: EPGResponse | undefined,
): {
    /** ak-rtwd: null = unknown (gold with a missing rate, BE ak-z5md). */
    currentValue: number | null;
    invested: number;
    profit: number | null;
    changePercent: number | null;
    hasData: boolean;
    /** Holdings with no rate (gold only); 0 otherwise. */
    unpricedCount: number;
} {
    if (!summary) return {currentValue: 0, invested: 0, profit: 0, changePercent: 0, hasData: false, unpricedCount: 0};
    // ak-rtwd: gold whose rate is missing has net/netProfit null (BE ak-z5md).
    // Value, profit and return are unknown; the cost (BE `invested`) is known.
    if (assetKey === "gold") {
        const v = readEpgSummary(summary, "gold");
        if (v.currentValue === null) {
            return {currentValue: null, invested: v.invested, profit: null, changePercent: null, hasData: true, unpricedCount: v.unpricedCount};
        }
    }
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
        return {currentValue, invested, profit: netProfit, changePercent, hasData: net !== 0, unpricedCount: 0};
    }

    if (assetKey === "gold") {
        const invested = net - netProfit;
        const currentValue = net;
        const changePercent = invested !== 0 ? (netProfit / invested) * 100 : 0;
        return {currentValue, invested, profit: netProfit, changePercent, hasData: net !== 0, unpricedCount: 0};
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
    return {currentValue, invested, profit: netProfit, changePercent, hasData: net !== 0, unpricedCount: 0};
}

