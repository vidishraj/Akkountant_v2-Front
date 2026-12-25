import {useEffect, useCallback, useId, useState} from "react";
import {debounce} from "lodash";
import {useFileFilterContext} from "../../contexts/FileFilterContext.tsx";
import {useUser} from "../../contexts/GlobalContext.tsx";
import {bankName} from "../../utils/bankLabels.ts";
// ak-wfur: same filter-row primitives as the ledger row (one design language).
import styles from "../TransactionFilterComponent/TransactionFilter.module.scss";

/**
 * ak-wfur: Statements filter row per Transactions.dc.html › Statements —
 * File Name · account · from "to" to · Sort select (+ direction) · Clear.
 * The sort select replaces the old SortedBy footer control (same columns,
 * same FileFilterContext SET_SORT_BY), so no sort capability is lost.
 */
const SORT_OPTS: {value: string; label: string}[] = [
    {value: "uploadDate", label: "Sort: Upload date"},
    {value: "fileName", label: "Sort: File name"},
    {value: "bank", label: "Sort: Bank"},
];

const FileFilterCompact = ({apply, isMobile, setDrawerState}: {
    apply: () => void,
    isMobile: boolean,
    setDrawerState: () => void,
}) => {
    const {state, dispatch} = useFileFilterContext();
    const {fileName, startDate, endDate, bank, sortBy} = state;
    const {optedBanks} = useUser();
    // Phones: account, dates, sort and Clear sit behind a "Filters" toggle
    // (same pattern as the ledger row, ak-mpps) instead of a 4-row wrap.
    const [filtersOpen, setFiltersOpen] = useState(false);
    const advancedId = useId();
    const activeFilters = (startDate || endDate ? 1 : 0) + (bank ? 1 : 0);

    // eslint-disable-next-line react-hooks/exhaustive-deps
    const fetchData = useCallback(() => apply(), [startDate, endDate, bank, fileName]);

    // eslint-disable-next-line react-hooks/exhaustive-deps
    const debouncedFetchData = useCallback(debounce(fetchData, 500), [fetchData]);

    // Trigger debounced fetch when the state changes
    useEffect(() => {
        debouncedFetchData();
        return () => debouncedFetchData.cancel(); // Cleanup on unmount or dependency change
    }, [debouncedFetchData]);

    const asc = sortBy.sortDirection === "asc";

    return (
        <section className={styles.container} aria-label="Statement filters">
            {isMobile && (
                <button
                    type="button"
                    className={`btn btn-secondary btn-icon ${styles.iconBtn}`}
                    onClick={setDrawerState}
                    aria-label="Open calendar and side panels"
                    title="Calendar & panels"
                >
                    <i className="ph ph-sidebar-simple" aria-hidden="true"/>
                </button>
            )}
            <div className={styles.searchWrap}>
                <i className={`ph ph-magnifying-glass ${styles.searchIcon}`} aria-hidden="true"/>
                <input
                    type="text"
                    placeholder="File Name"
                    aria-label="File name"
                    value={fileName}
                    onChange={(e) => dispatch({type: "SET_FILE_NAME", payload: e.target.value})}
                    className={`input ${styles.searchInput}`}
                />
            </div>

            {/* Phones only (hidden on wider screens by CSS). */}
            <button
                type="button"
                className={`btn btn-secondary ${styles.filtersToggle}`}
                aria-expanded={filtersOpen}
                aria-controls={advancedId}
                onClick={() => setFiltersOpen((o) => !o)}
            >
                <i className="ph ph-sliders-horizontal" aria-hidden="true"/>
                Filters{activeFilters > 0 ? ` (${activeFilters})` : ""}
            </button>

            <div id={advancedId} className={`${styles.advanced} ${styles.statementsAdvanced} ${filtersOpen ? styles.advancedOpen : ""}`}>
            <select
                value={bank}
                aria-label="Account"
                onChange={(e) => dispatch({type: "SET_BANK", payload: e.target.value})}
                className={`input ${styles.bankSelect}`}
            >
                <option value="">All accounts</option>
                {optedBanks.map((option) => (
                    <option key={option} value={option}>{bankName(option)}</option>
                ))}
            </select>

            <input
                type="date"
                title="From"
                aria-label="From date"
                value={startDate}
                onChange={(e) => dispatch({type: "SET_START_DATE", payload: e.target.value})}
                className={`input ${styles.dateInput}`}
            />
            <span className={styles.toLabel}>to</span>
            <input
                type="date"
                title="To"
                aria-label="To date"
                value={endDate}
                onChange={(e) => dispatch({type: "SET_END_DATE", payload: e.target.value})}
                className={`input ${styles.dateInput}`}
            />

            <select
                value={sortBy.sortBy}
                aria-label="Sort by"
                onChange={(e) => dispatch({type: "SET_SORT_BY", payload: {...sortBy, sortBy: e.target.value}})}
                className={`input ${styles.sortSelect}`}
            >
                {SORT_OPTS.map((o) => (
                    <option key={o.value} value={o.value}>{o.label}</option>
                ))}
            </select>
            <button
                type="button"
                className={`btn btn-secondary btn-icon ${styles.iconBtn}`}
                onClick={() => dispatch({
                    type: "SET_SORT_BY",
                    payload: {...sortBy, sortDirection: asc ? "desc" : "asc"},
                })}
                title={asc ? "Ascending" : "Descending"}
                aria-label={`Sort direction: ${asc ? "ascending" : "descending"}`}
            >
                <i className={`ph ${asc ? "ph-sort-ascending" : "ph-sort-descending"}`} aria-hidden="true"/>
            </button>

            <button
                type="button"
                className={`btn btn-ghost ${styles.clearBtn}`}
                title="Clear Filters"
                onClick={() => dispatch({type: "RESET_FILTERS"})}
            >
                <i className="ph ph-funnel-x" aria-hidden="true"/>
                Clear
            </button>
            </div>
        </section>
    );
};

export default FileFilterCompact;
