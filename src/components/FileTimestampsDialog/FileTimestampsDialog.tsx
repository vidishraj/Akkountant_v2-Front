import {useCallback, useEffect, useRef, useState} from "react";
import {getFileTimeStamps, type DataFileTimestamps} from "../../services/investmentService";
import {useMessage} from "../../contexts/MessageContext";
import useModalA11y from "../../hooks/useModalA11y";
import styles from "./FileTimestampsDialog.module.scss";

/**
 * ak-2n09 FE-1 settings restore. The pre-FE-1 right-side Settings
 * drawer surfaced "last file upload" timestamps (emailed bank-statement
 * ingestion markers) via `getFileTimeStamps()`. FE-1 (ak-1myo) dropped
 * the drawer and no replacement mount was ever wired, so this surface
 * was orphaned — the service existed but no UI consumed it.
 *
 * This dialog is the Nocturne-native wrapper. It fetches
 * `/fetchTimeStamps` on open, renders the `jobs` map as a tight
 * key/value list (bank → last-seen timestamp), and offers a refresh
 * action. No pagination — the result count is ~10 entries max (one
 * per configured bank).
 *
 * PII posture: filenames/bank-ids + ISO timestamps are not sensitive
 * per se; no raw email body / sender is surfaced here. No §4
 * reveal-on-explicit-action pattern needed.
 */

interface FileTimestampsDialogProps {
    open: boolean;
    onClose: () => void;
}

// ak-recs: /fetchTimeStamps is a FLAT {key -> HTTP-date | null} map of
// investment data-file freshness (rates / scheme details), not statement
// ingestion. Readable labels for the known keys; others are de-camelCased.
const LABELS: Record<string, string> = {
    NPSRate: "NPS rates",
    GoldRate: "Gold rates",
    MFRate: "Mutual fund rates",
    EPFRate: "EPF rates",
    PPFRate: "PPF rates",
    MFDetails: "Mutual fund details",
    NPSDetails: "NPS details",
    StockDetails: "Stock details",
    StocksOldCode: "Stock code history",
};
const labelFor = (key: string): string =>
    LABELS[key] ?? key.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/_/g, " ");

// Null values are hidden (no file yet); alphabetical by label for stability.
function sortEntries(map: DataFileTimestamps): [string, string][] {
    return Object.entries(map || {})
        .filter((e): e is [string, string] => typeof e[1] === "string" && e[1].trim() !== "")
        .sort(([a], [b]) => labelFor(a).localeCompare(labelFor(b)));
}

function formatTimestampDisplay(raw: string): string {
    if (!raw) return "—";
    const d = new Date(raw);
    if (!Number.isFinite(d.getTime())) return raw; // show raw if unparseable
    // HTTP-dates are GMT; show them in IST like the rest of the app.
    return d.toLocaleString("en-IN", {
        timeZone: "Asia/Kolkata",
        year: "numeric",
        month: "short",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
    });
}

const FileTimestampsDialog = ({open, onClose}: FileTimestampsDialogProps) => {
    const {setPayload} = useMessage();
    const [loading, setLoading] = useState(false);
    const [timestamps, setTimestamps] = useState<DataFileTimestamps>({});

    const panelRef = useRef<HTMLDivElement>(null);
    useModalA11y({
        open,
        panelRef: panelRef as React.RefObject<HTMLElement>,
    });

    const load = useCallback(async (clearCache = false) => {
        try {
            setLoading(true);
            const data = await getFileTimeStamps(clearCache);
            setTimestamps(data && typeof data === "object" ? data : {});
        } catch {
            setPayload({
                type: "error",
                message: "Failed to load data file timestamps",
            });
        } finally {
            setLoading(false);
        }
    }, [setPayload]);

    // Fetch on open; drop state on close so a next open shows a fresh
    // load spinner rather than stale data flashing in.
    useEffect(() => {
        if (open) {
            void load(false);
        } else {
            setTimestamps({});
        }
    }, [open, load]);

    // Esc-to-close — inline per useModalA11y's "caller defines Esc
    // policy" contract.
    useEffect(() => {
        if (!open) return;
        const onKey = (e: KeyboardEvent) => {
            if (e.key === "Escape") onClose();
        };
        document.addEventListener("keydown", onKey);
        return () => document.removeEventListener("keydown", onKey);
    }, [open, onClose]);

    if (!open) return null;

    const entries = sortEntries(timestamps);

    return (
        <div
            className={styles.backdrop}
            onMouseDown={onClose}
            role="presentation"
        >
            <div
                ref={panelRef}
                className={styles.panel}
                role="dialog"
                aria-modal="true"
                aria-label="Data file timestamps"
                tabIndex={-1}
                onMouseDown={(e) => e.stopPropagation()}
            >
                <div className={styles.header}>
                    <span className={styles.title}>
                        <i className="ph ph-clock" aria-hidden/>
                        <span>Data file timestamps</span>
                    </span>
                    <button
                        type="button"
                        className={styles.refreshBtn}
                        onClick={() => void load(true)}
                        disabled={loading}
                        aria-label="Refresh timestamps"
                        title="Refresh"
                    >
                        <i className="ph ph-arrows-clockwise"/>
                    </button>
                    <button
                        type="button"
                        className={styles.closeBtn}
                        onClick={onClose}
                        aria-label="Close"
                    >
                        <i className="ph ph-x"/>
                    </button>
                </div>

                <div className={styles.body}>
                    <span className={styles.subtitle}>
                        When each investment data file (rates, scheme details) was last refreshed.
                    </span>
                    {loading && entries.length === 0 ? (
                        <div className={styles.emptyState}>
                            Loading timestamps…
                        </div>
                    ) : entries.length === 0 ? (
                        <div className={styles.emptyState}>
                            No data files on record yet.
                        </div>
                    ) : (
                        <div className={styles.table}>
                            <div className={styles.tableHead}>
                                <span>Source</span>
                                <span className={styles.alignRight}>
                                    Last updated
                                </span>
                            </div>
                            {entries.map(([source, ts]) => (
                                <div key={source} className={styles.tableRow}>
                                    <span className={styles.source}>
                                        {labelFor(source)}
                                    </span>
                                    <span className={`${styles.alignRight} ${styles.timestamp}`}>
                                        {formatTimestampDisplay(ts)}
                                    </span>
                                </div>
                            ))}
                        </div>
                    )}
                </div>

                <div className={styles.footer}>
                    <button
                        type="button"
                        className={`btn btn-primary ${styles.closeAction}`}
                        onClick={onClose}
                    >
                        Close
                    </button>
                </div>
            </div>
        </div>
    );
};

export default FileTimestampsDialog;
