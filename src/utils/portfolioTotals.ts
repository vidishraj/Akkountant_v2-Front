// Portfolio-total math shared by Home and Wealth Digest (ak-s74k).
//
// Both pages previously carried their own copy of this sum and both read
// MSNContext's zero-initialised summaries before anything had been fetched,
// so a cold load rendered a ₹0 total. The sum now lives here once, and
// callers gate it on `summariesReadiness(...) === "ready"`: a total is only
// shown when EVERY asset summary has resolved, never a partial sum.

export const MSN_SUMMARY_KEYS = ["mf", "stocks", "nps"] as const;
export const EPG_SUMMARY_KEYS = ["epf", "ppf", "gold"] as const;
export const SUMMARY_KEYS = [...MSN_SUMMARY_KEYS, ...EPG_SUMMARY_KEYS] as const;

export type SummaryKey = (typeof SUMMARY_KEYS)[number];

/**
 * ak-beju (ak-alg5 I1): is a 200 body a real summary for `key`? The BE always
 * sends `totalValue` (MF/Stocks/NPS) or `net` (PPF/Gold, null when unpriced),
 * so a body without it, or with an `error` key (the BE's 200 "Validation
 * Error"), is a failed load, not a ₹0 holding. EPF alone may be `{}` (no
 * deposits). Callers dispatch SummaryFetchError when this is false.
 */
export function isSummaryPayload(key: SummaryKey, data: unknown): boolean {
    if (!data || typeof data !== "object" || Array.isArray(data)) return false;
    const s = data as Record<string, unknown>;
    if ("error" in s) return false;
    switch (key) {
        case "mf":
        case "stocks":
        case "nps":
            return "totalValue" in s;
        case "ppf":
        case "gold":
            return "net" in s;
        case "epf":
            return true;
    }
}

/**
 * Per-asset summary load state.
 * - idle:    never requested this session (initial zero state is NOT data)
 * - loading: first request in flight
 * - loaded:  the latest response succeeded (an in-flight refresh keeps this)
 * - stale:   data landed earlier but the latest refresh failed — the values
 *            are complete but may be out of date
 * - error:   the first request failed and no data has ever landed
 */
export type SummaryStatus = "idle" | "loading" | "loaded" | "stale" | "error";

export type SummaryStatusMap = Record<SummaryKey, SummaryStatus>;

export type SummariesReadiness = "loading" | "ready" | "error";

export const initialSummaryStatus: SummaryStatusMap = {
    mf: "idle",
    stocks: "idle",
    nps: "idle",
    epf: "idle",
    ppf: "idle",
    gold: "idle",
};

/** True when this asset has data to show (fresh or stale). */
export function hasSummaryData(s: SummaryStatus): boolean {
    return s === "loaded" || s === "stale";
}

/**
 * "ready" only when all six summaries have data (loaded or stale). Any error
 * (with nothing loaded for that asset) makes the aggregate unknowable →
 * "error". Anything else is still "loading".
 */
export function summariesReadiness(status: SummaryStatusMap): SummariesReadiness {
    const values = SUMMARY_KEYS.map((k) => status[k]);
    if (values.every(hasSummaryData)) return "ready";
    if (values.some((s) => s === "error")) return "error";
    return "loading";
}

/** True when any asset's numbers come from a refresh that later failed. */
export function summariesStale(status: SummaryStatusMap): boolean {
    return SUMMARY_KEYS.some((k) => status[k] === "stale");
}

/** Next status when a fetch starts: data already on screen stays on screen. */
export function statusOnFetchStart(prev: SummaryStatus): SummaryStatus {
    return hasSummaryData(prev) ? prev : "loading";
}

/**
 * ak-93a3 (4wg4 m1): the data on screen is known to be wrong (a delete-all
 * just removed it). Drop it, so the refetch shows "Loading…" and a failed
 * refetch shows the hero's error, never the pre-delete totals as "stale".
 */
export function statusOnInvalidate(): SummaryStatus {
    return "loading";
}

/** Next status when a fetch fails: earlier data stays, but is marked stale. */
export function statusOnFetchError(prev: SummaryStatus): SummaryStatus {
    return hasSummaryData(prev) ? "stale" : "error";
}

