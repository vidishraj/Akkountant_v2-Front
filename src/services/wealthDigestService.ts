import { API_BASE_URL, getFirebaseAuthHeader } from "./AxiosConfig.tsx";
import { reportIfSessionUnauthorized } from "./sessionExpiry.ts";

/**
 * Structured action item that WealthDigestTask emits. Backend produces these
 * from LLM output; FE renders each as an ActionCard.
 *
 * `id` is synthesized client-side in `normalizeDigest` (below) — the backend
 * schema has `additionalProperties: false` and declares only the semantic
 * fields, so we assign a stable index-based key per array so React reconciles
 * and the per-action done-state map has non-colliding keys. If the backend
 * ever gains a real server-issued id, drop the synthesis in normalizeDigest
 * and this field stops being FE-provided.
 */
export interface DigestAction {
  id: string;          // client-synthesized
  title: string;
  detail?: string;
  category: "cash" | "equity" | "debt" | "gold" | "other";
  priority: "high" | "medium" | "low";
}

/**
 * Structured "keep an eye on" item — a pointer at a holding or category the
 * digest wants the reader aware of.
 *
 * `id` is client-synthesized (see DigestAction). `investigate_target` is
 * optional-and-may-be-absent (not just null-able) — the backend schema does
 * not require it, so FE code must treat it as truly optional (`if (item.
 * investigate_target)` before rendering the link).
 */
export interface DigestWatchItem {
  id: string;          // client-synthesized
  title: string;
  detail?: string;
  severity: "info" | "warning" | "critical";
  investigate_target?: "stocks" | "mf" | "nps" | "epf" | "ppf" | "gold" | null;
}

/**
 * Structured news/context item — market-level context extracted from the
 * digest narrative that relates to specific holdings (or asset categories).
 *
 * `id` is client-synthesized. `timestamp` is optional — the backend does
 * not currently emit it; when it does (future BE extension), the NewsCard
 * component already renders it if present.
 */
export interface DigestNewsItem {
  id: string;          // client-synthesized
  headline: string;
  detail?: string;
  related_holdings?: string[];
  timestamp?: string;
  // ak-8bt3 (ak-71dv 12b): publisher + article link; null/absent on older
  // digests. Render only through utils/newsLink (http(s) re-check).
  source?: string | null;
  url?: string | null;
}

/**
 * Payload shape that GET /wealth-digest/latest and GET /wealth-digest?date=…
 * return. Wave 3 extends the shape with structured `actions`, `watch_items`,
 * and `news` arrays alongside the existing `text` narrative. Legacy digests
 * (pre-Wave-3 backend) return empty arrays for the new fields; the FE
 * degrades gracefully — narrative renders as-is, structured sections hide.
 */
export interface WealthDigest {
  date: string;                  // YYYY-MM-DD (IST calendar day)
  generated_at: string;          // ISO 8601 UTC
  text: string;                  // markdown body (existing)
  actions: DigestAction[];       // Wave 3 — empty for legacy
  watch_items: DigestWatchItem[]; // Wave 3 — empty for legacy
  news: DigestNewsItem[];        // Wave 3 — empty for legacy
  last_error: { at: string; message: string } | null;
  read_at: string | null;        // ISO 8601 UTC, or null if unread
}

/**
 * Reasons the wealth-digest endpoint can 4xx. Kept as a discriminated code
 * so the FE can special-case each state with the right UX:
 * - not_configured → full-page empty ("set env var")
 * - not_generated → dedicated first-run empty ("no digest yet")
 * - not_found → date-picker inline "no digest for this day"
 * - transient → banner with retry
 */
export type WealthDigestErrorCode =
  | "not_configured"      // WEALTH_DIGEST_USER_ID env not set for this user
  | "not_generated"       // user configured but no digest has ever been generated
  | "not_found"           // date given, no digest for that date
  | "transient";          // 5xx / network / unspecified

/**
 * Typed error thrown by every wealth-digest client fn on non-2xx. Callers can
 * `instanceof` + inspect `.code` to render the right state (not_configured →
 * full-page empty; not_found → date-picker "no digest for that day"; transient
 * → banner).
 */
export class WealthDigestError extends Error {
  constructor(
    public status: number,
    public code: WealthDigestErrorCode,
    message: string
  ) {
    super(message);
    this.name = "WealthDigestError";
  }
}

// ak-t7ax: resolve the X-Firebase-ID header value (JWT via getIdToken; no
// raw-uid fallback since ak-p612) via the shared AxiosConfig helper.
// Rejects if no user is authenticated — matches the pre-ak-t7ax contract.
async function getFirebaseAuth(): Promise<string> {
  const header = await getFirebaseAuthHeader();
  if (!header) throw new Error("User not authenticated");
  return header;
}

