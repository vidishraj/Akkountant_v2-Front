import axios from './AxiosConfig.tsx';
import {
    EPGResponse,
    FileUploadParams,
    FileUploadResponse,
    InsertEPGRequest,
    InsertSecurityTransactionRequest,
    InvestmentEmailsResponse,
    JobsResponse,
    MSNListResponse,
    MSNRateResponse,
    MSNSummaryResponse,
    KiteAlertHistoryResponse,
    KiteAlertsResponse,
    KiteGttsResponse,
    KiteLoginUrlResponse,
    KiteMarginsResponse,
    KiteStatusResponse,
    KiteSessionRequest,
    KiteSessionResponse,
    KiteHoldingsResponse,
    KitePositionsResponse,
    KiteTradesResponse,
    KiteMFHoldingsResponse,
    KiteMFOrdersResponse,
    KiteMFSipsResponse,
    KiteOrdersResponse,
    KiteOrderHistoryResponse,
    KiteOrderTradesResponse,
    RealizedPnLResponse,
    FOSummaryResponse,
    FOTrade,
} from '../utils/interfaces.ts';
import {queueRequest} from './AxiosQueueManager.tsx';
import {CacheAxiosResponse} from 'axios-cache-interceptor';
import type {AxiosResponse} from 'axios';
import {requestCacheId} from '../utils/requestCacheId.ts';
import {unwrapKiteMargins} from '../utils/kiteMargins.ts';
import {holdingDeleteBody, type HoldingDeletePreview, type HoldingDeleteResult} from '../utils/holdingDelete.ts';

/**
 * Helper to clear cache by adding the `cache-control: no-cache` header.
 * @param options - The existing request options to modify.
 * @returns The modified request options with cache bypass.
 */
function withCacheCleared(options: Record<string, any> = {}): Record<string, any> {
    return {
        ...options,
        params: {
            ...options.params,
            clearCacheEntry: true,
        },
    };
}

/**
 * Adds a unique `id` to the options for tracking or cache invalidation.
 * @param endpoint - The API endpoint being called.
 * @param options - The request options to modify.
 * @returns The modified request options with an `id`.
 */
function withRequestId(endpoint: string, options: Record<string, any>): Record<string, any> {
    return {
        ...options,
        id: requestCacheId(endpoint, options.params),
    };
}

/**
 * Uploads a file to the server with additional parameters.
 */
export async function uploadFile(
    file: File,
    params: FileUploadParams
): Promise<FileUploadResponse> {
    const formData = new FormData();
    formData.append('file', file);

    const options = withRequestId('uploadSecuritiesFile', {
        headers: {'Content-Type': 'multipart/form-data'},
        params,
    });

    return queueRequest(() => axios.post('uploadSecuritiesFile', formData, options));
}

/**
 * Fetches a list of securities based on the security type.
 */
export async function fetchSecuritiesList(
    securityType: string,
    clearCache = false
): Promise<CacheAxiosResponse<any>> {
    const options = withRequestId(
        'fetchSecurityList',
        clearCache
            ? withCacheCleared({params: {serviceType: securityType}})
            : {params: {serviceType: securityType}}
    );

    return queueRequest(() => axios.get('fetchSecurityList', options));
}

/**
 * Fetches a summary of a specific service type.
 */
export async function fetchSummary(
    serviceType: string,
    clearCache = false
): Promise<CacheAxiosResponse<MSNSummaryResponse>> {
    const options = withRequestId(
        'fetchSummary',
        clearCache
            ? withCacheCleared({params: {serviceType}})
            : {params: {serviceType}}
    );

    return queueRequest(() => axios.get('fetchSummary', options));
}

/**
 * Fetches user-specific securities.
 */
export async function fetchUserSecurities(
    serviceType: string,
    clearCache = false
): Promise<CacheAxiosResponse<MSNListResponse[]>> {
    const options = withRequestId(
        'fetchUserSecurities',
        clearCache
            ? withCacheCleared({params: {serviceType}})
            : {params: {serviceType}}
    );

    return queueRequest(() => axios.get('fetchUserSecurities', options));
}

/**
 * Fetches a security scheme.
 */
