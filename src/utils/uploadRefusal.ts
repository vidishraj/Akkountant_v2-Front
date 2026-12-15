/**
 * ak-eymx: the backend refuses some statement uploads with a user-facing
 * reason, e.g. POST /uploadSecuritiesFile?serviceType=NPS →
 * HTTP 409 {error: "<message>", code: "NPS_STATEMENT_UPLOAD_DISABLED"}
 * (nothing saved or parsed). Return that message so the dialog can show it
 * instead of the generic "Couldn't read that file"; null for any other failure.
 */
export const NPS_UPLOAD_DISABLED_CODE = "NPS_STATEMENT_UPLOAD_DISABLED";

const REFUSAL_CODES = new Set([NPS_UPLOAD_DISABLED_CODE]);
const MAX_LEN = 400;

export function uploadRefusalMessage(err: unknown): string | null {
    const response = (err as {response?: {status?: unknown; data?: unknown}} | null)?.response;
    if (!response || response.status !== 409) return null;
    const data = response.data as {code?: unknown; error?: unknown} | null | undefined;
    if (!data || typeof data.code !== "string" || !REFUSAL_CODES.has(data.code)) return null;
    if (typeof data.error !== "string") return null;
    const text = data.error.trim();
    if (!text) return null;
    return text.length > MAX_LEN ? `${text.slice(0, MAX_LEN - 1)}…` : text;
}
