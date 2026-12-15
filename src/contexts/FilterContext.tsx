import React, {createContext, useContext, useReducer} from "react";
import {SortType} from "./FileFilterContext.tsx";
import {Transaction} from "../utils/interfaces.ts";
import type {TransferTotals} from "../utils/transferTotals.ts";
import {thisMonthFilter} from "../utils/netFlowLabel.ts";


interface Transactions {
    transaction: Transaction[];
    // ak-5rg0 (ak-p3id companion): rebind to the BE's canonical
    // positive-magnitude money fields. `credits` is now the POSITIVE
    // magnitude of inflows (BE's `in_sum`); `debits` is the POSITIVE
    // magnitude of outflows (BE's `out_sum`); `net` is the BE-
    // authoritative signed sum (`in_sum - out_sum`). Pre-ak-p3id the
    // FE re-derived net = credits - debits where `credits` was
    // signed-NEGATIVE, so the subtraction flipped the sign and the
    // Transactions header rendered "+In > Out" as a negative Net.
    // CONSUMEd verbatim from BE now — no FE re-derivation.
    credits: number;  // in_sum magnitude (≥ 0)
    debits: number;   // out_sum magnitude (≥ 0)
    net: number;      // signed in_sum - out_sum
    // ak-ops3 (BE ak-qzro): own-account transfers left out of the three
    // above; null when the BE doesn't report them.
    transfers?: TransferTotals | null;
}

export type TransactionSource = 'all' | 'statement' | 'email';
// ak-f5vf: default stays 'statement' (pre-existing behaviour) so the
// default totals are unchanged; 'all' is opt-in from the source toggle.
export const DEFAULT_SOURCE: TransactionSource = 'statement';

// Define the filter state type
interface FilterState {
    searchTerm: string;
    startDate: string;
    endDate: string;
    bank: string;
    month: string;
    // ak-f5vf: 'all' = no source filter (BE omits the clause).
    source: TransactionSource;
    sortBy: SortType;
    limit: number;
    transactions: Transactions;
    page: number;
    transactionCount: number;
}

// Initial state
const initialState: FilterState = {
    searchTerm: "",
    startDate: "",
    endDate: "",
    bank: "",
    source: DEFAULT_SOURCE,
    sortBy: {
        sortBy: 'date',
        sortDirection: 'desc'
    },
    limit: 100,
    month: "",
    transactions: {transaction: [], credits: 0, debits: 0, net: 0},
    page: 0,
    transactionCount: 0,
};

// In FilterContext
type FilterAction =
    | { type: "SET_SEARCH_TERM"; payload: string }
    | { type: "SET_START_DATE"; payload: string }
    | { type: "SET_END_DATE"; payload: string }
    | { type: "SET_BANK"; payload: string }
    | { type: "SET_SORT_BY"; payload: SortType }
    | { type: "SET_LIMIT"; payload: number }
    | { type: "SET_MONTH"; payload: string }
    | { type: "SET_SOURCE"; payload: TransactionSource }
    | { type: "SET_PAGE"; payload: number }
    | { type: "SET_TRANSACTIONS"; payload: Transactions }
    | { type: "SET_TRANSACTION_COUNT"; payload: number }
    | { type: "APPLY" }
    | { type: "RESET_FILTERS" };

const filterReducer = (state: FilterState, action: FilterAction): FilterState => {
    switch (action.type) {
        case "SET_SEARCH_TERM":
            return {...state, searchTerm: action.payload};
        // ak-0ziu: a hand-picked date (or a calendar day) is no longer "the
        // month", so the Month select and the period label stop claiming it.
        // The Month handler sets the dates first, then the month.
        case "SET_START_DATE":
            return {...state, startDate: action.payload, month: action.payload === state.startDate ? state.month : ""};
        case "SET_END_DATE":
            return {...state, endDate: action.payload, month: action.payload === state.endDate ? state.month : ""};
        case "SET_BANK":
            return {...state, bank: action.payload};
        case "SET_SOURCE":
            return {...state, source: action.payload};
        case "SET_MONTH":
            return {...state, month: action.payload};
        case "SET_PAGE":
            return {...state, page: action.payload};
        case "SET_TRANSACTIONS":
            return {...state, transactions: action.payload};
        case "SET_TRANSACTION_COUNT":
            return {...state, transactionCount: action.payload};
        case "SET_SORT_BY":
            return {...state, sortBy: action.payload};
        case "SET_LIMIT":
            return {...state, limit: action.payload};
        case "RESET_FILTERS":
            return {
                ...state,
                searchTerm: "",
                startDate: "",
                endDate: "",
                bank: "",
                month: "",
                source: DEFAULT_SOURCE,
                page: 0, // Reset to first page when clearing filters
            };
        default:
            throw new Error(`Unknown action type: ${action}`);
    }
};

// Create Context
const FilterContext = createContext<{
    state: FilterState;
    dispatch: React.Dispatch<FilterAction>;
}>({
    state: initialState,
    dispatch: () => undefined,
});

// Provider component
export const FilterProvider: React.FC<{ children: React.ReactNode }> = ({children}) => {
    // ak-0ziu (ak-bfc3): Transactions opens on THIS month (in/out for the
    // month under the money-in-accounts headline); Clear still means all time.
    const [state, dispatch] = useReducer(filterReducer, initialState, (s): FilterState => ({...s, ...thisMonthFilter()}));

    return (
        <FilterContext.Provider value={{state, dispatch}}>
            {children}
        </FilterContext.Provider>
    );
};

// Custom hook to use FilterContext
export const useFilterContext = () => {
    const context = useContext(FilterContext);
    if (!context) {
        throw new Error("useFilterContext must be used within a FilterProvider");
    }
    return context;
};