export async function fetchSecurityScheme(
    serviceType: string,
    schemeCode: string,
    clearCache = false
): Promise<CacheAxiosResponse<MSNRateResponse>> {
    const options = withRequestId(
        'fetchSecurityScheme',
        clearCache
            ? withCacheCleared({params: {serviceType, schemeCode}})
            : {params: {serviceType, schemeCode}}
    );

    return queueRequest(() => axios.get('fetchSecurityScheme', options));
}

/**
 * Deletes all data for a specific investment type.
 *
 * ak-k9d8: `confirm` (the serviceType the user confirmed in the dialog) is
 * sent in the request body so the server can reject a mismatch. Callers
 * build both values from one DeleteAllSpec (utils/assetDelete).
 */
export async function deleteAll(
    serviceType: string,
    confirm: string,
    clearCache = false
): Promise<CacheAxiosResponse<any>> {
    const base = {params: {serviceType}, data: {confirm}};
    const options = withRequestId(
        'deleteAllInvestments',
        clearCache ? withCacheCleared(base) : base
    );

    return queueRequest(() => axios.delete('deleteAllInvestments', options));
}

/**
 * ak-b9xp (BE ak-nunj): preview deleting ONE holding. Deletes nothing;
 * returns the name, transaction count, cost basis and a single-use
 * confirm token (5 min). POST so nothing caches it.
 */
export async function previewHoldingDelete(
    serviceType: string,
    buyId: string | number,
    allowUnchecked = false,
): Promise<AxiosResponse<HoldingDeletePreview>> {
    return queueRequest(() =>
        axios.post('investments/holdings/delete/preview', holdingDeleteBody(serviceType, buyId, allowUnchecked))
    );
}

/**
 * ak-gatr (BE ak-9g5b): set the real cost per share of a sale whose cost was
 * unknown. 409 COST_ALREADY_KNOWN if it has one; 404 for an unknown sellID.
 */
export async function setSellCost(sellID: number, buyPrice: number): Promise<AxiosResponse<unknown>> {
    return queueRequest(() =>
        axios.put(`stocks/sells/${encodeURIComponent(String(sellID))}/cost`, {buyPrice})
    );
}

/** ak-b9xp: HARD-delete the previewed holding with its confirm token. */
export async function confirmHoldingDelete(
    serviceType: string,
    buyId: string | number,
    confirmToken: string,
    allowUnchecked = false,
): Promise<AxiosResponse<HoldingDeleteResult>> {
    return queueRequest(() =>
        axios.post('investments/holdings/delete/confirm', holdingDeleteBody(serviceType, buyId, allowUnchecked, confirmToken))
    );
}

/**
 * Fetches the complete EPG for a specific service type.
 */
export async function fetchCompleteEPG(
    serviceType: string,
    clearCache = false
): Promise<CacheAxiosResponse<EPGResponse>> {
    const options = withRequestId(
        'fetchCompleteEPG',
        clearCache
            ? withCacheCleared({params: {serviceType}})
            : {params: {serviceType}}
    );

    return queueRequest(() => axios.get('fetchCompleteEPG', options));
}

/**
 * Inserts EPG data for a specific service type.
 */
export async function insertEPG(
    serviceType: string,
    body: InsertEPGRequest,
    clearCache = false
): Promise<CacheAxiosResponse<any>> {
    const options = withRequestId(
        'insertSecurityTransaction',
        clearCache
            ? withCacheCleared({params: {serviceType}})
            : {params: {serviceType}}
    );

    return queueRequest(() => axios.post('insertSecurityTransaction', body, options));
}

/**
 * Fetches rates for a specific service type.
 */
export async function fetchRates(
    serviceType: string,
    clearCache = false
): Promise<CacheAxiosResponse<any>> {
    const options = withRequestId(
        'fetchRates',
        clearCache
            ? withCacheCleared({params: {serviceType}})
            : {params: {serviceType}}
    );

    return queueRequest(() => axios.get('fetchRates', options));
}

/**
 * Fetches rates for a specific service type.
 */
