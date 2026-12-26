// Broker (Kite) holdings helpers — ak-9we / ak-yz9c fold-in.
//
// The dashboard row carries optional broker fields (see `MSNListResponse`). They are
// absent for MF / NPS / manually added securities, so every reader must tolerate
// `undefined`.
//
// ACCOUNTING RULES encoded here (do not bypass these helpers in components):
//
//  1. `buyQuant` is DB-truthed SETTLED quantity (statement-derived, unchanged).
//     `t1_qty` is broker-reported bought-but-unsettled (T+1 window).
//     `total_qty` is BE-emitted blended (settled + T+1), the single source of
//     truth for the blended position on Kite-enriched rows — helpers prefer
//     it over recomputing settled + t1.
//
//  2. P&L for KITE-ENRICHED (STOCK) ROWS folds T+1 shares into the totals
//     via BE-computed row-level `invested` / `unrealized_pnl` /
//     `current_value` / `day_change_amount`. **Renderers must CONSUME these
//     BE fields (via `getRowInvested` / `getRowCurrentValue` / etc.), never
//     recompute them locally** — recomputing re-introduces the divergent-
//     derivation class Path A was designed to kill, and breaks Overseer's
//     reconcile-test invariant (top-line Change == Σ per-row unrealized_pnl,
//     which only holds when both sides read the same BE source). MF / NPS /
//     manually-added rows (no BE fold fields) keep statement compute via
//     the helpers' fallback path — automatic scoping. This rule SUPERSEDED
//     the earlier "settled-only P&L" invariant on 2026-09-11 (ak-yz9c fold-
//     in, per 2026-09-04 flatten-on-sync policy). See
//     `MSNListResponse.buyPrice` comment in `interfaces.ts` for the full
//     three-anchor policy chain (pre-2026-09-04 / 2026-09-04 / 2026-09-11).
//
//  3. Broker's `average_price` is now AUTHORITATIVE for KITE-ENRICHED stock
//     cost basis (post-2026-09-11 ak-yz9c). `buyPrice` remains DB-
//     authoritative for the statement pipeline but is display-advisory on
//     the Kite view. `getCostBasisDivergence` still surfaces the delta as a
//     cross-check hint on rows where broker and statement diverge —
//     informational, does not feed any math. BE-side verification of Kite's
//     blended-avg semantic (Kite docs + T+2 empirical) recorded in
//     `Akkountant-v2/tests/test_kite_holdings_fields.py` module docstring;
//     see there for the authority citation.
import {MSNListResponse} from "./interfaces.ts";
import {isMoneyMasked, MONEY_DIGITS_MASK} from "../components/WealthDigest/formatters.ts";

/** Broker average-price divergence (fraction) at/above which we surface a cross-check hint. */
export const COST_BASIS_DIVERGENCE_THRESHOLD_PCT = 1;

const toFiniteNumber = (value: unknown): number => {
    const parsed = typeof value === "number" ? value : Number(value);
    return Number.isFinite(parsed) ? parsed : 0;
};

/**
 * ak-rrrr: a usable number. null / undefined / "" are MISSING, not 0
 * (Number(null) is 0, which made an unknown price or day change read as
 * ₹0 / flat). BE ak-0qi7 now sends null for unpriced and stale rows.
 */
export const isPresentNumber = (value: unknown): boolean =>
    value !== null && value !== undefined && value !== "" && Number.isFinite(Number(value));

/**
 * ak-rrrr: the row has no usable price (BE unpriced, a feed error, or a null
 * price). A STALE row (BE stale: true) is priced at its last-known price even
 * though the BE stale card always carries `error` too (holding_valuation
 * stale_rate_card), so `error` alone must not mark it unpriced.
 */
/**
 * ak-owvz (BE ak-9jnr): the lot's share count is unknown (a split/bonus was
 * recorded after a trade across it was merged), or the quantity itself is
 * missing. Value and P&L can't be worked out, so the row reads as unknown.
 */
