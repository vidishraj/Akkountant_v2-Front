/** ak-dngn / ak-b5sv: defensive count parse — non-number, NaN or negative → 0. */
export const parseDedupCount = (raw: unknown): number =>
    typeof raw === "number" && Number.isFinite(raw) && raw > 0 ? raw : 0;