export async function fetchSecurityTransactions(
    serviceType: string,
    clearCache = false
): Promise<CacheAxiosResponse<any>> {
    const options = withRequestId(
        'fetchSecurityTransactions',
        clearCache
            ? withCacheCleared({params: {serviceType}})
            : {params: {serviceType}}
    );

    return queueRequest(() => axios.get('fetchSecurityTransactions', options));
}

export async function fetchJobsTable(
    page: number,
    clearCache = false,
    filters: Record<string, any> = {},
    sortBy = 'due_date',
    sortOrder = 'desc'
): Promise<JobsResponse> {
    // Build query parameters
    const params = new URLSearchParams({
        page: page.toString(),
        sort_by: sortBy,
        sort_order: sortOrder,
        ...Object.fromEntries(
            Object.entries(filters).filter(([_, v]) => v !== null && v !== '' && v !== undefined)
        )
    });

    const options = withRequestId(
        'fetchJobsTable',
        clearCache
            ? withCacheCleared({params: Object.fromEntries(params)})
            : {params: Object.fromEntries(params)}
    );

    const response = await queueRequest(() => axios.get(`/getsJobs?${params}`, options));
    return response.data;
}

export async function startJob(
    jobId: string,
): Promise<any> {

    const response = await queueRequest(() =>
        axios.get('/startJob', {params: {jobId}})
    );
    return response;
}

/**
 * ak-recs: /fetchTimeStamps returns a FLAT map of investment data-file
 * freshness, `{NPSRate, GoldRate, MFRate, …: HTTP-date | null}` — not a
 * `{jobs: …}` wrapper (the dialog read `data.jobs` and always showed empty).
 * BE shape unchanged (cronAgent / agent tools / WealthDigest read it).
 */
export type DataFileTimestamps = Record<string, string | null>;

export async function getFileTimeStamps(
    clearCache = false
): Promise<DataFileTimestamps> {
    const options = withRequestId(
        'getFileTimeStamps',
        clearCache
            ? withCacheCleared()
            : {}
    );

    const response = await queueRequest(() => axios.get('/fetchTimeStamps', options));
    return response.data;
}

/**
 * Fetches realized P&L and historical closed trades.
 */
export async function fetchRealizedPnL(
    serviceType: string,
    clearCache = false
): Promise<CacheAxiosResponse<RealizedPnLResponse>> {
    const options = withRequestId(
        'fetchRealizedPnL',
        clearCache
            ? withCacheCleared({params: {serviceType}})
            : {params: {serviceType}}
    );

    return queueRequest(() => axios.get('fetchRealizedPnL', options));
}

// F&O API Functions

/**
 * Fetches F&O P&L summary.
 */
export async function fetchFOSummary(
    clearCache = false
): Promise<CacheAxiosResponse<FOSummaryResponse>> {
    const options = withRequestId(
        'fetchFOSummary',
        clearCache ? withCacheCleared() : {}
    );

    return queueRequest(() => axios.get('fetchFOSummary', options));
}

/**
 * Fetches all individual F&O trades.
 */
export async function fetchFOTrades(
    clearCache = false
): Promise<CacheAxiosResponse<FOTrade[]>> {
    const options = withRequestId(
        'fetchFOTrades',
        clearCache ? withCacheCleared() : {}
    );

    return queueRequest(() => axios.get('fetchFOTrades', options));
}

// Kite Connect API Functions

/**
 * Get Kite login URL for authentication
 */
export async function getKiteLoginUrl(mode?: 'popup' | 'tab'): Promise<KiteLoginUrlResponse> {
    // ak-n18d: never cached. The URL carries a signed state that lives 10
    // minutes (state_expires_at); mode picks how the server's callback ends
    // (popup: a "close this" page; tab: a redirect back into the app).
    const response = await queueRequest(() => axios.get('/kite/login-url', {
        cache: false,
        ...(mode ? {params: {mode}} : {}),
    }));
    return response.data;
}

/**
 * ak-u60: GET /kite/status — the authoritative source of truth for the
 * daily 6AM IST reconnect affordance. Returns
 * `{connected, reconnect_required, reason, expires_at, login_url}` per
 * BE bead ak-w4p. Never surfaces a user-facing error message on 4xx; the
 * caller (KiteContext) treats transport errors as "unknown — leave the
 * affordance state as last known" and does not toast.
 *
 * This is cheap + idempotent — safe to call on provider mount and on
 * demand (e.g. after a sync that fails). Do NOT poll in a tight loop:
 * the daily cycle is 24h, so once-per-session + on-demand suffices.
 */
