// ak-52lq: readers for the ak-54l6 BE fields. Pure; covered by
// serverInvestments.check.ts. Every reader says whether the BE sent the
// field (`present`) so pages can fall back while the BE is older.

const numOrNull = (v: unknown): number | null => {
    if (v === null || v === undefined || v === "") return null;
    const n = typeof v === "number" ? v : Number(v);
    return Number.isFinite(n) ? n : null;
};
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === "object" ? v as Record<string, unknown> : {});
const str = (v: unknown): string | null => (typeof v === "string" && v ? v : null);

// ── 1. day change (fetchSummary Stocks / Mutual_Funds / NPS) ──────────────

export interface DayChangeView {
    /** The BE sent the ak-54l6 fields. */
    present: boolean;
    /** null = unknown (never 0). */
    amount: number | null;
    percent: number | null;
    known: boolean;
    unknownCount: number;
}

const UNKNOWN_DAY: DayChangeView = {present: false, amount: null, percent: null, known: false, unknownCount: 0};

export function readDayChange(summary: unknown): DayChangeView {
    const s = obj(summary);
    if (!("dayChangeKnown" in s) && !("dayChangeAmount" in s)) return UNKNOWN_DAY;
    const amount = numOrNull(s.dayChangeAmount);
    const known = s.dayChangeKnown === true && amount !== null;
    const unknownCount = Math.max(0, Math.floor(numOrNull(s.dayChangeUnknownCount) ?? 0));
    return {
        present: true,
        amount: known ? amount : null,
        percent: known ? numOrNull(s.dayChangePercent) : null,
        known,
        unknownCount,
    };
}

/**
 * Portfolio day change = Σ dayChangeAmount over Stocks + MF + NPS (EPF/PPF/
 * Gold have no daily price move). Unknown if any of the three is unknown.
 * % = Σ amount / Σ (currentValue − amount), per the ak-54l6 contract.
 * `present` only when all three summaries carry the fields.
 */
export function portfolioDayChange(summaries: unknown[]): DayChangeView & {unknownAssets: number} {
    const views = summaries.map(readDayChange);
    const present = views.length > 0 && views.every((v) => v.present);
    if (!present) return {...UNKNOWN_DAY, unknownAssets: 0};
    const unknownAssets = views.filter((v) => !v.known).length;
    const unknownCount = views.reduce((n, v) => n + v.unknownCount, 0);
    if (unknownAssets > 0) {
        return {present, amount: null, percent: null, known: false, unknownCount, unknownAssets};
    }
    let amount = 0;
    let base = 0;
    let baseKnown = true;
    summaries.forEach((s, i) => {
        const a = views[i].amount as number;
        amount += a;
        const cv = numOrNull(obj(s).currentValue);
        const invested = numOrNull(obj(s).totalValue) ?? 0;
        if (cv === null) {
            // Nothing held → genuinely 0 base; otherwise the base is unknown.
            if (invested !== 0) baseKnown = false;
            return;
        }
        base += cv - a;
    });
    amount = Math.round(amount * 100) / 100;
    const percent = baseKnown && base > 0 ? Math.round((amount / base) * 10000) / 100 : null;
    return {present, amount, percent, known: true, unknownCount, unknownAssets};
}

// ── 2. XIRR (fetchCompleteEPG EPF / PF / Gold) ──────────────────────────────

export type XirrReason = "has_sales" | "undefined" | "error" | "unpriced" | "valuation_pending" | null;

const XIRR_REASONS: ReadonlySet<string> = new Set(["has_sales", "undefined", "error", "unpriced", "valuation_pending"]);

export interface XirrView {
    present: boolean;
    xirr: number | null;
    asOf: string | null;
    cashflowCount: number;
    reason: XirrReason;
}

export function readXirr(epg: unknown): XirrView {
    const s = obj(epg);
    if (!("xirr" in s)) return {present: false, xirr: null, asOf: null, cashflowCount: 0, reason: null};
    const r = s.xirrReason;
    const reason: XirrReason = typeof r === "string" && XIRR_REASONS.has(r) ? (r as XirrReason) : null;
    return {
        present: true,
        xirr: numOrNull(s.xirr),
        asOf: str(s.xirrAsOf),
        cashflowCount: Math.max(0, Math.floor(numOrNull(s.cashflowCount) ?? 0)),
        reason,
    };
}

/** Tooltip for the XIRR metric. */
export function xirrTitle(v: XirrView): string {
    if (v.xirr !== null) {
        return `Money-weighted annual return (XIRR) over ${v.cashflowCount} cash flows${v.asOf ? `, as of ${v.asOf}` : ""}`;
    }
    switch (v.reason) {
        case "has_sales": return "XIRR isn't shown: sales are recorded, so the deposit history alone can't give it";
        case "undefined": return "XIRR can't be worked out yet (not enough history)";
        case "error": return "XIRR couldn't be worked out";
        // Gold (BE ak-z5md): no gold rate, so no current value to return to.
        case "unpriced": return "Gold rate unavailable";
        // Gold before ak-z5md deploys: held back until the valuation fix.
        case "valuation_pending": return "Gold return available after the valuation fix";
        default: return "XIRR not available";
    }
}

// ── 3. data freshness (GET /dataFreshness) ──────────────────────────────────

