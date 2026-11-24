import React from "react";
import styles from "./DegradedDedupBanner.module.scss";

/**
 * ak-dngn degraded-dedup warning, shared (ak-cvqr) by TransactionSummary's
 * email-scan result and the assistant's `ingest_notice` SSE event so both
 * surfaces carry the SAME copy. `count` is the BE's `degraded_dedup_rows`
 * (summed per turn for the assistant), consumed verbatim. The caller decides
 * visibility; this renders nothing for a count of 0 or less.
 */
interface DegradedDedupBannerProps {
    count: number;
    onDismiss?: () => void;
}

const DegradedDedupBanner: React.FC<DegradedDedupBannerProps> = ({count, onDismiss}) => {
    if (!(count > 0)) return null;
    return (
        <div role="status" aria-live="polite" className={styles.banner}>
            <i className={`ph ph-warning-circle ${styles.icon}`} aria-hidden="true"/>
            <div className={styles.text}>
                <strong>{count}</strong>
                {" row"}
                {count === 1 ? "" : "s"}
                {" used degraded dedup during this import — the extractor missed both reference ID and line position on these rows. Review the ingested transactions against your source PDF to confirm no legitimate duplicates were silently collapsed."}
            </div>
            {onDismiss && (
                <button
                    type="button"
                    onClick={onDismiss}
                    className={styles.dismiss}
                    aria-label="Dismiss degraded-dedup warning"
                >
                    Dismiss
                </button>
            )}
        </div>
    );
};

export default DegradedDedupBanner;