// ak-84mp: `fresh` skips the response cache (the resume re-check must see a
// 06:00 IST token lapse even when the last answer is under the cache TTL).
// ak-n18d: KiteContext.checkConnected passes fresh by default, so the
// post-sign-in poll sees the new token.
export async function getKiteStatus(fresh = false): Promise<KiteStatusResponse> {
    const response = await queueRequest(() => axios.get('/kite/status', fresh ? {cache: false} : undefined));
    return response.data;
}

/**
 * ak-oc5s: GET /kite/margins — available + utilised margin breakdown
 * per segment (equity / commodity) from ak-zai2 (Kite Bundle 2). Thin
 * pass-through of Kite's user-margins API; caller treats this as
 * capital-visibility ONLY (not transactional). Silent on transport
 * failures — the renderer falls back to the placeholder tile.
 *
 * Fired once per session on provider mount (when Kite connected) and
 * again on reconnect success. BE caches ~5 min per ak-zai2's design
 * so clearCache=true is rarely needed; default false.
 */
export async function fetchKiteMargins(clearCache = false): Promise<KiteMarginsResponse> {
    const options = withRequestId(
        'kite/margins',
        clearCache ? withCacheCleared() : {},
    );
    const response = await queueRequest(() => axios.get('/kite/margins', options));
    // ak-o1xo: the BE wraps the payload as {margins: {...}}; readers use .equity.
    return unwrapKiteMargins(response.data);
}

/**
 * Generate Kite session using request token
 */
export async function generateKiteSession(
    requestToken: string
): Promise<KiteSessionResponse> {
    const body: KiteSessionRequest = {request_token: requestToken};
    const response = await queueRequest(() =>
        axios.post('/kite/generate-session', body)
    );
    return response.data;
}

/**
 * Fetch user's holdings from Kite
 */
export async function fetchKiteHoldings(
    clearCache = false
): Promise<KiteHoldingsResponse> {
    const options = withRequestId(
        'kite/holdings',
        clearCache ? withCacheCleared() : {}
    );

    const response = await queueRequest(() => axios.get('/kite/holdings', options));
    return response.data;
}

/**
 * Fetch user's positions from Kite
 */
export async function fetchKitePositions(
    clearCache = false
): Promise<KitePositionsResponse> {
    const options = withRequestId(
        'kite/positions',
        clearCache ? withCacheCleared() : {}
    );

    const response = await queueRequest(() => axios.get('/kite/positions', options));
    return response.data;
}

/**
 * ak-2k93 / ak-zai2 Bundle 2 (2026-11-12): fetch today's executed Kite
 * trades. BE pass-through of Kite SDK's `k.trades()` wrapped as
 * `{trades: [...]}`. Read-only, idempotent. FE consumer: Investments
 * page "Today's trades" collapsible section — fetch is LAZY (fires on
 * section expand, not on provider mount) per bead design.
 */
export async function fetchKiteTrades(
    clearCache = false
): Promise<KiteTradesResponse> {
    const options = withRequestId(
        'kite/trades',
        clearCache ? withCacheCleared() : {}
    );

    const response = await queueRequest(() => axios.get('/kite/trades', options));
    return response.data;
}

/**
 * ak-ws2q / ak-zi54 (BE 2026-11-22): GET /kite/orders — today's full
 * order book from Kite (every order placed today across all statuses
 * OPEN / COMPLETE / CANCELLED / REJECTED / TRIGGER_PENDING ...).
 * Complements /kite/trades (filled only).
 *
 * BE passthrough of Kite SDK's `k.orders()`, wrapped as
 * `{orders: [...]}`. Read-only, idempotent. LAZY FE consumer: fired
 * on "Today's orders" section expand (default collapsed), not on
 * provider mount.
 */