async function authedFetch(
  path: string,
  init: RequestInit = {}
): Promise<Response> {
  const authHeader = await getFirebaseAuth();
  const headers = new Headers(init.headers);
  headers.set("X-Firebase-ID", authHeader);
  if (init.body && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }
  const res = await fetch(`${API_BASE_URL}${path}`, { ...init, headers });
  // ak-p612: surface an expired session instead of empty digest tiles.
  if (res.status === 401) reportIfSessionUnauthorized(401);
  return res;
}

/**
 * Best-effort inference of the error code from the response. The backend
 * contract from ak-5vg is:
 *   - 404 (any endpoint) → the resource doesn't exist for the given date.
 *     Body is `{"error": "..."}` with no code field.
 *   - `error_code === "WEALTH_DIGEST_USER_ID_UNSET"` → env var missing.
 *   - Anything else → transient (5xx / network / unspecified).
 *
 * We prefer status-code inference for the 404 path (structural, doesn't
 * depend on the BE remembering to include a code) and body-code inference
 * for not-configured (semantic, distinct from every other 400). If either
 * signal is missing or the body isn't JSON, we fall back to transient so
 * the UI still has a code to render against.
 */
async function inferErrorCode(res: Response): Promise<WealthDigestErrorCode> {
  if (res.status === 404) {
    return "not_found";
  }
  try {
    const body = await res.json();
    if (body?.error_code === "WEALTH_DIGEST_USER_ID_UNSET") {
      return "not_configured";
    }
  } catch {
    // fall through
  }
  return "transient";
}

/**
 * Fetches the most recent digest (today's if it landed, else the latest
 * available). The nav-badge fetcher and the WealthDigest page both consume
 * this — one call, two consumers.
 *
 * On this endpoint specifically, a 404 means "the user has never had a
 * digest generated" (a first-run state), not "date not found" — so we
 * override the generic 404 → not_found mapping to not_generated here.
 * The archive endpoint keeps the generic mapping (there, 404 = specific
 * date has no digest, which is a normal outcome of scrubbing history).
 *
 * Legacy digests (BE Wave 3 hasn't landed yet) return without the
 * structured arrays; we default them to empty so downstream consumers
 * can iterate without null-checking.
 */
export async function fetchLatestDigest(): Promise<WealthDigest> {
  const res = await authedFetch("wealth-digest/latest");
  if (!res.ok) {
    // Endpoint-specific override: 404 on /latest means "no digest ever"
    // (first-run), which gets its own dedicated empty state.
    if (res.status === 404) {
      throw new WealthDigestError(
        404,
        "not_generated",
        "no digest has been generated yet"
      );
    }
    const code = await inferErrorCode(res);
    throw new WealthDigestError(
      res.status,
      code,
      `fetchLatestDigest failed: ${res.status}`
    );
  }
  const body = await res.json();
  return normalizeDigest(body);
}

/**
 * Normalizes a BE response by:
 * 1. Filling default values for missing top-level fields
 * 2. Coercing legacy digests (no structured arrays) to Wave 3 shape with
 *    empty arrays — so downstream renders don't null-check
 * 3. **Synthesizing a stable `id` on each structured item** — the backend
 *    schema (`additionalProperties: false`, id-less) intentionally owns the
 *    contract, so FE assigns a per-array index-based key at parse time.
 *    Order is stable across renders because the array is stored server-side
 *    verbatim; a re-fetch of the same digest returns the same order. Fixes
 *    the Wave 3 v1 defect where undefined ids collapsed the per-action
 *    done-state map (ticking one checkbox marked all actions).
 *
 * The prefix per array keeps ids globally unique across the digest so
 * cross-section React key collisions never fire either.
 */
function normalizeDigest(body: Partial<WealthDigest>): WealthDigest {
  const actions = Array.isArray(body.actions)
    ? body.actions.map((a, i) => ({ ...a, id: `action-${i}` }))
    : [];
  const watch_items = Array.isArray(body.watch_items)
    ? body.watch_items.map((w, i) => ({ ...w, id: `watch-${i}` }))
    : [];
  const news = Array.isArray(body.news)
    ? body.news.map((n, i) => ({ ...n, id: `news-${i}` }))
    : [];
  return {
    date: body.date ?? "",
    generated_at: body.generated_at ?? "",
    text: body.text ?? "",
    actions,
    watch_items,
    news,
    last_error: body.last_error ?? null,
    read_at: body.read_at ?? null,
  };
}

/**
 * Fetches a digest for a specific calendar date (YYYY-MM-DD, IST). The archive
 * modal uses this. 404 → not_found (render "no digest for this day" in the
 * modal); other non-2xx → transient banner.
 */
export async function fetchDigestByDate(date: string): Promise<WealthDigest> {
  const res = await authedFetch(
    `wealth-digest?date=${encodeURIComponent(date)}`
  );
  if (!res.ok) {
    const code = await inferErrorCode(res);
    throw new WealthDigestError(
      res.status,
      code,
      `fetchDigestByDate(${date}) failed: ${res.status}`
    );
  }
  return normalizeDigest(await res.json());
}