export const isUnitsUnknown = (row: MSNListResponse): boolean =>
    (row as {unitsUnknown?: unknown})?.unitsUnknown === true
    || row?.info?.error === "UNITS_UNKNOWN"
    || !isPresentNumber(row?.buyQuant);

export const UNITS_UNKNOWN_LABEL = "Share count unknown";
export const UNITS_UNKNOWN_NOTE =
    "Your lot's share count is unknown after a split/bonus. Review it with Kite sync.";
export const PRICE_UNAVAILABLE_LABEL = "Price unavailable";
export const PRICE_UNAVAILABLE_NOTE = "Live price could not be fetched from the data provider for this security.";

/** ak-owvz: why an unpriced row has no value: label + tooltip/note. */
export const unpricedReason = (row: MSNListResponse): {label: string; note: string} =>
    isUnitsUnknown(row)
        ? {label: UNITS_UNKNOWN_LABEL, note: UNITS_UNKNOWN_NOTE}
        : {label: PRICE_UNAVAILABLE_LABEL, note: PRICE_UNAVAILABLE_NOTE};

export const isRowUnpriced = (row: MSNListResponse, price: unknown): boolean =>
    isUnitsUnknown(row)
    || row?.info?.unpriced === true
    || (row?.info?.stale !== true && Boolean(row?.info?.error))
    || !isPresentNumber(price);

/** ak-rrrr: valued at a last-known price (BE stale: true + priceAsOf). */
export const getRowStale = (row: MSNListResponse): {stale: boolean; priceAsOf: string | null} => ({
    stale: row?.info?.stale === true,
    priceAsOf: typeof row?.info?.priceAsOf === "string" && row.info.priceAsOf ? row.info.priceAsOf : null,
});

/** Settled/demat quantity — the quantity our cost basis covers. */
export const getSettledQuantity = (row: MSNListResponse): number => toFiniteNumber(row?.buyQuant);

/** Bought but not yet settled (T+1 window). 0 when the broker did not report it. */
export const getT1Quantity = (row: MSNListResponse): number =>
    Math.max(0, toFiniteNumber(row?.t1_qty));

/**
 * Total committed position: settled + pending settlement.
 *
 * Prefers the BE-emitted `total_qty` (ak-yz9c fold-in, single source of truth
 * for blended qty when the row was Kite-enriched). Falls back to computing
 * from settled + T+1 for rows without `total_qty` (non-Kite MF/NPS, or
 * pre-fold-ship legacy rows).
 */
export const getTotalQuantity = (row: MSNListResponse): number => {
    const total = row?.total_qty;
    if (typeof total === "number" && Number.isFinite(total)) {
        return Math.max(0, total);
    }
    return getSettledQuantity(row) + getT1Quantity(row);
};

export const hasPendingSettlement = (row: MSNListResponse): boolean => getT1Quantity(row) > 0;

/**
 * Market value of the pending-settlement (T+1) shares.
 * Returns 0 when there is nothing pending or the live price is unusable — the caller
 * must not display a value derived from an errored price feed.
 */
export const getPendingValue = (row: MSNListResponse, lastPrice: number): number => {
    // ak-hpnu: a stale row is valued at its last-known price, so it keeps the T+1 value.
    if (row?.info?.error && row?.info?.stale !== true) return 0;
    const price = toFiniteNumber(lastPrice);
    if (price <= 0) return 0;
    return price * getT1Quantity(row);
};

// getTotalPendingValue / getTotalPendingQuantity removed in ak-yz9c — sole caller
// was the MSNSummary Pending (T+1) column that ak-yz9c retires (T+1 exposure now
// folds into portfolio totals via row-level `invested`/`current_value`, so a
// summary-column-level aggregate is no longer meaningful). Per-row `getPendingValue`
// stays for tooltip / detail contexts that still surface the pending sub-line.

