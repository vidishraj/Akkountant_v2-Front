import axios from "axios";

/**
 * INR exchange rates with provenance (ak-f9kg, ak-8nkw).
 *
 * - `getRateToINR(c)` → {rate, approx} | null. Live rates from the last
 *   successful fetch are exact; the built-in static table is a labelled
 *   approximation (`approx: true`, shown as "≈"); anything else is null
 *   (rendered "—"). There is no 1:1 guess anywhere.
 * - `updateExchangeRates()` resolves when live rates are in (or the fetch
 *   failed). Concurrent callers share ONE in-flight request, and fresh rates
 *   resolve at once, so a caller that re-renders on resolve clears its "≈"
 *   as soon as live rates land (ak-8nkw: callers used to get an immediate
 *   no-op while the startup fetch was still running, so "≈" stuck).
 *
 * ak-8nkw also removed the unused legacy convert* / getExchangeRate paths,
 * which fell back to a silent 1:1 rate for unknown currencies.
 */
export class CurrencyService {
    private static instance: CurrencyService;
    private baseCurrency = "INR";
    // Live values only: from the last successful fetch, no substitution.
    private liveRates: Record<string, number> = {};
    private static readonly STATIC_RATES: Record<string, number> = {
        USD: 88.0, EUR: 104.0, GBP: 120.0, AUD: 58.7, INR: 1.0,
    };
    private lastUpdated: Date | null = null;
    private inflight: Promise<void> | null = null;
    private cacheExpiry = 1000 * 60 * 60; // 1 hour cache

    static getInstance(): CurrencyService {
        if (!CurrencyService.instance) {
            CurrencyService.instance = new CurrencyService();
            // Auto-update rates on first instantiation
            void CurrencyService.instance.updateExchangeRates();
        }
        return CurrencyService.instance;
    }

    /**
     * INR rate for a currency WITH provenance, or null when unknown.
     * - live: from the last successful rate fetch → exact.
     * - static: the built-in fallback table → `approx: true`; callers must
     *   label the figure (e.g. "≈ ₹X"), never present it as exact.
     * - neither → null (render "—").
     */
    getRateToINR(currency: string): {rate: number; approx: boolean} | null {
        const code = (currency || "").toUpperCase();
        if (code === this.baseCurrency) return {rate: 1, approx: false};
        const live = this.liveRates[code];
        if (typeof live === "number" && Number.isFinite(live) && live > 0) return {rate: live, approx: false};
        const fallback = CurrencyService.STATIC_RATES[code];
        if (typeof fallback === "number" && fallback > 0) return {rate: fallback, approx: true};
        return null;
    }

    /**
     * Fetch live rates. Resolves (never rejects) once the fetch settles;
     * returns the in-flight promise to concurrent callers, and resolves
     * immediately while the last live fetch is under an hour old.
     */
    updateExchangeRates(): Promise<void> {
        if (this.inflight) return this.inflight;
        if (!this.needsUpdate()) return Promise.resolve();
        this.inflight = this.fetchRates().finally(() => {
            this.inflight = null;
        });
        return this.inflight;
    }

    private async fetchRates(): Promise<void> {
        const jsdelivrUrl =
            "https://cdn.jsdelivr.net/npm/@fawazahmed0/currency-api@latest/v1/currencies/inr.json";
        const fallbackUrl =
            "https://latest.currency-api.pages.dev/v1/currencies/inr.json";
        try {
            let data;
            try {
                const response = await axios.get(jsdelivrUrl, {timeout: 10000});
                data = response.data;
            } catch {
                const response = await axios.get(fallbackUrl, {timeout: 10000});
                data = response.data;
            }
            if (data && data.inr) {
                // The API returns { inr: { usd: number, ... } } (units of
                // currency per 1 INR). Take every currency it returns; a
                // missing/invalid key is simply not live.
                const live: Record<string, number> = {INR: 1.0};
                for (const [k, v] of Object.entries(data.inr as Record<string, unknown>)) {
                    const perInr = Number(v);
                    if (Number.isFinite(perInr) && perInr > 0) live[k.toUpperCase()] = 1 / perInr;
                }
                this.liveRates = live;
                this.lastUpdated = new Date();
            } else {
                throw new Error("Invalid API response");
            }
        } catch (error) {
            console.warn("Failed to update exchange rates; using labelled static rates:", error);
            // A failed fetch leaves NO live rates (never stamped "updated").
            this.liveRates = {};
            this.lastUpdated = null;
        }
    }

    private needsUpdate(): boolean {
        if (!this.lastUpdated) return true;
        return Date.now() - this.lastUpdated.getTime() > this.cacheExpiry;
    }
}

// Export singleton instance
export const currencyService = CurrencyService.getInstance();
