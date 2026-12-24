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

export type XirrReason = "has_sales" | "undefined" | "error" | "unpriced" | "valuation_pending" | "value_unknown" | null;

const XIRR_REASONS: ReadonlySet<string> = new Set(["has_sales", "undefined", "error", "unpriced", "valuation_pending", "value_unknown"]);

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
        // EPF/PPF balance unknown (BE ak-kbkl / ak-otmy: a month's interest rate is missing).
        case "value_unknown": return "XIRR can't be worked out: the balance couldn't be calculated";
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

/**
 * ak-z3w8: what a row is. 'review' rows come from three BE lists, shown as
 * separate groups: discrepancies (quantities differ), missingInKite (a lot
 * Kite doesn't report) and notInsertable (in Kite, no average price, so it
 * can't be added).
 */
export type KiteChangeKind = "add" | "differs" | "missing" | "unpriced";

export interface KiteChange {
    symbol: string;
    action: "add" | "review";
    kind: KiteChangeKind;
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
    differsCount: number;
    missingCount: number;
    unpricedCount: number;
}

const symbolsOf = (v: unknown): Set<string> =>
    new Set(Array.isArray(v) ? v.map((x) => str(obj(x).symbol)).filter((x): x is string => x !== null) : []);

const lot = (v: unknown): KiteLot | null => {
    const o = obj(v);
    const qty = numOrNull(o.qty);
    return qty === null ? null : {qty, avg: numOrNull(o.avg)};
};

export function readKitePlan(body: unknown): KitePlan {
    const o = obj(body);
    const missing = symbolsOf(o.missingInKite);
    const unpriced = symbolsOf(o.notInsertable);
    const differs = symbolsOf(o.discrepancies);
    const changes: KiteChange[] = [];
    if (Array.isArray(o.changes)) {
        for (const c of o.changes) {
            const x = obj(c);
            const symbol = str(x.symbol);
            const action = x.action === "add" || x.action === "review" ? x.action : null;
            if (!symbol || !action) continue;
            const before = lot(x.before);
            const after = lot(x.after);
            // The BE lists say which group a review row is in; without them
            // (older BE) its shape does: no 'before' = in Kite only (no
            // price), Kite quantity 0 = not in Kite.
            let kind: KiteChangeKind = "add";
            if (action === "review") {
                if (differs.has(symbol)) kind = "differs";
                else if (missing.has(symbol)) kind = "missing";
                else if (unpriced.has(symbol)) kind = "unpriced";
                else if (before === null) kind = "unpriced";
                else if (after !== null && after.qty === 0) kind = "missing";
                else kind = "differs";
            }
            changes.push({symbol, action, kind, before, after, lotNote: str(x.lotNote)});
        }
    }
    const token = str(o.token) ?? str(o.planSha256);
    const total = numOrNull(o.totalHoldings);
    const count = (k: KiteChangeKind) => changes.filter((c) => c.kind === k).length;
    return {
        changes,
        token,
        totalHoldings: total,
        addCount: count("add"),
        reviewCount: changes.filter((c) => c.action === "review").length,
        differsCount: count("differs"),
        missingCount: count("missing"),
        unpricedCount: count("unpriced"),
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

/**
 * "Added 2 holdings from Kite." from the apply 200 body, plus (ak-z3w8) how
 * many still need review: counts only, never names, quantities or amounts.
 */
export function kiteAppliedText(body: unknown): string {
    const o = obj(body);
    const n = numOrNull(o.inserted);
    const len = (v: unknown) => (Array.isArray(v) ? v.length : 0);
    const differ = len(o.discrepancies);
    const missing = len(o.missing_in_kite ?? o.missingInKite);
    const head = n === null ? "Kite sync applied."
        : n === 0 ? "Nothing new to add from Kite."
            : `Added ${n} holding${n === 1 ? "" : "s"} from Kite.`;
    const parts: string[] = [];
    if (differ) parts.push(`${differ} ${differ === 1 ? "differs" : "differ"} from Kite`);
    if (missing) parts.push(`${missing} ${missing === 1 ? "isn't" : "aren't"} in Kite`);
    return parts.length ? `${head} ${parts.join(" and ")}; review in Stocks.` : head;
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
