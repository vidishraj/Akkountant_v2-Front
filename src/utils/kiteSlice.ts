/**
 * ak-u2du: one reading of a lazily fetched Kite slice (GTTs, alerts, trades).
 * KiteContext marks a failed load as `checked: true, data: null` (success
 * always stores an array), so "no rows" and "couldn't load" must be told
 * apart here — a failed load is never "No active alerts".
 */
export type KiteSliceView = "loading" | "idle" | "failed" | "ready";

export interface KiteSliceState {
    data: readonly unknown[] | null;
    loading: boolean;
    checked: boolean;
}

export function kiteSliceView(s: KiteSliceState): KiteSliceView {
    if (s.loading) return "loading";
    if (!s.checked) return "idle";
    return Array.isArray(s.data) ? "ready" : "failed";
}