// ─── Row-level P&L helpers (ak-yz9c fold-in) ─────────────────────────────────
//
// These helpers embody the CONSUME-NOT-RECOMPUTE principle for row-level P&L
// under Path A: when the BE-emitted folded field is present (Kite-enriched
// stock rows), read it verbatim; when absent (MF / NPS / manually-added
// rows), fall back to statement compute. Renderers call the helpers and
// never branch on Kite-vs-not themselves — the helpers' present/absent
// dispatch is the scoping mechanism.
//
// Why consume, not re-derive: Path A puts BE as the source of truth for
// money math. Re-computing `average_price × total_qty` on the client re-
// introduces the divergent-derivation class Path A was designed to kill,
// and breaks Overseer's reconcile invariant (top-line Change == Σ per-row
// unrealized_pnl only holds when both sides read the SAME BE source).
// Rounding drift matters too: BE Decimal vs FE toLocaleString diverges by
// paise on unfriendly numbers, which fails the reconcile by construction.
//
// Same shape as `getTotalQuantity`'s prefer-BE-`total_qty`-else-compute
// pattern from Commit 1 — proven pattern, replicated across the P&L axis.

/**
 * Row-level invested — BE-emitted `invested` for Kite-enriched stock rows;
 * statement compute (`buyPrice × settled_qty`) for MF/NPS/legacy rows.
 */
export const getRowInvested = (row: MSNListResponse): number => {
    if (typeof row?.invested === "number" && Number.isFinite(row.invested)) {
        return row.invested;
    }
    return toFiniteNumber(row?.buyPrice) * getSettledQuantity(row);
};

/** ak-owvz: like getRowInvested, but null when it would rest on a missing
 *  quantity / price (never a silent ₹0). A BE-emitted `invested` is used as is. */
export const getRowInvestedOrNull = (row: MSNListResponse): number | null => {
    if (typeof row?.invested === "number" && Number.isFinite(row.invested)) return row.invested;
    if (!isPresentNumber(row?.buyQuant) || !isPresentNumber(row?.buyPrice)) return null;
    return getRowInvested(row);
};

/**
 * Row-level current market value — BE-emitted `current_value` (folded,
 * `last_price × total_qty` including T+1) for Kite-enriched stock rows;
 * live-feed compute (`lastPrice × settled_qty`) for MF/NPS/legacy rows.
 * Returns 0 when a fallback row's price is unusable (0 / errored feed).
 *
 * ak-jv24: a Kite row with no broker price has `current_value: null` but
 * still a BE `invested` over total_qty (settled + T+1). Value it on the
 * same quantity, or value and P&L come out low by the T+1 shares.
 */
export const getRowCurrentValue = (row: MSNListResponse, lastPrice: number): number => {
    if (typeof row?.current_value === "number" && Number.isFinite(row.current_value)) {
        return row.current_value;
    }
    const price = toFiniteNumber(lastPrice);
    if (price <= 0) return 0;
    const beInvested = typeof row?.invested === "number" && Number.isFinite(row.invested);
    return price * (beInvested ? getTotalQuantity(row) : getSettledQuantity(row));
};

/** ak-jv24: Kite gave no usable price for this held position. */
export const isKiteUnpriced = (row: MSNListResponse): boolean => row?.kite_unpriced === true;

/**
 * Row-level unrealized P&L — BE-emitted `unrealized_pnl` (folded) for
 * Kite-enriched stock rows; `(lastPrice − buyPrice) × settled_qty` for
 * MF/NPS/legacy rows (computed via getRowCurrentValue - getRowInvested,
 * which itself respects the same BE/fallback dispatch).
 */
export const getRowUnrealizedPnL = (row: MSNListResponse, lastPrice: number): number => {
    if (typeof row?.unrealized_pnl === "number" && Number.isFinite(row.unrealized_pnl)) {
        return row.unrealized_pnl;
    }
    return getRowCurrentValue(row, lastPrice) - getRowInvested(row);
};

