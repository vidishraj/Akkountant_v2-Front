import axios, {API_BASE_URL, getFirebaseAuthHeader} from './AxiosConfig.tsx';
import Axios from 'axios';
import {queueRequest} from './AxiosQueueManager.tsx';
import {
    TransactionRequestBody,
    FileDetailsRequestBody,
    TransactionResponse,
    FileDetailsResponse,
    GoogleStatusResponse,
    AccountBalancesResponse,
} from '../utils/interfaces.ts';

/**
 * Helper to clear cache by adding the `cache-control: no-cache` header.
 * @param options - The existing request options to modify.
 * @returns The modified request options with cache bypass.
 */
export function withCacheCleared(options: Record<string, any> = {}): Record<string, any> {
    return {
        ...options,
        params: {
            ...options.params,
            clearCacheEntry: true,
        },
    };
}

/**
 * Fetch transactions with filtering and pagination.
 */
export async function fetchTransactions(
    body: TransactionRequestBody,
    clearCache = false
): Promise<TransactionResponse> {
    const options = clearCache ? withCacheCleared() : {};
    return queueRequest(() =>
        axios.post('/fetchTransactions', body, options).then((res) => res.data)
    );
}

/**
 * Fetch file details with filtering and pagination.
 */
export async function fetchFileDetails(
    body: FileDetailsRequestBody,
    clearCache = false
): Promise<FileDetailsResponse> {
    const options = clearCache ? withCacheCleared() : {};
    return queueRequest(() =>
        axios.post('/getFileDetails', body, options).then((res) => res.data)
    );
}


/**
 * Fetch opted banks for the user.
 */
export async function fetchOptedBanks(clearCache = false): Promise<string[]> {
    const options = clearCache ? withCacheCleared() : {};
    return queueRequest(() => axios.get('/fetchOptedBanks', options).then((res) => res.data));
}

/**
 * Insert a new user into the system.
 */
export async function insertUser(body: any): Promise<any> {
    axios.storage?.remove('summary'); // Ensure cached data is cleared
    return queueRequest(() =>
        axios.post('/createUser', body).then((res) => res)
    );
}

/**
 * Check the status of Google API services (Gmail or Drive).
 */
export async function checkGoogleStatus(
    serviceType: string,
    clearCache = false
): Promise<GoogleStatusResponse> {
    const options = clearCache ? withCacheCleared({params: {serviceType}}) : {params: {serviceType}};
    return queueRequest(() =>
        axios.get('/getGoogleStatus', options).then((res) => res.data)
    );
}

/**
 * Update Google OAuth tokens for a specific service.
 */
export async function updateGoogleTokens(body: any): Promise<any> {
    return queueRequest(() =>
        axios.post('/updateGoogleTokens', body).then((res) => res.data)
    );
}

/**
 * Fetch transactions for calendar view.
 */
export async function fetchCalendarTransactions(
    body: any,
    clearCache = false
): Promise<any> {
    const options = clearCache ? withCacheCleared() : {};
    return queueRequest(() =>
        axios.post('/calendarTransactions', body, options).then((res) => res.data)
    );
}


/**
 * Trigger async email scan — returns scan_id immediately.
 */
export async function triggerEmailCheck(dateTo: string,
                                        dateFrom: string,
                                        clearCache = false): Promise<any> {
    const options = clearCache ? withCacheCleared({dateTo, dateFrom}) : {params: {dateTo, dateFrom}};
    return queueRequest(() => axios.get('/readEmails', options).then((res) => res));
}

/**
 * Poll email scan progress by scan_id.
 */
export async function getEmailScanStatus(scanId: string): Promise<any> {
    return axios.get('/readEmails/status', {params: {scan_id: scanId}}).then((res) => res.data);
}

/**
 * Trigger statement check for a date from and date to
 */
export async function triggerStatementCheck(dateTo: string,
                                            dateFrom: string,
                                            clearCache = false): Promise<any> {
    const options = clearCache ? withCacheCleared({dateTo, dateFrom}) : {params: {dateTo, dateFrom}};
    return queueRequest(() => axios.get('/readStatements', options).then((res) => res));

}

/**
 * Fetch statement periods (coverage data) for the user, optionally filtered by bank.
 */
export async function fetchStatementPeriods(bank?: string): Promise<any> {
    const params = bank ? {bank} : {};
    return queueRequest(() =>
        axios.get('/statementPeriods', {params}).then((res) => res.data)
    );
}

/**
 * Trigger statement check for a date from and date to
 */
export async function downloadFile(fileId: string): Promise<any> {
    // ak-t7ax: ship the Firebase ID-token JWT (no raw-uid fallback since
    // ak-p612) through the shared helper. This endpoint bypasses the
    // axios-instance interceptor (uses the raw Axios constructor for
    // blob responseType), so the header has to be set inline — using
    // the same helper the interceptor does keeps the dual-mode BE
    // rollout contract consistent across all request paths.
    const authHeader = await getFirebaseAuthHeader();
    return Axios.get(`${API_BASE_URL}downloadFile`, {
        params: {fileId},
        responseType: 'blob',
        headers: authHeader ? {'X-Firebase-ID': authHeader} : {},
    });
}

