// ak-n18d (BE contract): GET /google/status?purpose=gmail|gdrive ->
// {purpose, connected, reason: null | "not_connected" | "reconnect_required"}.
import type {GooglePurpose} from './oauthReturn.ts';

export type GoogleStatusReason = 'not_connected' | 'reconnect_required' | null;

export interface GoogleConnectionStatus {
    purpose: GooglePurpose;
    connected: boolean;
    reason: GoogleStatusReason;
}

/** Tolerant read of the status body: anything unexpected is "not connected". */
export function readGoogleStatus(purpose: GooglePurpose, data: unknown): GoogleConnectionStatus {
    const d = (data && typeof data === 'object' ? data : {}) as Record<string, unknown>;
    if (d.connected === true) return {purpose, connected: true, reason: null};
    return {purpose, connected: false, reason: d.reason === 'reconnect_required' ? 'reconnect_required' : 'not_connected'};
}