/**
 * Whether the broker explicitly reported a KNOWN day-change for this row.
 * ak-4o41 BE contract: `day_change_known: false` is emitted when neither
 * today_open (preferred source) nor close_price (fallback) was available,
 * in which case `day_change_amount` / `day_change` are 0 by convention but
 * that 0 MEANS "unknown", NOT "flat today". Renderers must check this
 * flag before displaying a ₹0 — the two states look identical in the raw
 * numbers but mean opposite things to a reader.
 *
 * Absent field → legacy row (pre ak-4o41); assume known for backward-compat
 * (the existing all-zero-falls-back-to-market-feed heuristic in
 * `getDayChange` already covers the pre-flag ambiguity).
 */
export const isDayChangeKnown = (row: MSNListResponse): boolean =>
    row?.day_change_known !== false;

/**
 * Row-level absolute day P&L — BE-emitted `day_change_amount` (folded,
 * `total_qty × (last_price − close_price)`) for Kite-enriched stock rows;
 * null for rows without the field (MF/NPS render day change as a
 * percentage-only via `getDayChange` — no absolute number to fall back to).
 *
 * Returns null when BE explicitly reports `day_change_known: false` even
 * if `day_change_amount` is present — the number is a convention-zero,
 * not a real measurement, and rendering it as "₹0" conflates unknown with
 * flat. Caller shows "—" instead.
 */
export const getRowDayChangeAmount = (row: MSNListResponse): number | null => {
    if (!isDayChangeKnown(row)) return null;
    if (typeof row?.day_change_amount === "number" && Number.isFinite(row.day_change_amount)) {
        return row.day_change_amount;
    }
    return null;
};

export interface DayChange {
    /**
     * Absolute per-share day change in ₹, or null when the source only gives us a
     * percentage (MF / NPS feeds). Never fabricate a 0 here — the caller renders the
     * percentage alone instead of a misleading "₹0.00".
     */
    change: number | null;
    /** Day change in %. */
    changePercent: number;
    /** `broker` = Kite-computed passthrough, `market` = derived from the NSE/live feed. */
    source: "broker" | "market";
}

/**
 * Day change for a row, preferring the broker-provided values and falling back to the
 * live market feed we already render prices from. Returns null when neither is usable
 * (e.g. the price feed errored, OR BE explicitly reported `day_change_known: false`)
 * so the caller can render a neutral placeholder.
 *
 * The explicit-unknown gate (ak-4o41 flag) overrides the market-feed fallback: if BE
 * declares the broker-side signal unknown, we prefer "—" over manufacturing a number
 * from the live NSE feed — they're different data sources and conflating them
 * invites the "flat today vs. unknown" ambiguity this flag exists to kill.
 */
export const getDayChange = (row: MSNListResponse, fallbackPercent?: number): DayChange | null => {
    if (!isDayChangeKnown(row)) return null;
    const hasBrokerChange = row?.day_change !== undefined && Number.isFinite(Number(row.day_change));
    const hasBrokerPercent =
        row?.day_change_percentage !== undefined && Number.isFinite(Number(row.day_change_percentage));
    // The backend coerces values Kite omits to 0 (`holding.get(...) or 0`), so an
    // all-zero pair is indistinguishable from "not reported". Preferring it would
    // render a flat day next to a price the market feed shows as having moved, so
    // fall through to that feed instead — a genuinely flat day reads the same either way.
    const brokerReportedMovement =
        (hasBrokerChange && toFiniteNumber(row.day_change) !== 0) ||
        (hasBrokerPercent && toFiniteNumber(row.day_change_percentage) !== 0);

    if (brokerReportedMovement) {
        const change = toFiniteNumber(row.day_change);
        const closePrice = toFiniteNumber(row.close_price);
        // Derive whichever half the broker omitted; a 0 close price means we cannot.
        const changePercent = hasBrokerPercent
            ? toFiniteNumber(row.day_change_percentage)
            : closePrice > 0
                ? (change / closePrice) * 100
                : 0;
        return {change, changePercent, source: "broker"};
    }

    if (row?.info?.error) return null;

    // MF / NPS feeds carry no absolute change — report null rather than a fabricated ₹0.
    // ak-rrrr: null change / pChange (stale or unpriced rows) are UNKNOWN, not 0.
    const hasMarketChange = isPresentNumber(row?.info?.change);
    const marketChange = hasMarketChange ? toFiniteNumber(row.info.change) : null;
    const marketPercent = isPresentNumber(fallbackPercent)
        ? toFiniteNumber(fallbackPercent)
        : isPresentNumber(row?.info?.pChange) ? toFiniteNumber(row?.info?.pChange) : null;
    if (marketPercent === null) return null;
    if (!hasMarketChange && marketPercent === 0) return null;
    return {change: marketChange, changePercent: marketPercent, source: "market"};
};