export interface PortfolioTotals {
    /** ak-rrrr: a LOWER BOUND when `partial` (unpriced types add ≥ 0). */
    currentValue: number;
    invested: number;
    /** null when any type is unpriced: P&L over an unknown value is unknown. */
    profit: number | null;
    profitPct: number | null;
    /** ak-rrrr (BE ak-0qi7): some type's current value is unknown. */
    partial: boolean;
    /** Holdings with no price across the unpriced types. */
    unpricedHoldings: number;
    /** Holdings valued at a last-known price. */
    staleHoldings: number;
    /** Oldest stale price time across types, or null. */
    priceAsOf: string | null;
    /** ak-0m23: EPF is unknown because an employer share was never recorded (not a price). */
    employerShareMissing: boolean;
    /** ak-0m23 review M1: some type's cost is unknown, so `invested` is a LOWER BOUND. */
    investedPartial: boolean;
}

// ── ak-rrrr: null-aware MSN summary (BE ak-0qi7 contract) ───────────────────
// currentValue / changeAmount / changePercent are null TOGETHER when any
// holding in that type is unpriced (or valuation failed); totalValue
// (invested) is always the full amount. Never coerce null to 0.

export interface MsnSummaryView {
    invested: number;
    currentValue: number | null;
    change: number | null;
    changePct: number | null;
    unpricedCount: number;
    staleCount: number;
    priceAsOf: string | null;
}

const numOrNull = (v: unknown): number | null => {
    if (v === null || v === undefined || v === "") return null;
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
};
const count = (v: unknown): number => {
    const n = Number(v);
    return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
};

export function readMsnSummary(raw: unknown): MsnSummaryView {
    const s = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
    const invested = numOrNull(s.totalValue) ?? 0;
    const currentValue = numOrNull(s.currentValue);
    const unknown = currentValue === null && invested !== 0;
    return {
        invested,
        // A type with nothing invested is genuinely 0, not unknown.
        currentValue: invested === 0 ? (currentValue ?? 0) : currentValue,
        change: unknown ? null : (numOrNull(s.changeAmount) ?? (invested === 0 ? 0 : null)),
        changePct: unknown ? null : (numOrNull(s.changePercent) ?? null),
        unpricedCount: count(s.unpricedCount),
        staleCount: count(s.staleCount),
        priceAsOf: typeof s.priceAsOf === "string" && s.priceAsOf ? s.priceAsOf : null,
    };
}

// ── ak-rtwd: null-aware EPG summary (BE ak-z5md contract) ───────────────────
// Gold: when any holding has no rate, net and netProfit are null TOGETHER
// (unpricedCount > 0, rateMissing true); `invested` (Σ purchase cost, all
// holdings) is never null. EPF/PPF never send the flags. The old code did
// Number(net) || 0 and skipped the type at 0, so unpriced gold silently
// dropped out of every total, cost included. Never coerce null to 0.
export interface EpgSummaryView {
    /** Cost basis. Priced: the existing derivation (net − netProfit; PPF adds back unaccounted). Unpriced: BE `invested`;
     *  ak-0m23 review M1: null when the BE sends none (employer share unrecorded), never 0. */
    invested: number | null;
    /** null = unknown (unpriced). PPF includes unAccountedProfit. */
    currentValue: number | null;
    /** = netProfit; null when unknown. */
    change: number | null;
    changePct: number | null;
    /** Holdings with no rate (≥ 1 whenever the value is unknown). */
    unpricedCount: number;
    /** Priced and net 0: nothing held, skipped by totals (pre-existing rule). */
    empty: boolean;
    /** ak-0m23 (BE, Overseer D3): EPF unknown because a contribution's employer share was never recorded. */
    employerMissing: boolean;
}

/**
 * ak-zzgf: priced gold's cost = the BE `invested` (cost of all holdings,
 * never null). net and netProfit are each rounded down by the BE, so
 * net − netProfit is only a fallback for a payload without `invested`.
 */
export function goldInvested(raw: unknown, net: number, netProfit: number): number {
    const s = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
    return numOrNull(s.invested) ?? net - netProfit;
}

