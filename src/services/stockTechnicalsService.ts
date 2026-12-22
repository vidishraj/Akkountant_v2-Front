/**
 * ak-0baa: Stocks Technicals from the stored, split/bonus-adjusted NSE daily
 * candles (BE ak-fvaj D). Read-only GETs; see utils/stockTechnicals.ts for the
 * contract. Failures resolve to null / [] (the panel shows "—", never an
 * invented value); callers own any user-facing message.
 */
import axios from "./AxiosConfig.tsx";
import {readCandles, readIndicators, type StockCandle, type StockIndicators} from "../utils/stockTechnicals.ts";

const path = (symbol: string, leaf: string) => `/investments/stock/${encodeURIComponent(symbol)}/${leaf}`;

/** Indicators for `symbol`; null when the request fails or the body isn't the contract. */
export async function fetchStockIndicators(symbol: string): Promise<StockIndicators | null> {
    try {
        const res = await axios.get(path(symbol, "indicators"));
        return readIndicators(res.data);
    } catch {
        return null;
    }
}

/** Daily candles for `symbol` over `range` ("90d" / "1y" / "730d"); null on failure or a malformed body. */
export async function fetchStockCandles(symbol: string, range: string): Promise<StockCandle[] | null> {
    try {
        const res = await axios.get(path(symbol, "candles"), {params: {range}});
        return readCandles(res.data);
    } catch {
        return null;
    }
}
