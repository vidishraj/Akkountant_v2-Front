import React from "react";
import styles from "./CardLoadState.module.scss";

/**
 * ak-alg5 H7: the body of a Home side card before its data is in. Loading is
 * a short skeleton; a failed load says so and offers Retry (never nothing,
 * never a ₹0).
 */
interface Props {
    phase: "loading" | "error";
    /** What failed, for the copy: "Couldn't load <what>." */
    what: string;
    onRetry: () => void;
}

const CardLoadState: React.FC<Props> = ({phase, what, onRetry}) =>
    phase === "loading" ? (
        <div className={styles.skeleton} aria-label={`Loading ${what}`}>
            <span/><span/>
        </div>
    ) : (
        <div className={styles.error} role="alert">
            <span>Couldn't load {what}.</span>
            <button type="button" className={`btn btn-ghost ${styles.retry}`} onClick={onRetry}>
                Retry
            </button>
        </div>
    );

export default CardLoadState;
