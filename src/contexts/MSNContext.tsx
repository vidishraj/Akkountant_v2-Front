import React, {createContext, ReactNode, useContext, useReducer} from 'react';
import {LOAD_FAILURE_GROUP, assetLoadName} from "../utils/loadFailureToast.ts";
import {
    EPGResponse,
    MSNListResponse,
    MSNSummaryResponse,
} from "../utils/interfaces";
import {
    deleteAll,
    fetchCompleteEPG,
    fetchSecuritiesList, fetchSecurityTransactions,
    fetchSummary,
    fetchUserSecurities,
    fetchFOSummary,
    fetchRealizedPnL,
} from "../services/investmentService";
import {FOSummaryResponse, RealizedPnLResponse} from "../utils/interfaces";
import {useMessage} from "./MessageContext";
import {
    ASSET_SERVICE_TYPE,
    DeleteAllSpec,
    isMarketListKey,
    MarketListKey,
    deleteAllSucceeded,
    deleteAllSuccessText,
} from "../utils/assetDelete";
import {
    initialSummaryStatus,
    statusOnFetchError,
    statusOnFetchStart,
    statusOnInvalidate,
    SummaryKey,
    isSummaryPayload,
    SummaryStatusMap,
} from "../utils/portfolioTotals";

// Define interfaces for selected card, summary context, list context, loader, loading state, and MSN state

interface SelectedCard {
    mf: boolean;
    stocks: boolean;
    nps: boolean;
    epf: boolean;
    ppf: boolean;
    gold: boolean;
}

interface SummaryContext {
    mf: MSNSummaryResponse;
    stocks: MSNSummaryResponse;
    nps: MSNSummaryResponse;
    epf: EPGResponse;
    gold: EPGResponse;
    ppf: EPGResponse;

    [key: string]: any;
}

interface ListContext {
    mf: MSNListResponse[];
    stocks: MSNListResponse[];
    nps: MSNListResponse[];

    [key: string]: any;
}

interface TransactionContext {
    mf: [];
    stocks: [];
    nps: [];

    [key: string]: any;
}

interface MSNLoader {
    summary: boolean;
    list: boolean;
    transactions: boolean;
    /** ak-4wg4: the last holdings-list fetch failed (list shows "Couldn't load"). */
    listError?: boolean;
    /** ak-o1xo: the last transactions fetch failed (detail shows "Couldn't load" + Retry). */
    transactionsError?: boolean;
}

interface LoadingState {
    stocks: MSNLoader;
    mf: MSNLoader;
    nps: MSNLoader;
    epf: MSNLoader;
    ppf: MSNLoader;
    gold: MSNLoader;

    [key: string]: any;
}

// Define the shape of the state
interface MSNState {
    stockFileUpload: boolean;
    selectedCard: SelectedCard;
    summaries: SummaryContext;
    lists: ListContext;
    transactions: TransactionContext;
    loadingState: LoadingState;
    realizedPnl: RealizedPnLResponse | null;
    foSummary: FOSummaryResponse | null;
    // ak-alg5 I6: the last history fetch failed (data stays as last known).
    historyError: {realizedPnl: boolean; fo: boolean};
    // ak-s74k: per-asset summary load state. The zero-initialised
    // `summaries` above are NOT data — consumers that aggregate them must
    // wait for every key to reach "loaded" (see utils/portfolioTotals).
    summaryStatus: SummaryStatusMap;
}

// Define the shape of the actions
type MSNAction =
    | { type: 'HistoryErrorSetter'; key: 'realizedPnl' | 'fo'; value: boolean }
    | { type: 'OpenStockFileUpload'; payload: boolean }
    | { type: 'CardSelector'; payload: SelectedCard }
    | { type: 'ResetCardSelector' }
    | { type: 'MSNSummarySetter'; payload: any }
    | { type: 'MSNTransactionSetter'; payload: any }
    | { type: 'MSNListSetter'; payload: Partial<ListContext> }
    | { type: 'MSNLoaderSetter'; payload: any }
    | { type: 'RealizedPnLSetter'; payload: RealizedPnLResponse | null }
    | { type: 'FOSummarySetter'; payload: FOSummaryResponse | null }
    | { type: 'SummaryFetchStart'; key: SummaryKey }
    | { type: 'SummaryFetchSuccess'; key: SummaryKey }
    | { type: 'SummaryFetchError'; key: SummaryKey }
    | { type: 'SummaryInvalidate'; key: SummaryKey };