/**
 * Trigger statement check for a date from and date to
 */
export async function deleteFile(fileId: string): Promise<any> {
    return queueRequest(() => axios.get('/deleteFile', {
        params: {fileId: fileId},
    }).then((res) => res));
}
/**
 * ak-0dgh (contract ak-ep4i): transaction annotations. Category and note
 * never change the imported amount/date — they are annotations only.
 * Errors come back as {error, code}.
 */
export interface CategoryRuleInput {
    pattern: string;
    apply_to_existing: boolean;
}

export interface CategoryResult {
    reference_id: string;
    category: string | null;
    rule: null | {id: number | string; pattern: string; category: string; applied_to_existing: number};
}

export async function setTransactionCategory(
    referenceId: string,
    category: string | null,
    rule?: CategoryRuleInput,
): Promise<CategoryResult> {
    const body: {category: string | null; rule?: CategoryRuleInput} = {category};
    if (rule) body.rule = rule;
    return queueRequest(() =>
        axios
            .put(`/transactions/${encodeURIComponent(referenceId)}/category`, body, {cache: false})
            .then((res) => res.data)
    );
}

export async function setTransactionNote(
    referenceId: string,
    note: string | null,
): Promise<{reference_id: string; note: string | null}> {
    return queueRequest(() =>
        axios
            .put(`/transactions/${encodeURIComponent(referenceId)}/note`, {note}, {cache: false})
            .then((res) => res.data)
    );
}

/**
 * ak-qzro / ak-ops3: balance per open account (statement closing; the BOI
 * sweep deposit derived from its sweeps) plus total_balance and, apart,
 * total_liabilities. Not cached: it should reflect the latest import.
 */
export async function fetchAccountBalances(): Promise<AccountBalancesResponse> {
    return queueRequest(() =>
        axios.get('/accountBalances', {cache: false}).then((res) => res.data)
    );
}

export async function fetchTransactionCategories(): Promise<string[]> {
    return queueRequest(() =>
        axios
            .get('/transactions/categories', {cache: false})
            .then((res) => (Array.isArray(res.data?.categories) ? res.data.categories : []))
    );
}

/**
 * ak-wfur (contract ak-3rwh): per-bank statement-PDF password status.
 * Never returns a password, mask or length. Not cached: the status must
 * reflect a save immediately.
 */
export interface StatementPasswordStatus {
    bank: string;
    opted: boolean;
    hasPassword: boolean;
    unlockFailedCount: number;
    needsPassword: boolean;
}

export async function fetchStatementPasswordStatus(): Promise<StatementPasswordStatus[]> {
    return queueRequest(() =>
        axios.get('/statementPasswords', {cache: false}).then((res) => res.data?.banks ?? [])
    );
}

/**
 * ak-wfur (contract ak-3rwh): set/replace one bank's statement-PDF
 * password. The value is sent exactly as typed (no trim) and is never
 * logged or persisted client-side. Does not change optedBanks.
 */
export async function setStatementPassword(
    bank: string,
    password: string,
): Promise<{bank: string; hasPassword: boolean; requeued: number}> {
    return queueRequest(() =>
        axios
            .put(`/statementPasswords/${encodeURIComponent(bank)}`, {password}, {cache: false})
            .then((res) => res.data)
    );
}

/**
 * ak-az5r (contract ak-7ahz / ak-8gfj): statements the mail run stopped
 * retrying. Metadata only (ids, subject, sender, reason codes); never
 * statement content. Not cached, so a retry or password save shows at once.
 */
export async function fetchStatementAttention(): Promise<unknown> {
    return queueRequest(() =>
        axios.get('/statementAttention', {cache: false}).then((res) => res.data)
    );
}

/**
 * ak-az5r: put one needs_attention / aged-out statement email back in the
 * automatic queue. Resolves with the HTTP status + body for every answer
 * (including 4xx) so the caller can map 409 ALREADY_QUEUED /
 * NOT_NEEDS_ATTENTION and 404 to a message; rejects only without a response.
 */
export async function retryStatementEmail(gmailId: string): Promise<{status: number; data: unknown}> {
    return queueRequest(() =>
        axios
            .post('/retryStatementEmail', {gmail_id: gmailId}, {cache: false})
            .then((res) => ({status: res.status, data: res.data}))
            .catch((err) => {
                if (err?.response) return {status: err.response.status, data: err.response.data};
                throw err;
            })
    );
}

/**
 * ak-9i7a: the user's stored first / last name (GET /getPersonalInfo) for the
 * account menu. Only the name fields are read; the masked PII the endpoint
 * also returns is ignored. null when no record exists.
 */
export async function fetchPersonalName(): Promise<{first: string; last: string} | null> {
    return queueRequest(() =>
        axios.get('/getPersonalInfo').then((res) => {
            const d = res.data ?? {};
            if (d.exists === false) return null;
            const first = typeof d.first_name === 'string' ? d.first_name.trim() : '';
            const last = typeof d.last_name === 'string' ? d.last_name.trim() : '';
            return first || last ? {first, last} : null;
        })
    );
}
