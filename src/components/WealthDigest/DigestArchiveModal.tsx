import React, {useEffect, useRef, useState} from "react";
import {
    WealthDigest,
    WealthDigestError,
    fetchDigestByDate,
} from "../../services/wealthDigestService";
import useModalA11y from "../../hooks/useModalA11y.ts";
import style from "./WealthDigest.module.scss";
import {recentIstDays} from "../../utils/istDate.ts";
import {archiveDayLabel} from "../../utils/newsTime.ts";

interface DigestArchiveModalProps {
    open: boolean;
    onClose: () => void;
    onSelectDigest: (digest: WealthDigest) => void;
}

const HISTORY_DAYS = 30;

// ak-71dv: IST days. The old toISOString() list was UTC days, so from 00:00
// to 05:30 IST it started at yesterday and today's digest was missing.
function buildDateOptions(): string[] {
    return recentIstDays(HISTORY_DAYS);
}

/**
 * FE-6 (ak-jhy8) Nocturne-skinned digest archive modal. MUI Dialog/List/
 * TextField/Button dropped; Nocturne backdrop + panel (same shape as
 * DepositsComponent / RatesModal from FE-5) with Esc + click-outside.
 *
 * a11y: ak-cqfn applies FE-7's shared useModalA11y hook here (focus-
 * on-open to the close button, focus-restore to the opening trigger,
 * tab-trap). Esc-to-close stays inline — see hook docstring for the
 * deliberate "no-Esc" contract.
 */
const DigestArchiveModal: React.FC<DigestArchiveModalProps> = ({
    open,
    onClose,
    onSelectDigest,
}) => {
    const [selectedDate, setSelectedDate] = useState<string | null>(null);
    const [loading, setLoading] = useState(false);
    const [notFound, setNotFound] = useState<string | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [dateOptions, setDateOptions] = useState<string[]>([]);

    const panelRef = useRef<HTMLDivElement>(null);
    useModalA11y({open, panelRef: panelRef as React.RefObject<HTMLElement>, onBack: onClose});

    useEffect(() => {
        if (open) {
            setDateOptions(buildDateOptions());
            setSelectedDate(null);
            setNotFound(null);
            setError(null);
        }
    }, [open]);

    useEffect(() => {
        if (!open) return;
        const onKey = (e: KeyboardEvent) => {
            if (e.key === "Escape") onClose();
        };
        document.addEventListener("keydown", onKey);
        return () => document.removeEventListener("keydown", onKey);
    }, [open, onClose]);

    const handleSelect = async (date: string) => {
        setSelectedDate(date);
        setLoading(true);
        setNotFound(null);
        setError(null);
        try {
            const digest = await fetchDigestByDate(date);
            onSelectDigest(digest);
            onClose();
        } catch (err) {
            if (err instanceof WealthDigestError && err.code === "not_found") {
                setNotFound(date);
            } else {
                setError(err instanceof Error ? err.message : "Failed to load that digest");
            }
        } finally {
            setLoading(false);
        }
    };

    if (!open) return null;

    return (
        <div className={style.archiveBackdrop} onMouseDown={onClose} role="presentation">
            <div
                ref={panelRef}
                className={style.archivePanel}
                role="dialog"
                aria-modal="true"
                aria-label="Past digests"
                tabIndex={-1}
                onMouseDown={(e) => e.stopPropagation()}
            >
                <div className={style.archiveHeader}>
                    <span className={style.archiveTitle}>Past digests</span>
                    <button
                        type="button"
                        onClick={onClose}
                        className={`btn btn-icon ${style.archiveCloseBtn}`}
                        aria-label="Close"
                    >
                        <i className="ph ph-x"/>
                    </button>
                </div>
                <div className={style.archiveDialogContent}>
                    <p className={style.archiveHint}>
                        Pick a date from the past {HISTORY_DAYS} days. Not every day will have a
                        digest — some days the task doesn't run.
                    </p>

                    <label className={style.archiveDateInputLabel}>
                        <span>Jump to date</span>
                        <input
                            type="date"
                            value={selectedDate ?? ""}
                            onChange={(e) => setSelectedDate(e.target.value || null)}
                            onBlur={() => {
                                if (selectedDate) void handleSelect(selectedDate);
                            }}
                            className={style.archiveDateInput}
                        />
                    </label>

                    <ul className={style.archiveList}>
                        {dateOptions.map((d) => (
                            <li key={d}>
                                <button
                                    type="button"
                                    onClick={() => handleSelect(d)}
                                    disabled={loading}
                                    className={`${style.archiveListItem} ${selectedDate === d ? style.archiveListItemActive : ""}`}
                                >
                                    {/* ak-woby (yr1w W8): "Thu, 24 Dec", not "2026-12-24". */}
                                    <time dateTime={d}>{archiveDayLabel(d)}</time>
                                </button>
                            </li>
                        ))}
                    </ul>

                    {notFound && (
                        <div className={style.archiveNotice}>
                            No digest for {archiveDayLabel(notFound)}. Try another date.
                        </div>
                    )}
                    {error && (
                        <div className={`${style.archiveNotice} ${style.archiveNoticeError}`}>
                            {error}
                        </div>
                    )}
                </div>
                <div className={style.archiveFooter}>
                    <button
                        type="button"
                        onClick={onClose}
                        className={`btn btn-secondary ${style.archiveCancelBtn}`}
                    >
                        Cancel
                    </button>
                </div>
            </div>
        </div>
    );
};

export default DigestArchiveModal;
