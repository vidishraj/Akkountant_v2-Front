// ak-m49e: EPG (EPF / PPF / Gold) hero derivation, moved byte-identically
// from components/EPGHomeComponent/EPGHome.tsx (FE-5 ak-20zo) so the asset
// page and the Investments landing cards share ONE formula.
import type {EPGResponse} from "./interfaces.ts";
import {goldInvested, readEpgSummary} from "./portfolioTotals.ts";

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
 * - Gold : net=net; invested=BE invested (net-netProfit only if absent); current=net; non-annualized % if age<1yr,
 *          CAGR otherwise (same as pre-FE-5).
 * - PPF  : net=net; invested=net-(netProfit-unaccounted); current=net+unaccounted;
 *          CAGR on account age using `current`.
 */
export function deriveHero(
    assetKey: AssetKey,
    summary: EPGResponse | undefined,
): {
    /** ak-rtwd / ak-m4k2: null = unknown (gold with a missing rate, BE ak-z5md;
     *  EPF/PPF with a missing interest-rate month, BE ak-otmy). */
    currentValue: number | null;
    /** ak-0m23 review M1: null = unknown cost (EPF employer share unrecorded). */
    invested: number | null;
    profit: number | null;
    changePercent: number | null;
    hasData: boolean;
    /** Gold: holdings with no rate. EPF/PPF: 1 while the value is unknown. 0 otherwise. */
    unpricedCount: number;
    /** ak-0m23: EPF unknown because an employer share was never recorded. */
    employerMissing: boolean;
} {
    if (!summary) return {currentValue: 0, invested: 0, profit: 0, changePercent: 0, hasData: false, unpricedCount: 0, employerMissing: false};
    // ak-rtwd: gold whose rate is missing has net/netProfit null (BE ak-z5md).
    // ak-m4k2: EPF/PPF send the same shape when a month's interest rate is
    // missing (BE ak-otmy). Value, profit and return are unknown; the cost
    // (BE `invested`, never null) is known. Never Number(null) || 0 → ₹0.
    const v = readEpgSummary(summary, assetKey);
    if (v.currentValue === null) {
        return {currentValue: null, invested: v.invested, profit: null, changePercent: null, hasData: true, unpricedCount: v.unpricedCount, employerMissing: v.employerMissing};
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
        return {currentValue, invested, profit: netProfit, changePercent, hasData: net !== 0, unpricedCount: 0, employerMissing: false};
    }

    if (assetKey === "gold") {
        // ak-zzgf: the BE sends the cost basis (`invested`, never null). It
        // rounds net and netProfit down separately, so net − netProfit can be
        // 0.01 off; only an older payload without it falls back to that.
        const invested = goldInvested(summary, net, netProfit);
        const currentValue = net;
        const changePercent = invested !== 0 ? (netProfit / invested) * 100 : 0;
        return {currentValue, invested, profit: netProfit, changePercent, hasData: net !== 0, unpricedCount: 0, employerMissing: false};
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
    return {currentValue, invested, profit: netProfit, changePercent, hasData: net !== 0, unpricedCount: 0, employerMissing: false};
}

const EPG_LABEL: Record<AssetKey, string> = {epf: "EPF", ppf: "PPF", gold: "Gold"};

/** ak-m4k2: hero note while the value is unknown (gold rate / EPF-PPF interest rate missing). */
export function epgUnknownNote(assetKey: AssetKey, unpricedCount: number, employerMissing = false): string {
    // ak-0m23 (Overseer D3): never guessed, so the balance is unknown.
    if (employerMissing && assetKey === "epf") {
        return "EPF employer share not recorded for some contributions; balance and interest unknown";
    }
    if (assetKey === "gold") {
        return `Gold rate unavailable for ${unpricedCount} holding${unpricedCount === 1 ? "" : "s"}; value and profit unknown`;
    }
    return `${EPG_LABEL[assetKey]} interest rate unavailable for a month; balance and interest unknown`;
}

/** ak-m4k2: landing card's short note under an unknown value. */
export function epgUnknownShort(assetKey: AssetKey, employerMissing = false): string {
    return employerMissing && assetKey === "epf" ? "employer share not recorded" : "rate unavailable";
}

/**
 * ak-0m23: contributions only. EPF passbook interest credits
 * ("Interest Updated upto ...") arrive in deposits[] with interestRow: true.
 */
export function countContributions(deposits: unknown): number {
    if (!Array.isArray(deposits)) return 0;
    return deposits.filter((d) => !(d && typeof d === "object" && (d as {interestRow?: unknown}).interestRow === true)).length;
}

/** ak-m4k2: short hover text for the landing card's unknown value. */
export function epgUnknownTitle(assetKey: AssetKey, unpricedCount: number, employerMissing = false): string {
    if (employerMissing && assetKey === "epf") return "EPF employer share not recorded";
    if (assetKey === "gold") return `Gold rate unavailable for ${unpricedCount} holding${unpricedCount === 1 ? "" : "s"}`;
    return `${EPG_LABEL[assetKey]} interest rate unavailable for a month`;
}

/** ak-m4k2: why a row's profit / interest is "—". */
export function epgRowUnknownTitle(assetKey: AssetKey, employerMissing = false): string {
    if (employerMissing && assetKey === "epf") return "Employer share not recorded; balance and interest unknown";
    return assetKey === "gold" ? "Gold rate unavailable" : "Interest rate unavailable for this month";
}

/**
 * ak-m4k2: EPF/PPF interest tiles. null = unknown (BE ak-otmy sends
 * netProfit / unAccountedProfit null when a month's rate is missing),
 * shown as "—", never ₹0. A missing pending field on a known payload is 0.
 */
export function epgInterestTiles(summary: EPGResponse): {pendingInterest: number | null; totalInterest: number | null} {
    const s = summary as unknown as Record<string, unknown>;
    const known = readEpgSummary(summary, "epf").currentValue !== null;
    const num = (x: unknown): number | null => {
        const n = typeof x === "number" ? x : typeof x === "string" && x.trim() !== "" ? Number(x) : NaN;
        return Number.isFinite(n) ? n : null;
    };
    if (!known) return {pendingInterest: null, totalInterest: null};
    return {
        pendingInterest: s.unAccountedProfit === null || s.unAccountedProfit === undefined ? 0 : num(s.unAccountedProfit),
        totalInterest: num(s.netProfit),
    };
}
