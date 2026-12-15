import axios from './AxiosConfig.tsx';
import {queueRequest} from './AxiosQueueManager.tsx';
import {readUserSettings, settingsSaveError} from '../utils/userSettings.ts';
import type {UserSettings} from '../utils/interfaces.ts';

/**
 * ak-0ziu (BE ak-bfc3): per-user settings held on the server, so a choice
 * follows the user across devices. GET fills defaults; PUT accepts known
 * keys only (booleans) and returns the stored settings.
 */
export async function fetchUserSettings(): Promise<UserSettings> {
    return queueRequest(() =>
        axios.get('/userSettings', {cache: false}).then((res) => {
            const s = readUserSettings(res.data);
            if (!s) throw new Error('bad /userSettings body');
            return s;
        })
    );
}

export type SaveSettingsResult = {ok: true; settings: UserSettings} | {ok: false; message: string};

export async function saveUserSettings(patch: Partial<UserSettings>): Promise<SaveSettingsResult> {
    return queueRequest(() =>
        axios
            .put('/userSettings', patch)
            .then((res): SaveSettingsResult => {
                const s = readUserSettings(res.data);
                return s ? {ok: true, settings: s} : {ok: false, message: settingsSaveError(null)};
            })
            .catch((err): SaveSettingsResult => ({ok: false, message: settingsSaveError(err?.response?.data)}))
    );
}

// Tiny pub/sub so views that depend on a setting (Home net worth) refetch
// after the Header menu saves it, without a provider in the tree.
type Listener = (s: UserSettings) => void;
const listeners = new Set<Listener>();

export function onUserSettingsChanged(fn: Listener): () => void {
    listeners.add(fn);
    return () => {
        listeners.delete(fn);
    };
}

export function notifyUserSettingsChanged(s: UserSettings): void {
    listeners.forEach((fn) => fn(s));
}