export interface FreshnessSource {
    key: string;
    label: string;
    asset: string | null;
    updatedAt: string | null;
    stale: boolean;
    notUpdatingSince: string | null;
    jobStopped: boolean;
}

export function readFreshness(body: unknown): FreshnessSource[] {
    const raw = obj(body).sources;
    if (!Array.isArray(raw)) return [];
    const out: FreshnessSource[] = [];
    for (const r of raw) {
        const o = obj(r);
        const key = str(o.key);
        if (!key) continue;
        out.push({
            key,
            label: str(o.label) ?? key,
            asset: str(o.asset),
            updatedAt: str(o.updatedAt),
            stale: o.stale === true,
            notUpdatingSince: str(o.notUpdatingSince),
            jobStopped: obj(o.job).stopped === true,
        });
    }
    return out;
}

/** Stale sources, optionally only those for one BE asset (e.g. "EPF", "PF", "Mutual_Funds"). */
export function staleSources(sources: FreshnessSource[], asset?: string): FreshnessSource[] {
    return sources.filter((s) => s.stale && (asset === undefined || s.asset === asset));
}

const istDay = (iso: string): string => {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return iso;
    return new Intl.DateTimeFormat("en-IN", {timeZone: "Asia/Kolkata", day: "numeric", month: "short", year: "numeric"}).format(d);
};

/** "Gold rates not updating since 3 Dec 2026" / "… have never updated". */
export function notUpdatingText(s: FreshnessSource): string {
    const since = s.notUpdatingSince ?? s.updatedAt;
    const base = since ? `${s.label}: not updating since ${istDay(since)}` : `${s.label}: never updated`;
    return s.jobStopped ? `${base} (the job has stopped after repeated failures)` : base;
}

// ── 4. Kite sync preview → apply ────────────────────────────────────────────

export interface KiteLot {
    qty: number;
    /** null on 'review' rows (the BE compares quantities only). */
    avg: number | null;
}

export interface KiteChange {
    symbol: string;
    action: "add" | "review";
    before: KiteLot | null;
    after: KiteLot | null;
    lotNote: string | null;
}

export interface KitePlan {
    changes: KiteChange[];
    token: string | null;
    totalHoldings: number | null;
    addCount: number;
    reviewCount: number;
}

const lot = (v: unknown): KiteLot | null => {
    const o = obj(v);
    const qty = numOrNull(o.qty);
    return qty === null ? null : {qty, avg: numOrNull(o.avg)};
};

export function readKitePlan(body: unknown): KitePlan {
    const o = obj(body);
    const changes: KiteChange[] = [];
    if (Array.isArray(o.changes)) {
        for (const c of o.changes) {
            const x = obj(c);
            const symbol = str(x.symbol);
            const action = x.action === "add" || x.action === "review" ? x.action : null;
            if (!symbol || !action) continue;
            changes.push({symbol, action, before: lot(x.before), after: lot(x.after), lotNote: str(x.lotNote)});
        }
    }
    const token = str(o.token) ?? str(o.planSha256);
    const total = numOrNull(o.totalHoldings);
    return {
        changes,
        token,
        totalHoldings: total,
        addCount: changes.filter((c) => c.action === "add").length,
        reviewCount: changes.filter((c) => c.action === "review").length,
    };
}

/** What an apply error means for the dialog. */
export type KiteApplyOutcome =
    | {kind: "plan_changed"; plan: KitePlan}
    | {kind: "reconnect"}
    | {kind: "error"; message: string};

export function kiteApplyError(e: unknown): KiteApplyOutcome {
    const res = obj(obj(e).response);
    const data = obj(res.data);
    if (res.status === 409 && data.error === "plan_changed") return {kind: "plan_changed", plan: readKitePlan(data.preview)};
    if (data.reconnect_required === true || res.status === 401) return {kind: "reconnect"};
    if (res.status === 400) return {kind: "error", message: "The sync plan was missing. Preview again."};
    return {kind: "error", message: "Couldn't apply the Kite sync. Nothing was changed. Try again."};
}

/** "Added 2 holdings from Kite." from the apply 200 body. */
export function kiteAppliedText(body: unknown): string {
    const n = numOrNull(obj(body).inserted);
    if (n === null) return "Kite sync applied.";
    if (n === 0) return "Nothing new to add from Kite.";
    return `Added ${n} holding${n === 1 ? "" : "s"} from Kite.`;
}

/**
 * EPF/PPF/Gold return metric: the BE XIRR when sent (ak-54l6; null →
 * "—" with the reason), else the older FE figure (CAGR for EPF/PPF,
 * simple Return for Gold) so an older BE still shows something.
 */
export function epgReturnMetric(
    asset: "epf" | "ppf" | "gold",
    epg: unknown,
    fallbackPercent: number | null,
): {label: string; percent: number | null; title: string} {
    const x = readXirr(epg);
    if (x.present) return {label: "XIRR", percent: x.xirr, title: xirrTitle(x)};
    return asset === "gold"
        ? {label: "Return", percent: fallbackPercent, title: "Profit as a share of the amount invested (not annualised)"}
        : {label: "CAGR", percent: fallbackPercent, title: "Annualised from the first deposit (treats every deposit as made on day one)"};
}