export async function fetchKiteOrders(
    clearCache = false
): Promise<KiteOrdersResponse> {
    const options = withRequestId(
        'kite/orders',
        clearCache ? withCacheCleared() : {}
    );
    const response = await queueRequest(() => axios.get('/kite/orders', options));
    return response.data;
}

/**
 * ak-ue5q / ak-l8a7 (BE 2026-11-22): GET /kite/orders/<order_id>/history
 * — status transition timeline for a single order. Kite SDK's
 * `k.order_history(order_id)`; BE passthrough wrapped as
 * `{history: [...]}`. No cache — the drill-down surface wants fresh
 * data each open (BE-side also skips cache; mirrors AlertHistoryModal
 * / fetchKiteAlertHistory posture).
 *
 * `orderId` is URL-encoded defensively even though Kite's ids are
 * numeric strings.
 */
export async function fetchKiteOrderHistory(
    orderId: string
): Promise<KiteOrderHistoryResponse> {
    const options = withRequestId(
        `kite/orders/${orderId}/history`,
        {}
    );
    const response = await queueRequest(() =>
        axios.get(`/kite/orders/${encodeURIComponent(orderId)}/history`, options)
    );
    return response.data;
}

/**
 * ak-ue5q / ak-l8a7 (BE 2026-11-22): GET /kite/orders/<order_id>/trades
 * — per-fill trade breakdown for a single order (sliced orders match
 * against multiple trades). Kite SDK's `k.order_trades(order_id)`;
 * BE passthrough wrapped as `{trades: [...]}`. Same `KiteTrade` shape
 * as /kite/trades; no cache for the same drill-down freshness reason.
 */
export async function fetchKiteOrderTrades(
    orderId: string
): Promise<KiteOrderTradesResponse> {
    const options = withRequestId(
        `kite/orders/${orderId}/trades`,
        {}
    );
    const response = await queueRequest(() =>
        axios.get(`/kite/orders/${encodeURIComponent(orderId)}/trades`, options)
    );
    return response.data;
}

/**
 * ak-166j / ak-dx98 Bundle 3 (2026-11-12): GET /kite/gtts — active
 * Good-Till-Triggered orders enriched with current LTP + distance_pct
 * (BE `_enrich_gtts_with_ltp`). Read-only. 5-min BE cache per user.
 */
export async function fetchKiteGtts(
    clearCache = false
): Promise<KiteGttsResponse> {
    const options = withRequestId(
        'kite/gtts',
        clearCache ? withCacheCleared() : {}
    );
    const response = await queueRequest(() => axios.get('/kite/gtts', options));
    return response.data;
}

/**
 * ak-ktf4 / ak-h1mq (BE): GET /kite/mf/holdings — current MF holdings
 * from Kite (Coin). Thin passthrough of Kite SDK's `k.mf_holdings()`
 * wrapped as `{holdings: [...]}`. Read-only, idempotent.
 *
 * Lazy fetch: FE fires once per tab mount (component-local state, no
 * context cache for this bead). Cache-cleared toggle supports a manual
 * refresh affordance if the MF Holdings tab adds one later.
 */
export async function fetchKiteMFHoldings(
    clearCache = false
): Promise<KiteMFHoldingsResponse> {
    const options = withRequestId(
        'kite/mf/holdings',
        clearCache ? withCacheCleared() : {}
    );
    const response = await queueRequest(() => axios.get('/kite/mf/holdings', options));
    return response.data;
}

/**
 * ak-ktf4 / ak-h1mq (BE): GET /kite/mf/orders — MF buy/sell orders
 * placed within Kite's 7-day `mf_orders()` window. One row per order
 * with status / amount / units / NAV / timestamp. Status flows
 * RECEIVED → VALIDATED → OPEN → COMPLETE (or CANCELLED / REJECTED).
 */
export async function fetchKiteMFOrders(
    clearCache = false
): Promise<KiteMFOrdersResponse> {
    const options = withRequestId(
        'kite/mf/orders',
        clearCache ? withCacheCleared() : {}
    );
    const response = await queueRequest(() => axios.get('/kite/mf/orders', options));
    return response.data;
}

