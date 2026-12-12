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
