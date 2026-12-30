// ak-ey6z: iPhone backups (user API on ak-k5la; Shortcut tokens on ak-9te8).
// Every call is uncached: the page polls a live mirror, and a token list must
// never be served stale after a revoke. Calls resolve with {status, data} for
// every HTTP answer (4xx included) so the page can map error codes; they
// reject only without a response. Nothing here logs a body: a create-token
// response carries the once-shown secret.
import axios from './AxiosConfig.tsx';
import {queueRequest} from './AxiosQueueManager.tsx';

export interface Answer {
    status: number | null;
    data: unknown;
}

const NO_CACHE = {cache: false} as Record<string, unknown>;

function answer(run: () => Promise<{status: number; data: unknown}>): Promise<Answer> {
    return queueRequest(() =>
        run()
            .then((res) => ({status: res.status, data: res.data}))
            .catch((err) => {
                if (err?.response) return {status: err.response.status as number, data: err.response.data as unknown};
                return {status: null, data: null};
            }),
    );
}

export function fetchBackupOverview(): Promise<Answer> {
    return answer(() => axios.get('/backups/overview', NO_CACHE));
}

export function requestBackup(deviceId: string): Promise<Answer> {
    return answer(() => axios.post(`/backups/devices/${encodeURIComponent(deviceId)}/backup`, {}, NO_CACHE));
}

export function startJob(jobId: string): Promise<Answer> {
    return answer(() => axios.post(`/backups/jobs/${encodeURIComponent(jobId)}/go`, {}, NO_CACHE));
}

export function cancelJob(jobId: string): Promise<Answer> {
    return answer(() => axios.post(`/backups/jobs/${encodeURIComponent(jobId)}/cancel`, {}, NO_CACHE));
}

export function updateBackupDevice(deviceId: string, patch: Record<string, unknown>): Promise<Answer> {
    return answer(() => axios.patch(`/backups/devices/${encodeURIComponent(deviceId)}`, patch, NO_CACHE));
}

export function rebaselineEvents(): Promise<Answer> {
    return answer(() => axios.post('/backups/agent/rebaseline', {confirm: true}, NO_CACHE));
}

export function fetchShortcutTokens(): Promise<Answer> {
    return answer(() => axios.get('/backups/shortcut-tokens', NO_CACHE));
}

export function createShortcutToken(deviceId: number, label: string): Promise<Answer> {
    return answer(() => axios.post('/backups/shortcut-tokens', {deviceId, label}, NO_CACHE));
}

export function revokeShortcutToken(tokenId: string): Promise<Answer> {
    return answer(() => axios.delete(`/backups/shortcut-tokens/${encodeURIComponent(tokenId)}`, NO_CACHE));
}