// Initial state
const initialSummaryState: MSNSummaryResponse = {
    totalValue: 0,
    currentValue: 0,
    changePercent: 0,
    changeAmount: 0,
    count: 0,
    marketStatus: false,
};

const initialEPGSummaryState: EPGResponse = {
    deposits: [],
    net: 0,
    netProfit: 0,
    transactions: [],
    unAccountedProfit: undefined
};

const initialLoadingState: MSNLoader = {
    summary: false,
    list: false,
    transactions: false
};
const initalSelectedCard = {
    mf: false,
    stocks: false,
    nps: false,
    epf: false,
    ppf: false,
    gold: false
}

const initialState: MSNState = {
    stockFileUpload: false,
    selectedCard: initalSelectedCard,
    summaries: {
        mf: initialSummaryState,
        stocks: initialSummaryState,
        nps: initialSummaryState,
        epf: initialEPGSummaryState,
        gold: initialEPGSummaryState,
        ppf: initialEPGSummaryState,
    },
    lists: {
        mf: [],
        stocks: [],
        nps: [],
    },
    transactions: {
        mf: [],
        stocks: [],
        nps: [],
    },
    loadingState: {
        stocks: initialLoadingState,
        mf: initialLoadingState,
        nps: initialLoadingState,
        epf: initialLoadingState,
        ppf: initialLoadingState,
        gold: initialLoadingState
    },
    realizedPnl: null,
    foSummary: null,
    historyError: {realizedPnl: false, fo: false},
    summaryStatus: initialSummaryStatus,
};

// Reducer function to manage state transitions
const msnReducer = (state: MSNState, action: MSNAction): MSNState => {
    switch (action.type) {
        case 'OpenStockFileUpload':
            return {...state, stockFileUpload: action.payload};
        case 'CardSelector':
            return {...state, selectedCard: action.payload};
        case 'ResetCardSelector':
            return {...state, selectedCard: initalSelectedCard};
        case 'MSNSummarySetter':
            return {...state, summaries: {...state.summaries, ...action.payload}};
        case 'MSNListSetter':
            // ak-4wg4: merge per key; callers send only their own list, so a
            // stale `state.lists` captured in a closure can't wipe another.
            return {...state, lists: {...state.lists, ...action.payload}};
        case 'MSNTransactionSetter':
            return {...state, transactions: {...state.transactions, ...action.payload}};
        case 'MSNLoaderSetter': {
            // ak-4wg4: merge one level deep ({[asset]: {list: true}}) against
            // the CURRENT state, never a closure copy.
            const next = {...state.loadingState} as Record<string, MSNLoader>;
            for (const [k, v] of Object.entries(action.payload as Record<string, Partial<MSNLoader>>)) {
                next[k] = {...(next[k] ?? initialLoadingState), ...v};
            }
            return {...state, loadingState: next as unknown as LoadingState};
        }
        case 'HistoryErrorSetter':
            return state.historyError[action.key] === action.value
                ? state
                : {...state, historyError: {...state.historyError, [action.key]: action.value}};
        case 'RealizedPnLSetter':
            return {...state, realizedPnl: action.payload};
        case 'FOSummarySetter':
            return {...state, foSummary: action.payload};
        case 'SummaryFetchStart':
            return {
                ...state,
                summaryStatus: {
                    ...state.summaryStatus,
                    [action.key]: statusOnFetchStart(state.summaryStatus[action.key]),
                },
            };
        case 'SummaryFetchSuccess':
            return {...state, summaryStatus: {...state.summaryStatus, [action.key]: "loaded"}};
        case 'SummaryFetchError':
            return {
                ...state,
                summaryStatus: {
                    ...state.summaryStatus,
                    [action.key]: statusOnFetchError(state.summaryStatus[action.key]),
                },
            };
        case 'SummaryInvalidate':
            return {...state, summaryStatus: {...state.summaryStatus, [action.key]: statusOnInvalidate()}};
        default:
            return state;
    }
};