export interface RowDayChangeDisplay {
    /** False → render "—" in neutral (explicit unknown, or no usable signal). */
    known: boolean;
    /** Row ₹ day change to show, or null when only a percentage is available. */
    amount: number | null;
    /** Day change % to show, or null when no % shares the amount's basis. */
    percent: number | null;
    /** The ONE sign that drives "+/−" on both numbers and the gain/loss colour. */
    direction: 1 | -1 | 0;
    /**
     * True when the market feed's % points the other way from the number we
     * show (both non-zero). The display stays on one source; callers add a
     * small "sources disagree" marker so the divergence isn't hidden.
     */
    sourcesDisagree: boolean;
}

const signOf = (n: number): 1 | -1 | 0 => (n > 0 ? 1 : n < 0 ? -1 : 0);

/**
 * ak-o8p5: single source of truth for a holding row's day-change display.
 *
 * The bug: the ₹ amount came from BE `day_change_amount`
 * (`total_qty × (last_price − close_price)`), while the % and the red/green
 * colour came from the market feed's `pChange` (whenever the broker's own
 * day_change was zero-coerced). The two use different bases, so a row could
 * read "+₹… (−…%)" in red.
 *
 * Rules:
 * 1. `day_change_known: false` → unknown ("—").
 * 2. BE-folded amount present → it is authoritative. The % is taken from the
 *    SAME basis: amount ÷ (total_qty × close_price). If that basis is missing,
 *    reuse the helper % only when its sign agrees with the amount; otherwise
 *    show no % rather than a contradicting one. Direction = sign(amount).
 * 3. Otherwise `getDayChange` (broker per-share, else market feed): amount =
 *    its per-share ₹ (null for MF/NPS), % = its percent. Direction = sign of
 *    the amount when it is non-zero, else sign of the %. If the two disagree
 *    the % is dropped.
 * 4. Nothing usable → unknown.
 * A zero direction (flat ₹) never borrows a signed % from another source.
 */
