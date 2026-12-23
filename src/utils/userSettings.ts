// ak-0ziu (BE ak-bfc3): server-held user settings (GET/PUT /userSettings).
// Today one key: include_liabilities ("Subtract loans and card dues from net
// worth"), default false. Pure helpers; the service does the I/O.

import type {UserSettings} from "./interfaces.ts";
import {readPushPrefs} from "./push.ts";

export const DEFAULT_USER_SETTINGS: UserSettings = {include_liabilities: false};

/** Normalise a /userSettings body; null when it isn't one (no guessing). */
export function readUserSettings(raw: unknown): UserSettings | null {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
    const v = (raw as Record<string, unknown>).include_liabilities;
    if (typeof v !== "boolean") return null;
    // ak-w1o4: the push keys ride along when the server has them (ak-nzm7).
    const push = readPushPrefs(raw);
    return push ? {include_liabilities: v, ...push} : {include_liabilities: v};
}

/** Short error text for a failed PUT (BE 400 carries a short message). */
export function settingsSaveError(data: unknown): string {
    const m = data && typeof data === "object" ? (data as Record<string, unknown>).message ?? (data as Record<string, unknown>).error : null;
    return typeof m === "string" && m.trim() && m.length <= 160
        ? `Couldn't save the setting: ${m.trim()}`
        : "Couldn't save the setting. Nothing was changed.";
}
