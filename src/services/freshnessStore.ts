import {useSyncExternalStore} from "react";
import axios from "./AxiosConfig";
import {queueRequest} from "./AxiosQueueManager";
import {readFreshness, type FreshnessSource} from "../utils/serverInvestments";

// ak-52lq: ONE GET /dataFreshness (ak-54l6) shared by the header bell,
// Home's alerts, Wealth Digest and the asset pages, so they can't disagree
// about which feed has stopped updating.
// null = unknown (not fetched yet / failed / older BE) → nothing shown.

let sources: FreshnessSource[] | null = null;
let inflight: Promise<void> | null = null;
let fetchedAt = 0;
// Review m1: an older BE answers 404 — don't ask again this session.
let unsupported = false;
const FRESH_MS = 5 * 60_000;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

/** Re-read unless a read finished in the last 5 minutes (`force` skips that). */
export function refreshDataFreshness(force = false): Promise<void> {
    if (inflight) return inflight;
    if (unsupported) return Promise.resolve();
    // Within 5 minutes of the last attempt (success OR failure), reuse it.
    if (!force && fetchedAt > 0 && Date.now() - fetchedAt < FRESH_MS) return Promise.resolve();
    inflight = queueRequest(() => axios.get("dataFreshness", {cache: false}))
        .then((res) => {
            sources = readFreshness(res?.data);
        })
        .catch((e: unknown) => {
            // Unknown → show nothing. 404 = older BE: never re-request.
            if ((e as {response?: {status?: number}})?.response?.status === 404) unsupported = true;
            sources = null;
        })
        .finally(() => {
            fetchedAt = Date.now();
            inflight = null;
            emit();
        });
    return inflight;
}

export function useDataFreshness(): FreshnessSource[] | null {
    return useSyncExternalStore(
        (l) => {
            listeners.add(l);
            return () => listeners.delete(l);
        },
        () => sources,
    );
}