/**
 * ak-ktf4 / ak-h1mq (BE): GET /kite/mf/sips — active + completed MF
 * SIPs for the user. READ-ONLY per bead scope; SIP pause / edit /
 * cancel actions deferred to a separate SIP-management bead.
 */
export async function fetchKiteMFSips(
    clearCache = false
): Promise<KiteMFSipsResponse> {
    const options = withRequestId(
        'kite/mf/sips',
        clearCache ? withCacheCleared() : {}
    );
    const response = await queueRequest(() => axios.get('/kite/mf/sips', options));
    return response.data;
}

/**
 * ak-166j / ak-dx98 Bundle 3: GET /kite/alerts — price alerts for the
 * user. Read-only. 5-min BE cache per user. No LTP enrichment — alert
 * payload already contains the lhs instrument + operator + rhs value.
 */
export async function fetchKiteAlerts(
    clearCache = false
): Promise<KiteAlertsResponse> {
    const options = withRequestId(
        'kite/alerts',
        clearCache ? withCacheCleared() : {}
    );
    const response = await queueRequest(() => axios.get('/kite/alerts', options));
    return response.data;
}

/**
 * ak-166j / ak-dx98 Bundle 3: GET /kite/alerts/<uuid>/history — trigger
 * log for a single alert. No cache (drill-down view WANTS fresh data —
 * user is typically asking "did my alert just fire?"). URL-encodes the
 * uuid defensively even though Kite's uuids are already URL-safe.
 */
export async function fetchKiteAlertHistory(
    alertUuid: string
): Promise<KiteAlertHistoryResponse> {
    const options = withRequestId(
        `kite/alerts/${alertUuid}/history`,
        {}
    );
    const response = await queueRequest(() =>
        axios.get(`/kite/alerts/${encodeURIComponent(alertUuid)}/history`, options)
    );
    return response.data;
}

/**
 * ak-52lq (BE ak-54l6): what a Kite holdings sync would do. Writes nothing.
 * POST so nothing caches it. Body → utils/serverInvestments.readKitePlan.
 */
export async function previewKiteSync(): Promise<unknown> {
    const response = await queueRequest(() => axios.post('/kite/sync-holdings/preview', {}, {cache: false}));
    return response.data;
}

/**
 * ak-52lq: apply the previewed plan. 409 {error: 'plan_changed', preview}
 * when Kite or the lots changed since (see kiteApplyError). Existing lots
 * are never updated or removed; only missing symbols are added.
 */
export async function applyKiteSync(token: string): Promise<unknown> {
    const response = await queueRequest(() => axios.post('/kite/sync-holdings/apply', {token}, {cache: false}));
    return response.data;
}

/**
 * Fetches investment-related emails from processedEmails.
 */
export async function fetchInvestmentEmails(
    category?: string,
    page: number = 1,
    pageSize: number = 50,
    serviceType?: string,
    categories?: string[],
): Promise<InvestmentEmailsResponse> {
    const params: Record<string, string> = { page: String(page), pageSize: String(pageSize) };
    if (category) params.category = category;
    if (serviceType) params.serviceType = serviceType;
    if (categories && categories.length > 0) params.categories = categories.join(',');

    const options = withRequestId(
        'fetchInvestmentEmails',
        { params }
    );

    const response = await queueRequest(() => axios.get('/fetchInvestmentEmails', options));
    return response.data;
}

/**
 * Fetches the full email body from Gmail for a given gmail_id.
 */
export async function fetchEmailBody(gmailId: string): Promise<{
    gmail_id: string;
    body_html: string | null;
    body_text: string | null;
}> {
    // fkqi F47: never cached; the viewer says bodies aren't kept.
    const response = await queueRequest(() => axios.get('/fetchEmailBody', {params: {gmailId}, cache: false}));
    return response.data;
}

/**
 * Insert a new security transaction (Mutual Fund, Stock, or NPS)
 */
export async function insertSecurityTransaction(
    transactionData: InsertSecurityTransactionRequest,
    clearCache = false
): Promise<CacheAxiosResponse<{Message: string}>> {
    const options = withRequestId(
        'insertSecurityTransaction',
        clearCache ? withCacheCleared() : {}
    );

    return queueRequest(() => axios.post('insertSecurityTransaction', transactionData, options));
}