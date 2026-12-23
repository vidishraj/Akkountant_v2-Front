// ak-n18d (BE contract ak-n18d): Gmail / Drive sign-in runs on the server.
// The app asks for a signed sign-in URL and later polls the status; the
// code exchange and the client secret stay on the server (they used to live
// in browser localStorage).
import axios from './AxiosConfig.tsx';
import {queueRequest} from './AxiosQueueManager.tsx';
import type {GooglePurpose} from '../utils/oauthReturn.ts';
import type {OAuthMode} from '../utils/oauthWindow.ts';
import {readGoogleStatus, type GoogleConnectionStatus} from '../utils/googleStatus.ts';

export type {GoogleConnectionStatus};

export interface GoogleAuthUrlResponse {
    url: string;
    state_expires_at?: string | null;
}

/** GET /google/auth-url — never cached (the state inside lives 10 minutes). */
export async function getGoogleAuthUrl(purpose: GooglePurpose, mode: OAuthMode): Promise<GoogleAuthUrlResponse> {
    const response = await queueRequest(() =>
        axios.get('/google/auth-url', {params: {purpose, mode}, cache: false}),
    );
    return response.data;
}

/** GET /google/status — never cached, so the post-sign-in poll sees the change. */
export async function getGoogleConnection(purpose: GooglePurpose): Promise<GoogleConnectionStatus> {
    const response = await queueRequest(() =>
        axios.get('/google/status', {params: {purpose}, cache: false}),
    );
    return readGoogleStatus(purpose, response.data);
}