export function readEpgSummary(raw: unknown, key: string): EpgSummaryView {
    const s = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
    const net = numOrNull(s.net);
    const netProfit = numOrNull(s.netProfit);
    const unaccounted = numOrNull(s.unAccountedProfit) ?? 0;
    const flagged = count(s.unpricedCount);
    const absent = (k: string) => !(k in s) || s[k] === undefined;
    // EPF with no deposits returns {} (BE EPFService.fetchComplete): nothing
    // held, not unknown. Only the gold flags, or a value that IS present but
    // null / non-finite, make the value unknown.
    const employerMissing = s.employerMissing === true;
    if (flagged === 0 && s.rateMissing !== true && !employerMissing && absent("net") && absent("netProfit")) {
        return {invested: 0, currentValue: 0, change: 0, changePct: 0, unpricedCount: 0, empty: true, employerMissing: false};
    }
    const unknown = net === null || netProfit === null || flagged > 0 || s.rateMissing === true || employerMissing;
    if (unknown) {
        // ak-0m23: an unrecorded employer share is not an unpriced holding, so
        // it adds no "price unavailable" count unless a rate is missing too.
        const employerOnly = employerMissing && flagged === 0 && s.rateMissing !== true;
        // The BE cost keeps the money in Invested. ak-0m23 review M1: a cost the
        // BE sends as null (EPF employer share unrecorded) is unknown, never 0,
        // and totals mark Invested partial. A legacy payload WITHOUT the key
        // keeps the old rule (0 cost; the value total is still partial).
        return {
            invested: absent("invested") && !employerMissing ? 0 : numOrNull(s.invested),
            currentValue: null,
            change: null,
            changePct: null,
            unpricedCount: employerOnly ? 0 : Math.max(flagged, 1),
            empty: false,
            employerMissing,
        };
    }
    const isPpf = key === "ppf";
    const invested = isPpf ? net - (netProfit - unaccounted)
        : key === "gold" ? goldInvested(s, net, netProfit) : net - netProfit;
    const currentValue = isPpf ? net + unaccounted : net;
    return {
        invested,
        currentValue,
        change: netProfit,
        changePct: invested !== 0 ? (netProfit / invested) * 100 : 0,
        unpricedCount: 0,
        empty: net === 0,
        employerMissing: false,
    };
}

export const EMPLOYER_SHARE_NOTE = "EPF employer share not recorded";

/**
 * ak-0m23: why a partial total is partial: unpriced holdings and/or an
 * unrecorded EPF employer share. Falls back to the old wording.
 */
export function partialNote(t: Pick<PortfolioTotals, "unpricedHoldings" | "employerShareMissing">): string {
    const parts: string[] = [];
    if (t.unpricedHoldings > 0) parts.push(unpricedNote(t.unpricedHoldings));
    if (t.employerShareMissing) parts.push(EMPLOYER_SHARE_NOTE);
    return parts.length ? parts.join("; ") : unpricedNote(0);
}

/** "price unavailable for 1 holding" / "… for 3 holdings" ("for some holdings" when 0). */
export function unpricedNote(n: number): string {
    if (n <= 0) return "price unavailable for some holdings";
    return `price unavailable for ${n} holding${n === 1 ? "" : "s"}`;
}

/**
 * ak-j4wt: one holding's stale note. With priceOld (BE ak-k3z9) the stored
 * NAV is over 30 days old, so say so after the as-of date.
 */
export function rowStaleNote(s: {priceAsOf: string | null; priceOld: boolean}): string {
    const base = staleNote(s.priceAsOf);
    return s.priceOld ? `${base} · old price (over 30 days)` : base;
}

/** "prices as of 3 Dec, 15:30" (IST) or "prices may be stale" without a time. */
export function staleNote(priceAsOf: string | null): string {
    if (!priceAsOf) return "prices may be stale";
    const d = new Date(priceAsOf);
    if (Number.isNaN(d.getTime())) return `prices as of ${priceAsOf}`;
    const hasTime = /T\d{2}:\d{2}/.test(priceAsOf);
    const fmt = new Intl.DateTimeFormat("en-IN", hasTime
        ? {timeZone: "Asia/Kolkata", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hour12: false}
        : {timeZone: "UTC", day: "numeric", month: "short"});
    return `prices as of ${fmt.format(d)}`;
}

