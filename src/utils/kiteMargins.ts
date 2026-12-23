// ak-o1xo: GET /kite/margins answers {"margins": {equity, commodity}}
// (BE investmentsEP.fetchKiteMargins, since ak-zai2), but every FE reader
// (StocksRail, Investments landing, Wealth Digest) reads `.equity` at the top
// level, so "Available funds" was always "—" while Kite was connected.
// Unwrap once at the service; tolerate the bare shape too.
import type {KiteMarginsResponse} from "./interfaces.ts";

export function unwrapKiteMargins(body: unknown): KiteMarginsResponse {
    if (!body || typeof body !== "object") return {};
    const o = body as Record<string, unknown>;
    const inner = o.margins;
    if (inner && typeof inner === "object" && !Array.isArray(inner)) return inner as KiteMarginsResponse;
    return o as KiteMarginsResponse;
}

const finite = (v: unknown): number | null =>
    typeof v === "number" && Number.isFinite(v) ? v : null;

/**
 * ak-71dv slice 3 (L8, Overseer 12-23): the ONE "Available funds" figure:
 * Kite equity cash, i.e. available.live_balance, falling back to
 * available.cash. The Investments landing, the Stocks rail (which read
 * `equity.net`, a different field under the same label) and the Digest
 * "Kite funds" tile all read it here. null when Kite sent neither.
 */
export function kiteAvailableFunds(segment: KiteMarginsResponse["equity"] | null | undefined): number | null {
    return finite(segment?.available?.live_balance) ?? finite(segment?.available?.cash);
}
