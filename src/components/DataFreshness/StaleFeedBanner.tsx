import React, {useEffect} from "react";
import {refreshDataFreshness, useDataFreshness} from "../../services/freshnessStore.ts";
import {notUpdatingText, staleSources} from "../../utils/serverInvestments.ts";
import styles from "./StaleFeedBanner.module.scss";

/**
 * ak-52lq: "not updating since" line on an asset page, one per stale data
 * feed for that asset (GET /dataFreshness, ak-54l6). Nothing while the
 * freshness is unknown or every feed is fresh.
 */
const StaleFeedBanner: React.FC<{asset: string}> = ({asset}) => {
    const sources = useDataFreshness();
    useEffect(() => {
        void refreshDataFreshness();
    }, []);
    const stale = sources ? staleSources(sources, asset) : [];
    if (stale.length === 0) return null;
    return (
        <div className={styles.banner} role="status">
            <i className="ph ph-clock-countdown" aria-hidden="true"/>
            <div className={styles.lines}>
                {stale.map((s) => (
                    <span key={s.key}>{notUpdatingText(s)}. Values that use it may be out of date.</span>
                ))}
            </div>
        </div>
    );
};

export default StaleFeedBanner;