export const getRowDayChangeDisplay = (
    row: MSNListResponse,
    fallbackPercent?: number,
): RowDayChangeDisplay => {
    const unknown: RowDayChangeDisplay = {
        known: false, amount: null, percent: null, direction: 0, sourcesDisagree: false,
    };
    if (!isDayChangeKnown(row)) return unknown;

    const feedPercent =
        isPresentNumber(fallbackPercent)
            ? toFiniteNumber(fallbackPercent)
            : toFiniteNumber(row?.info?.pChange);
    const disagreesWith = (direction: 1 | -1 | 0): boolean =>
        direction !== 0 && signOf(feedPercent) !== 0 && signOf(feedPercent) !== direction;

    const helper = getDayChange(row, fallbackPercent);
    const folded = getRowDayChangeAmount(row);

    if (folded !== null) {
        const direction = signOf(folded);
        const qty = toFiniteNumber(row.total_qty);
        const close = toFiniteNumber(row.close_price);
        const hasBasis = qty > 0 && close > 0;
        let percent: number | null = null;
        if (hasBasis) {
            percent = (folded / (qty * close)) * 100;
        } else if (direction === 0) {
            // Flat ₹ with no basis: never pair it with a signed % from the feed.
            percent = null;
        } else if (helper && signOf(helper.changePercent) === direction) {
            percent = helper.changePercent;
        }
        return {known: true, amount: folded, percent, direction, sourcesDisagree: disagreesWith(direction)};
    }

    if (helper) {
        const amount = helper.change;
        const amountSign = amount !== null ? signOf(amount) : 0;
        const percentSign = signOf(helper.changePercent);
        const direction = amountSign !== 0 ? amountSign : percentSign;
        const conflict = amountSign !== 0 && percentSign !== 0 && amountSign !== percentSign;
        const percent = conflict ? null : helper.changePercent;
        return {
            known: true, amount, percent, direction,
            sourcesDisagree: conflict || disagreesWith(direction),
        };
    }

    if (isPresentNumber(fallbackPercent) && !row?.info?.error && row?.info?.stale !== true) {
        const p = toFiniteNumber(fallbackPercent);
        return {known: true, amount: null, percent: p, direction: signOf(p), sourcesDisagree: false};
    }
    return unknown;
};

export interface PledgeInfo {
    pledged: number;
    authorised: number;
}

/**
 * Collateral / authorised sub-line data. Returns null when the broker reported neither,
 * which is the common case. Deliberately does NOT compute a "free vs pledged" split of
 * our own quantity: how collateral relates to the settled quantity is broker-defined and
 * unconfirmed, so we report the raw pledged/authorised counts rather than invent a split.
 */
export const getPledgeInfo = (row: MSNListResponse): PledgeInfo | null => {
    const pledged = Math.max(0, toFiniteNumber(row?.collateral_quantity));
    const authorised = Math.max(0, toFiniteNumber(row?.authorised_quantity));
    if (pledged <= 0 && authorised <= 0) return null;
    return {pledged, authorised};
};

export interface CostBasisDivergence {
    /** DB-truthed statement-derived cost basis (display-advisory post-2026-09-11). */
    ours: number;
    /** Broker (Kite) average price — authoritative for Kite-view P&L post-2026-09-11. */
    broker: number;
    /** broker - ours, in ₹. */
    difference: number;
    /** Divergence relative to the statement basis, in %. */
    percent: number;
}

/**
 * Informational cross-check between the statement-derived cost basis and Kite's
 * broker average. Returns null unless both are usable and they diverge by more
 * than the threshold. Post-2026-09-11 (ak-yz9c), Kite avg is authoritative — this
 * helper still surfaces the delta as a visible hint on rows where broker and
 * statement diverge (typically after corporate actions), but the delta is
 * informational only and doesn't feed any math.
 */
export const getCostBasisDivergence = (row: MSNListResponse): CostBasisDivergence | null => {
    const ours = toFiniteNumber(row?.buyPrice);
    const broker = toFiniteNumber(row?.average_price);
    if (ours <= 0 || broker <= 0) return null;
    const difference = broker - ours;
    const percent = (difference / ours) * 100;
    if (Math.abs(percent) <= COST_BASIS_DIVERGENCE_THRESHOLD_PCT) return null;
    return {ours, broker, difference, percent};
};

/** ak-owvz: null / undefined / non-numeric → "—" (never throws, never "0"). */
export const formatQuantity = (quantity: number | null | undefined): string => {
    if (typeof quantity !== "number" || !Number.isFinite(quantity)) return "—";
    return Number.isInteger(quantity)
        ? quantity.toString()
        : quantity.toLocaleString("en-IN", {minimumFractionDigits: 2, maximumFractionDigits: 2});
};

