/**
 * ak-i0zq / ak-05af (BE) / ak-v55t (BE): Watchlist + instruments-search
 * service wrappers.
 *
 * Mirrors the posture of `investmentService.ts`:
 *   - queueRequest + withRequestId + optional withCacheCleared
 *   - axios from AxiosConfig (Firebase JWT via shared interceptor)
 *   - no toasts here; callers own user-facing error surfacing
 *
 * §23 posture:
 *   #1 preserved — new surface; no pre-existing contract changed.
 *   #2 CONSUME — BE emits Kite / DB shapes verbatim; callers render
 *     without re-deriving.
 *   #6 preserved (callers format en-IN with shared formatters).
 *
 * BE contracts:
 *   GET    /watchlist/symbols?q=&limit=        (ak-9dy3; replaces /kite/instruments/search)
 *   GET    /watchlist
 *   POST   /watchlist                          body: {tradingsymbol, exchange, isin?, instrument_token?, note?}
 *   DELETE /watchlist/<id>
 *   PUT    /watchlist/<id>/note                body: {note?: string | null}
 *   GET    /watchlist/ltp
 */
import axios from "./AxiosConfig.tsx";
import {requestCacheId} from "../utils/requestCacheId.ts";
import {queueRequest} from "./AxiosQueueManager.tsx";
import {readSymbolSearch, type SymbolSearchOutcome} from "../utils/watchlistView.ts";
import type {
    WatchlistAddResponse,
    WatchlistItem,
    WatchlistListResponse,
    WatchlistLtpResponse,
    WatchlistRemoveResponse,
} from "../utils/interfaces.ts";

// Local copies of the request-decorator helpers used in investmentService.
// Duplicated (not exported from that module) to keep this file
// standalone — if a third service repeats these, promote to a shared
// `services/_requestHelpers.ts` module.
function withCacheCleared(options: Record<string, any> = {}): Record<string, any> {
    return {
        ...options,
        params: {
            ...options.params,
            clearCacheEntry: true,
        },
    };
}

function withRequestId(endpoint: string, options: Record<string, any>): Record<string, any> {
    return {
        ...options,
        id: requestCacheId(endpoint, options.params as Record<string, unknown> | undefined),
    };
}

// ────────────────── ak-9dy3: NSE symbol search ──────────────────

/**
 * GET /watchlist/symbols?q=&limit= (BE ak-fvaj E): NSE's daily equity list.
 * Replaces /kite/instruments/search, whose kite_instruments table is empty
 * in prod. A 404 (older BE) is "unavailable", not an error toast.
 */
export async function searchWatchlistSymbols(q: string, limit = 20): Promise<SymbolSearchOutcome> {
    try {
        const response = await queueRequest(() =>
            axios.get("/watchlist/symbols", withRequestId("watchlist/symbols", {params: {q, limit: String(limit)}})),
        );
        return readSymbolSearch(response.data);
    } catch (e: unknown) {
        if ((e as {response?: {status?: number}})?.response?.status === 404) return {kind: "unavailable"};
        throw e;
    }
}

// ────────────────── ak-05af: watchlist CRUD ──────────────────

/**
 * GET /watchlist — list the overseer's watched instruments newest-first.
 */
export async function fetchWatchlist(
    clearCache = false,
): Promise<WatchlistListResponse> {
    const options = withRequestId(
        "watchlist",
        clearCache ? withCacheCleared() : {},
    );
    const response = await queueRequest(() => axios.get("/watchlist", options));
    return response.data;
}

/**
 * POST /watchlist — add a symbol. ak-9dy3 (BE ak-fvaj E): instrument_token is
 * optional; items are unique per (exchange, symbol); an NSE symbol not on the
 * NSE list is a 400 "not an NSE-listed equity symbol".
 * Idempotent: BE returns 200 + `{idempotent:true, item:<existing>}` when already watched,
 * BE returns 200 + `{idempotent:true, item:<existing>}` when already watched,
 * 201 + `{idempotent:false, item:<new>}` on fresh insert. Note in the
 * idempotent branch is NOT overwritten (per bead spec).
 */
export async function addWatchlistItem(payload: {
    instrument_token?: number;
    tradingsymbol: string;
    exchange: string;
    isin?: string;
    note?: string | null;
}): Promise<WatchlistAddResponse> {
    const response = await queueRequest(() =>
        axios.post("/watchlist", payload),
    );
    return response.data;
}

/**
 * DELETE /watchlist/<id> — remove a symbol. Single-delete is low-stakes
 * per bead §23 #5 (no destructive-gate confirmation required at this
 * scale — the overseer can re-add via the search bar in seconds).
 */
export async function removeWatchlistItem(
    id: number,
): Promise<WatchlistRemoveResponse> {
    const response = await queueRequest(() => axios.delete(`/watchlist/${id}`));
    return response.data;
}

/**
 * PUT /watchlist/<id>/note — set or clear the stored note.
 *
 * Passing `null` / empty string clears the note (BE sets DB column to
 * NULL). Non-empty input is truncated at 500 chars server-side.
 */
export async function updateWatchlistNote(
    id: number,
    note: string | null,
): Promise<WatchlistItem> {
    const body = note === null ? {note: null} : {note};
    const response = await queueRequest(() =>
        axios.put(`/watchlist/${id}/note`, body),
    );
    return response.data;
}

/**
 * GET /watchlist/ltp — batch last-traded-price for every watched symbol.
 *
 * Empty watchlist returns `{ltp:{}, count:0}` WITHOUT hitting Kite —
 * caller can safely poll even when the list is empty without burning
 * Kite quota.
 *
 * KiteAuthError (401 `reconnect_required:true`) is handled at the shared
 * axios interceptor; the Kite reconnect-flow owns recovery. Transport
 * errors here surface as rejected promises — the Watchlist component
 * leaves the last successful tick in place and schedules the next poll.
 */
export async function fetchWatchlistLtp(
    clearCache = false,
): Promise<WatchlistLtpResponse> {
    // Always bypass axios-cache-interceptor for the polled surface —
    // we WANT fresh prices, not a 30s-stale cache hit.
    const base: Record<string, any> = {};
    const options = withRequestId(
        "watchlist/ltp",
        clearCache ? withCacheCleared(base) : base,
    );
    const response = await queueRequest(() =>
        axios.get("/watchlist/ltp", options),
    );
    return response.data;
}
