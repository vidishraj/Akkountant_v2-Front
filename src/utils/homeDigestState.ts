// ak-alg5 H6: the Home digest panel's state from WealthDigestContext.
// Before the first fetch settles (no digest, no error) it is "loading", so a
// cold start never flashes "not generated yet"; only a transient failure is
// an error (not_generated / not_configured / not_found mean there's no digest).
import type {WealthDigestErrorCode} from "../services/wealthDigestService.ts";

export type HomeDigestState = "ready" | "loading" | "error" | "empty";

export function homeDigestState(hasDigest: boolean, loading: boolean, errorCode: WealthDigestErrorCode | null): HomeDigestState {
    if (hasDigest) return "ready";
    if (loading) return "loading";
    if (errorCode === "transient") return "error";
    if (errorCode) return "empty";
    return "loading";
}

export const DIGEST_AREA_SUB: Record<Exclude<HomeDigestState, "ready">, string> = {
    loading: "Loading…",
    error: "Couldn't load",
    empty: "No digest yet",
};