// Define the shape of the context value
interface MSNContextType {
    state: MSNState;
    dispatch: React.Dispatch<MSNAction>;
    fetchAndSetSummary: (serviceType: string, clearCache: boolean) => Promise<void>;
    fetchAndSetSearchItems: () => Promise<MSNListResponse[]>;
    /** `asset` pins the list to refetch; default = the selected card's. */
    fetchAndSetUserSecurities: (clearCache?: boolean, asset?: MarketListKey) => Promise<void>;

    deleteComplete: (spec: DeleteAllSpec) => Promise<void>;
    AllInfoForEpf: (serviceType: string, clearCache: boolean) => Promise<void>;
    getServiceType: () => string;
    getContextKey: () => any;
    fetchTransactions: (serviceType: string, clearCache: boolean) => Promise<void>;
    globalInvestmentRefresh: () => void;
    fetchAndSetFOSummary: (clearCache?: boolean) => Promise<void>;
    fetchAndSetRealizedPnL: (clearCache?: boolean) => Promise<void>;

}

// Create the context
const MSNContext = createContext<MSNContextType | undefined>(undefined);

// Define the provider component
interface MSNProviderProps {
    children: ReactNode;
}

export const MSNProvider: React.FC<MSNProviderProps> = ({children}) => {
    const [state, dispatch] = useReducer(msnReducer, initialState);

    const getServiceType = (): string => (
        state.selectedCard.mf ? "Mutual_Funds" :
            state.selectedCard.stocks ? "Stocks" :
                state.selectedCard.ppf ? "PF" :
                    state.selectedCard.gold ? "Gold" :
                        state.selectedCard.epf ? "EPF" : "NPS"
    );

    const getContextFromService = (serviceType: string): keyof SummaryContext => {
        switch (serviceType) {
            case "Mutual_Funds":
                return "mf";
            case "Stocks":
                return "stocks";
            case "EPF":
                return "epf";
            case "Gold":
                return "gold";
            case "PF":
                return "ppf";
            case "NPS":
            default:
                return "nps";
        }
    };

    const getContextKey = (): keyof ListContext => (
        state.selectedCard.mf ? "mf" :
            state.selectedCard.stocks ? "stocks" : "nps"
    );

    const serviceType = getServiceType();
    const contextKey = getContextKey();
    const {setPayload} = useMessage();

    const fetchAndSetSummary = (serviceType: string, clearCache: boolean): Promise<void> => {
        const context = getContextFromService(serviceType);
        dispatch({type: "MSNLoaderSetter", payload: {[context]: {summary: true}}});

        dispatch({type: "SummaryFetchStart", key: context as SummaryKey});

        return fetchSummary(serviceType, clearCache)
            .then((response) => {
                if (!isSummaryPayload(context as SummaryKey, response.data)) {
                    // ak-beju (I1): malformed / error body → the catch below.
                    throw new Error(`unexpected ${serviceType} summary shape`);
                }
                dispatch({
                    type: "MSNSummarySetter",
                    payload: {[context]: response.data},
                });
                dispatch({type: "SummaryFetchSuccess", key: context as SummaryKey});
            })
            .catch((err) => {
                dispatch({type: "SummaryFetchError", key: context as SummaryKey});
                setPayload({
                    type: "error",
                    message: `Couldn't load ${assetLoadName(serviceType)}.`,
                    group: LOAD_FAILURE_GROUP,
                    groupLabel: assetLoadName(serviceType),
                });
                console.error(`Error fetching ${serviceType} summary:`, err);
            })
            .finally(() => {
                dispatch({type: "MSNLoaderSetter", payload: {[context]: {summary: false}}});
            });
    };

    const fetchAndSetUserSecurities = (clearCache = false, asset?: MarketListKey): Promise<void> => {
        // Pin the key + service at call time (ak-4wg4 stale-closure fix).
        // ak-93a3 (4wg4 m2): a caller acting on a known asset (an upload, a
        // delete-all) names it, so the list it changed is the one refetched
        // even if another card is selected.
        const key = asset ?? contextKey;
        const svc = asset ? ASSET_SERVICE_TYPE[asset] : serviceType;
        dispatch({type: "MSNLoaderSetter", payload: {[key]: {list: true, listError: false}}});

        return fetchUserSecurities(svc, clearCache)
            .then((response) => {
                const data = Array.isArray(response.data) ? response.data : [];
                dispatch({type: "MSNListSetter", payload: {[key]: data}});
            })
            .catch((error) => {
                dispatch({type: "MSNLoaderSetter", payload: {[key]: {listError: true}}});
                setPayload({
                    type: "error",
                    message: `Couldn't load ${assetLoadName(svc)}.`,
                    group: LOAD_FAILURE_GROUP,
                    groupLabel: assetLoadName(svc),
                });
                console.error(`Error fetching user securities for ${svc}:`, error);
            })
            .finally(() => {
                dispatch({type: "MSNLoaderSetter", payload: {[key]: {list: false}}});
            });
    };

    const fetchAndSetSearchItems = async (): Promise<MSNListResponse[]> => {
        try {
            const response = await fetchSecuritiesList(serviceType);
            if (response.status === 200 && Array.isArray(response.data.data)) {
                return response.data.data.map((item: MSNListResponse, index: number) => ({
                    id: index,
                    name: contextKey === "stocks" ? item.stockCode : contextKey === "nps" ? item.name : item.schemeName,
                    code: contextKey === "mf" ? item.schemeCode : contextKey === 'nps' ? item.id : undefined,
                }));
            } else {
                setPayload({
                    type: "error",
                    message: `Error fetching info for ${serviceType}. Try again.`
                });
            }
            return [];
        } catch (error) {
            setPayload({
                type: "error",
                message: `Error fetching info for ${serviceType}. Try again.`
            });
            console.error(`Error fetching securities list for ${serviceType}:`, error);
            return [];
        }
    };

    // ak-k9d8: acts ONLY on the spec the confirm dialog showed — never
    // re-derives the asset from selectedCard / getServiceType().
    // ak-4wg4: success = any 2xx (the ak-53hk body is {asset_type, deleted},
    // no `message`); then refetch bypassing the cache. Returns the promise so
    // callers can await it.
    const deleteComplete = async (spec: DeleteAllSpec): Promise<void> => {
        let ok = false;
        let data: unknown = null;
        try {
            const response = await deleteAll(spec.serviceType, spec.confirm);
            ok = deleteAllSucceeded(response.status, response.data);
            data = response.data;
        } catch {
            ok = false;
        }
        if (!ok) {
            setPayload({
                type: "error",
                message: `Error deleting all ${spec.displayName}. Try again.`
            });
            return;
        }
        setPayload({type: "success", message: deleteAllSuccessText(spec.displayName, data)});
        // ak-93a3 (4wg4 m1): the totals on screen are the deleted ones; if the
        // refetch below fails the hero shows its error, not those as "stale".
        dispatch({type: "SummaryInvalidate", key: spec.assetKey});
        // Each fetcher catches + toasts its own failure, so these never reject.
        if (isMarketListKey(spec.assetKey)) {
            const refetches: Promise<void>[] = [
                fetchAndSetUserSecurities(true, spec.assetKey),
                fetchAndSetSummary(spec.serviceType, true),
            ];
            if (spec.assetKey === "stocks") {
                // Delete all removes the sales + F&O-linked rows too.
                refetches.push(
                    fetchAndSetRealizedPnL(true),
                    fetchAndSetFOSummary(true),
                    fetchTransactions(spec.serviceType, true),
                );
            }
            await Promise.all(refetches);
        } else {
            await AllInfoForEpf(spec.serviceType, true);
        }
    };

    const AllInfoForEpf = async (serviceTy: string, clearCache: boolean): Promise<void> => {
        const serviceType = getContextFromService(serviceTy);
        dispatch({type: "MSNLoaderSetter", payload: {[serviceType]: {summary: true}}});
        dispatch({type: "SummaryFetchStart", key: serviceType as SummaryKey});
        return fetchCompleteEPG(serviceTy, clearCache)
            .then((response) => {
                // ak-beju (I1): a 200 that isn't a summary is a failed load.
                if (response.status === 200 && isSummaryPayload(serviceType as SummaryKey, response.data)) {
                    dispatch({
                        type: "MSNSummarySetter",
                        payload: {[serviceType]: response.data}
                    });
                    dispatch({type: "SummaryFetchSuccess", key: serviceType as SummaryKey});
                } else {
                    dispatch({type: "SummaryFetchError", key: serviceType as SummaryKey});
                }
            })
            .catch(() => {
                dispatch({type: "SummaryFetchError", key: serviceType as SummaryKey});
                setPayload({
                    type: "error",
                    message: `Couldn't load ${assetLoadName(serviceTy)}.`,
                    group: LOAD_FAILURE_GROUP,
                    groupLabel: assetLoadName(serviceTy),
                });
            }).finally(() => {
            dispatch({
                type: "MSNLoaderSetter",
                payload: {[serviceType]: {summary: false}}
            });
        });
    };
    const fetchTransactions = async (serviceTy: string, clearCache: boolean): Promise<void> => {
        const serviceType = getContextFromService(serviceTy);
        const key = contextKey;
        // ak-o1xo: track load/error per asset so the detail can say "Loading"
        // or "Couldn't load · Retry" instead of an empty table (and no longer
        // the unrelated "Error fetching EPG" toast).
        dispatch({type: "MSNLoaderSetter", payload: {[key]: {transactions: true, transactionsError: false}}});
        return fetchSecurityTransactions(serviceTy, clearCache)
            .then((response) => {
                if (response.status === 200 && Array.isArray(response.data)) {
                    dispatch({
                        type: "MSNTransactionSetter",
                        payload: {[key]: response.data}
                    });
                } else {
                    dispatch({type: "MSNLoaderSetter", payload: {[key]: {transactionsError: true}}});
                }
            })
            .catch((err) => {
                dispatch({type: "MSNLoaderSetter", payload: {[key]: {transactionsError: true}}});
                console.error(`Error fetching ${serviceType} transactions:`, err);
            })
            .finally(() => {
                dispatch({type: "MSNLoaderSetter", payload: {[key]: {transactions: false}}});
            });
    };

    const fetchAndSetFOSummary = (clearCache = false): Promise<void> => {
        dispatch({type: "HistoryErrorSetter", key: "fo", value: false});
        return fetchFOSummary(clearCache)
            .then((response) => {
                dispatch({
                    type: "MSNSummarySetter",
                    payload: {fo: response.data},
                });
                dispatch({
                    type: "FOSummarySetter",
                    payload: response.data,
                });
            })
            .catch((err) => {
                dispatch({type: "HistoryErrorSetter", key: "fo", value: true});
                setPayload({
                    type: "error",
                    message: "Error fetching F&O summary. Try again."
                });
                console.error("Error fetching FO summary:", err);
            });
    };

    const fetchAndSetRealizedPnL = (clearCache = false): Promise<void> => {
        dispatch({type: "HistoryErrorSetter", key: "realizedPnl", value: false});
        return fetchRealizedPnL("Stocks", clearCache)
            .then((response) => {
                dispatch({
                    type: "RealizedPnLSetter",
                    payload: response.data,
                });
            })
            .catch((err) => {
                dispatch({type: "HistoryErrorSetter", key: "realizedPnl", value: true});
                setPayload({
                    type: "error",
                    message: "Error fetching realized P&L. Try again."
                });
                console.error("Error fetching realized P&L:", err);
            });
    };

    const globalInvestmentRefresh = () => {
        fetchAndSetSummary("Stocks", true);
        fetchAndSetSummary("NPS", true);
        fetchAndSetSummary("Mutual_Funds", true);
        AllInfoForEpf("EPF", true)
        AllInfoForEpf("Gold", true)
        AllInfoForEpf("PF", true)
        fetchAndSetFOSummary(true)
        fetchAndSetRealizedPnL(true)
    }
    const contextValue: MSNContextType = {
        state,
        dispatch,
        fetchAndSetSummary,
        fetchAndSetSearchItems,
        fetchAndSetUserSecurities,
        deleteComplete,
        AllInfoForEpf,
        getServiceType,
        getContextKey,
        fetchTransactions,
        globalInvestmentRefresh,
        fetchAndSetFOSummary,
        fetchAndSetRealizedPnL,
    };

    return (
        <MSNContext.Provider value={contextValue}>
            {children}
        </MSNContext.Provider>
    );
};

// Custom hook to use the context in child components
export const useMSNContext = (): MSNContextType => {
    const context = useContext(MSNContext);
    if (context === undefined) {
        throw new Error('useMSNContext must be used within a MSNProvider');
    }
    return context;
};