/**
 * ak-d45q: trade units (fractional MF / NPS sells). Summing float units
 * leaves noise (0.1 + 0.2 = 0.30000000000000004); show at most 4 decimals,
 * trailing zeros dropped. Display only: the figures themselves are untouched.
 */
export const formatUnits = (quantity: number | null | undefined): string =>
    typeof quantity === "number" && Number.isFinite(quantity)
        ? quantity.toLocaleString("en-IN", {maximumFractionDigits: 4})
        : "—";

/**
 * ak-d45q: a units value off the wire as a number. A Decimal column
 * (sellQuant widened to Numeric(15,5)) serialises as a string ("1.50000"),
 * and `total += "1.50000"` would concatenate instead of add.
 * Non-numeric → NaN (renders "—"), never a silent 0.
 */
export const toUnits = (value: unknown): number =>
    typeof value === "number" ? value
        : typeof value === "string" && value.trim() !== "" ? Number(value)
            : NaN;

// ak-glom: honours the app-wide Hide amounts switch.
export const formatCurrency = (value: number): string =>
    isMoneyMasked() ? MONEY_DIGITS_MASK : !Number.isFinite(value) ? "—" : value.toLocaleString("en-IN", {minimumFractionDigits: 2, maximumFractionDigits: 2});

/** Tooltip copy for the T+1 badge — settlement is normal flow, so keep the tone neutral. */
export const buildT1Tooltip = (row: MSNListResponse, lastPrice: number): string => {
    const pending = getT1Quantity(row);
    const settled = getSettledQuantity(row);
    const pendingValue = getPendingValue(row, lastPrice);
    const valueSuffix = pendingValue > 0 ? ` (≈ ₹${formatCurrency(pendingValue)} at market)` : "";
    return (
        `${formatQuantity(pending)} share(s) purchased, pending demat settlement (T+1)${valueSuffix}. ` +
        `${formatQuantity(settled)} settled. Invested / P&L include these T+1 shares — ` +
        `Kite's broker-blended cost basis covers the full position (ak-yz9c fold-in).`
    );
};

/**
 * ak-4wg4: NPS row pricing. Value and P&L need only the current NAV; only
 * the 1W % needs last week's NAV. Before, a row missing `lastWeek` (or
 * `name`) kept price 0 and rendered ₹0 value / −100% P&L.
 *  - nav missing or ≤ 0 → price null (caller marks the row unpriced: "—")
 *  - lastWeek missing or ≤ 0 → weekChangePercent null (1W shows "—")
 */
export interface NpsRowPricing {
    name: string | null;
    price: number | null;
    weekChangePercent: number | null;
}

export const npsRowPricing = (info: {nav?: unknown; lastWeek?: unknown; name?: unknown} | null | undefined): NpsRowPricing => {
    const nav = isPresentNumber(info?.nav) ? Number(info?.nav) : NaN;
    const price = nav > 0 ? nav : null;
    const week = isPresentNumber(info?.lastWeek) ? Number(info?.lastWeek) : NaN;
    const weekChangePercent = price !== null && week > 0
        ? Number((((price - week) / week) * 100).toFixed(2))
        : null;
    const name = typeof info?.name === "string" && info.name.trim() ? info.name : null;
    return {name, price, weekChangePercent};
};

/**
 * ak-71dv slice 3 (D9, Overseer 12-23): NPS reads "vs last week" in both the
 * row (1W column) and the expanded detail, which compared to yesterday's NAV.
 * Per-unit ₹ change vs last week's NAV, plus the row's own 1W % (one basis,
 * so the two can't disagree). null when either NAV is missing.
 */
export const npsWeekChange = (info: {nav?: unknown; lastWeek?: unknown} | null | undefined): {change: number; pct: number} | null => {
    const {price, weekChangePercent} = npsRowPricing(info);
    if (price === null || weekChangePercent === null) return null;
    return {change: price - Number(info?.lastWeek), pct: weekChangePercent};
};