/**
 * Records that the user has read the digest identified by `date`. Backend
 * updates the user's `wealth_digest_last_read_at` column. Server returns 200
 * with an updated WealthDigest (with `read_at` populated). Optimistic-clear
 * on FE; if this rejects, the caller reverts.
 */
export async function markDigestRead(date: string): Promise<WealthDigest> {
  const res = await authedFetch("wealth-digest/mark-read", {
    method: "POST",
    body: JSON.stringify({ date }),
  });
  if (!res.ok) {
    const code = await inferErrorCode(res);
    throw new WealthDigestError(
      res.status,
      code,
      `markDigestRead(${date}) failed: ${res.status}`
    );
  }
  return normalizeDigest(await res.json());
}

/**
 * Re-export of the pure PortfolioTrendPoint shape — see
 * `wealthDigestNormalizers.ts`. The normalizer lives in its own
 * Firebase-free module so holdings.check.ts can assert against it without
 * pulling the auth bootstrap.
 *
 * Wire-name history (ak-uqjz):
 *   BE wire field is `total_value` (authoritative — see
 *   portfolio_history_aggregator.py). `portfolio_value` / `value` are
 *   retained as defensive legacy aliases inside the normalizer.
 */
export type { PortfolioTrendPoint } from "./wealthDigestNormalizers";
import {
  istDateDaysAgo,
  readSnapshotRows,
  TREND_ALL_DAYS,
  TREND_LEAD_IN_DAYS,
  type SnapshotRow,
} from "../utils/snapshotTrend";
export type { AllAssetTrend, AllAssetTrendPoint } from "../utils/snapshotTrend";

/**
 * ak-52lq: rows for the all-asset portfolio value trend (replaces the
 * stocks-only /investment-snapshot/history chart). Contract:
 *   GET /fetchInvestmentSnapshots?dateFrom=YYYY-MM-DD
 *   → {snapshots: [{date, investmentType, totalInvested, currentValue,
 *                   profit, profitPercent}, ...]}   (one row per date × asset)
 * Fetches TREND_LEAD_IN_DAYS before the window so the aggregator knows
 * what was held at the window's left edge; aggregate with
 * `aggregateSnapshotTrend(rows, {held, windowStart})` (hooks/useAllAssetTrend).
 *
 * 404 → no rows (safe no-op); any other non-2xx → `WealthDigestError`.
 */
/**
 * ak-xaoh review m4: the whole-history payload, kept for ALL_CACHE_MS so
 * switching 3Y / 5Y / All (and back to a shorter range) slices it instead of
 * refetching. Snapshots are written nightly, so a few minutes is safe. A failed
 * fetch is not cached.
 */
const ALL_CACHE_MS = 10 * 60_000;
let allRowsCache: { at: number; rows: Promise<SnapshotRow[]> } | null = null;

/** fkqi review B-m1: dropped on a real sign-out, beside the request cache. */
export function resetWealthDigestCache(): void {
  allRowsCache = null;
}

async function fetchAllSnapshotRows(): Promise<SnapshotRow[]> {
  const res = await authedFetch("fetchInvestmentSnapshots");
  if (res.status === 404) return [];
  if (!res.ok) {
    throw new WealthDigestError(
      res.status,
      "transient",
      `fetchSnapshotRows failed: ${res.status}`
    );
  }
  return readSnapshotRows(await res.json());
}

function cachedAllRows(): Promise<SnapshotRow[]> | null {
  return allRowsCache && Date.now() - allRowsCache.at < ALL_CACHE_MS
    ? allRowsCache.rows
    : null;
}

export async function fetchSnapshotRows(
  days = 90
): Promise<{ rows: SnapshotRow[]; windowStart: string }> {
  // ak-xaoh: days = TREND_ALL_DAYS (0) → the whole history (no dateFrom, no window).
  if (days === TREND_ALL_DAYS) {
    let rows = cachedAllRows();
    if (!rows) {
      rows = fetchAllSnapshotRows();
      const entry = { at: Date.now(), rows };
      allRowsCache = entry;
      rows.catch(() => {
        if (allRowsCache === entry) allRowsCache = null;
      });
    }
    return { rows: await rows, windowStart: "" };
  }
  const windowStart = istDateDaysAgo(days);
  const dateFrom = istDateDaysAgo(days + TREND_LEAD_IN_DAYS);
  // Review m4: a fresh whole-history payload already holds this window.
  const all = cachedAllRows();
  if (all) {
    const rows = await all.catch(() => null);
    if (rows) return { rows: rows.filter((r) => r.date >= dateFrom), windowStart };
  }
  const res = await authedFetch(
    `fetchInvestmentSnapshots?dateFrom=${encodeURIComponent(dateFrom)}`
  );
  if (res.status === 404) {
    return { rows: [], windowStart };
  }
  if (!res.ok) {
    throw new WealthDigestError(
      res.status,
      "transient",
      `fetchSnapshotRows failed: ${res.status}`
    );
  }
  return { rows: readSnapshotRows(await res.json()), windowStart };
}