const olderOf = (a: string | null, b: string | null): string | null => {
    if (!a) return b;
    if (!b) return a;
    return Date.parse(a) <= Date.parse(b) ? a : b;
};

/**
 * Sums the six asset summaries. Formula preserved verbatim from the two
 * page-local copies it replaces (Home.derivePortfolio totals half and
 * WealthDigest.derivePortfolioTotal):
 * - MSN (mf/stocks/nps): invested = totalValue, current = currentValue,
 *   profit = changeAmount (lifetime P&L). Skipped when totalValue is 0.
 * - EPG (epf/gold): invested = net − netProfit, current = net.
 * - PPF: invested = net − (netProfit − unAccountedProfit),
 *   current = net + unAccountedProfit.
 * - EPG profit = netProfit. EPG assets skipped when net is 0 (priced).
 * - ak-rtwd: an unpriced EPG type (gold with no rate) adds its BE cost
 *   (`invested`) and marks the totals partial; its value is unknown.
 * - F&O is settled, not a holding → excluded.
 *
 * Callers MUST gate on readiness; this function cannot tell "not loaded"
 * from "genuinely empty".
 */
export function computePortfolioTotals(summaries: Record<string, unknown>): PortfolioTotals {
    let currentValue = 0;
    let invested = 0;
    let profit = 0;
    let partial = false;
    let unpricedHoldings = 0;
    let employerShareMissing = false;
    let investedPartial = false;
    let staleHoldings = 0;
    let priceAsOf: string | null = null;

    MSN_SUMMARY_KEYS.forEach((k) => {
        if (!summaries[k]) return;
        const v = readMsnSummary(summaries[k]);
        if (v.invested === 0) return;
        invested += v.invested;
        staleHoldings += v.staleCount;
        priceAsOf = olderOf(priceAsOf, v.priceAsOf);
        // ak-rrrr: an unpriced type adds an UNKNOWN (≥ 0) value. Never 0.
        if (v.currentValue === null) {
            partial = true;
            unpricedHoldings += v.unpricedCount;
            return;
        }
        currentValue += v.currentValue;
        profit += v.change ?? 0;
    });

    EPG_SUMMARY_KEYS.forEach((k) => {
        if (!summaries[k]) return;
        const v = readEpgSummary(summaries[k], k);
        if (v.empty) return;
        if (v.invested === null) investedPartial = true;
        else invested += v.invested;
        // ak-rtwd (BE ak-z5md): unpriced gold adds its COST but an unknown
        // (≥ 0) value, exactly like an unpriced MSN type. Never ₹0.
        if (v.currentValue === null) {
            partial = true;
            unpricedHoldings += v.unpricedCount;
            if (v.employerMissing) employerShareMissing = true;
            return;
        }
        currentValue += v.currentValue;
        profit += v.change ?? 0;
    });

    if (partial) {
        return {currentValue, invested, profit: null, profitPct: null, partial, unpricedHoldings, staleHoldings, priceAsOf, employerShareMissing, investedPartial};
    }
    const profitPct = invested !== 0 ? (profit / invested) * 100 : 0;
    return {currentValue, invested, profit, profitPct, partial, unpricedHoldings, staleHoldings, priceAsOf, employerShareMissing, investedPartial};
}

/**
 * The gate every portfolio-total consumer uses: totals only when all six
 * summaries have loaded, otherwise null (render "—").
 */
export function portfolioTotalsIfReady(
    status: SummaryStatusMap,
    summaries: Record<string, unknown>,
): PortfolioTotals | null {
    return summariesReadiness(status) === "ready" ? computePortfolioTotals(summaries) : null;
}

/**
 * ak-4wg4: one asset page's hero. The context seeds every summary with
 * zeros, so until the first fetch lands (or after it fails) the page must
 * show "—" and a note, never "₹0.00" / "+0.00%" / "No deposits yet".
 */
export type AssetHeroGate = "ready" | "loading" | "error";

export function assetHeroGate(s: SummaryStatus | undefined): AssetHeroGate {
    if (s !== undefined && hasSummaryData(s)) return "ready";
    return s === "error" ? "error" : "loading";
}

export const HERO_LOADING_NOTE = "Loading…";
export const HERO_ERROR_NOTE = "Couldn't load these numbers.";
