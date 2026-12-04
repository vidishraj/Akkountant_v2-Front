import React, {createContext, ReactNode, useContext, useReducer} from 'react';
import {
    EPGResponse,
    GlobalSummaryInterface,
    MSNListResponse,
    MSNSummaryResponse,
    SecuritiesRead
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
import {DeleteAllSpec, MARKET_LINKED_KEYS} from "../utils/assetDelete";
import {
    initialSummaryStatus,
    statusOnFetchError,
    statusOnFetchStart,
    SummaryKey,
    SummaryStatusMap,
} from "../utils/portfolioTotals";
import {readMsnSummary} from "../utils/portfolioTotals.ts";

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
    // ak-s74k: per-asset summary load state. The zero-initialised
    // `summaries` above are NOT data — consumers that aggregate them must
    // wait for every key to reach "loaded" (see utils/portfolioTotals).
    summaryStatus: SummaryStatusMap;
}

// Define the shape of the actions
type MSNAction =
    | { type: 'OpenStockFileUpload'; payload: boolean }
    | { type: 'CardSelector'; payload: SelectedCard }
    | { type: 'ResetCardSelector' }
    | { type: 'MSNSummarySetter'; payload: any }
    | { type: 'MSNTransactionSetter'; payload: any }
    | { type: 'MSNListSetter'; payload: ListContext }
    | { type: 'MSNLoaderSetter'; payload: any }
    | { type: 'RealizedPnLSetter'; payload: RealizedPnLResponse | null }
    | { type: 'FOSummarySetter'; payload: FOSummaryResponse | null }
    | { type: 'SummaryFetchStart'; key: SummaryKey }
    | { type: 'SummaryFetchSuccess'; key: SummaryKey }
    | { type: 'SummaryFetchError'; key: SummaryKey };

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
            return {...state, lists: action.payload};
        case 'MSNTransactionSetter':
            return {...state, transactions: {...state.transactions, ...action.payload}};
        case 'MSNLoaderSetter':
            return {...state, loadingState: {...state.loadingState, ...action.payload}};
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
        default:
            return state;
    }
};

// Define the shape of the context value
interface MSNContextType {
    state: MSNState;
    dispatch: React.Dispatch<MSNAction>;
    fetchAndSetSummary: (serviceType: string, clearCache: boolean) => void;
    fetchAndSetSearchItems: () => Promise<MSNListResponse[]>;
    fetchAndSetUserSecurities: (clearCache?: boolean) => void;

    deleteComplete: (spec: DeleteAllSpec) => void;
    AllInfoForEpf: (serviceType: string, clearCache: boolean) => void;
    getServiceType: () => string;
    getContextKey: () => any;
    fetchTransactions: (serviceType: string, clearCache: boolean) => void;
    calculateSummary: (summary: GlobalSummaryInterface, read: SecuritiesRead) => any;
    globalInvestmentRefresh: () => void;
    fetchAndSetFOSummary: (clearCache?: boolean) => void;
    fetchAndSetRealizedPnL: (clearCache?: boolean) => void;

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

    const fetchAndSetSummary = (serviceType: string, clearCache: boolean): void => {
        const context = getContextFromService(serviceType);
        dispatch({
            type: "MSNLoaderSetter",
            payload: {[context]: {...state.loadingState[context], summary: true}}
        });

        dispatch({type: "SummaryFetchStart", key: context as SummaryKey});

        fetchSummary(serviceType, clearCache)
            .then((response) => {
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
                    message: `Error fetching summary for ${serviceType}. Please try again!`
                });
                console.error(`Error fetching ${serviceType} summary:`, err);
            })
            .finally(() => {
                dispatch({
                    type: "MSNLoaderSetter",
                    payload: {[context]: {...state.loadingState[context], summary: false}}
                });
            });
    };

    const fetchAndSetUserSecurities = (clearCache = false): void => {
        dispatch({
            type: "MSNLoaderSetter",
            payload: {...state.loadingState, [contextKey]: {...state.loadingState[contextKey], list: true}}
        });

        fetchUserSecurities(serviceType, clearCache)
            .then((response) => {
                const data = Array.isArray(response.data) ? response.data : [];
                dispatch({
                    type: "MSNListSetter",
                    payload: {...state.lists, [contextKey]: data},
                });
            })
            .catch((error) => {
                setPayload({
                    type: "error",
                    message: `Error fetching list for ${serviceType}. Please try again!`
                });
                console.error(`Error fetching user securities for ${serviceType}:`, error);
            })
            .finally(() => {
                dispatch({
                    type: "MSNLoaderSetter",
                    payload: {...state.loadingState, [contextKey]: {...state.loadingState[contextKey], list: false}}
                });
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
                    message: `Error fetching info for ${serviceType}. Please try again!`
                });
            }
            return [];
        } catch (error) {
            setPayload({
                type: "error",
                message: `Error fetching info for ${serviceType}. Please try again!`
            });
            console.error(`Error fetching securities list for ${serviceType}:`, error);
            return [];
        }
    };

    // ak-k9d8: acts ONLY on the spec the confirm dialog showed — never
    // re-derives the asset from selectedCard / getServiceType().
    const deleteComplete = async (spec: DeleteAllSpec): Promise<void> => {
        deleteAll(spec.serviceType, spec.confirm)
            .then((response) => {
                if (response.status === 200 && response.data.message.startsWith("Successfully deleted all")) {
                    setPayload({
                        type: "success",
                        message: `Successfully deleted all ${spec.displayName}.`
                    });
                    if (MARKET_LINKED_KEYS.includes(spec.assetKey)) {
                        fetchAndSetUserSecurities(true);
                        fetchAndSetSummary(spec.serviceType, true);
                    } else {
                        AllInfoForEpf(spec.serviceType, true);
                    }
                }
            })
            .catch(() => {
                setPayload({
                    type: "error",
                    message: `Error deleting all ${spec.displayName}. Please try again!`
                });
            });
    };

    const AllInfoForEpf = async (serviceTy: string, clearCache: boolean): Promise<void> => {
        const serviceType = getContextFromService(serviceTy);
        dispatch({
            type: "MSNLoaderSetter",
            payload: {[serviceType]: {...state.loadingState[serviceType], summary: true}}
        });
        dispatch({type: "SummaryFetchStart", key: serviceType as SummaryKey});
        fetchCompleteEPG(serviceTy, clearCache)
            .then((response) => {
                if (response.status === 200) {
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
                    message: `Error fetching EPG ${serviceType}. Please try again!`
                });
            }).finally(() => {
            dispatch({
                type: "MSNLoaderSetter",
                payload: {[serviceType]: {...state.loadingState[serviceType], summary: false}}
            });
        });
    };
    const fetchTransactions = async (serviceTy: string, clearCache: boolean): Promise<void> => {
        const serviceType = getContextFromService(serviceTy);
        fetchSecurityTransactions(serviceTy, clearCache)
            .then((response) => {
                if (response.status === 200) {
                    dispatch({
                        type: "MSNTransactionSetter",
                        payload: {[contextKey]: response.data}
                    });
                }
            })
            .catch(() => {
                setPayload({
                    type: "error",
                    message: `Error fetching EPG ${serviceType}. Please try again!`
                });
            });
    };

    const msnContextKeys = ["mf", "stocks", "nps"];
    const epgContextKeys = ["ppf", "epf", "gold"];

    const fetchAndSetFOSummary = (clearCache = false): void => {
        fetchFOSummary(clearCache)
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
                setPayload({
                    type: "error",
                    message: "Error fetching F&O summary. Please try again!"
                });
                console.error("Error fetching FO summary:", err);
            });
    };

    const fetchAndSetRealizedPnL = (clearCache = false): void => {
        fetchRealizedPnL("Stocks", clearCache)
            .then((response) => {
                dispatch({
                    type: "RealizedPnLSetter",
                    payload: response.data,
                });
            })
            .catch((err) => {
                setPayload({
                    type: "error",
                    message: "Error fetching realized P&L. Please try again!"
                });
                console.error("Error fetching realized P&L:", err);
            });
    };

    const calculateSummary = (_summary: GlobalSummaryInterface, _read: SecuritiesRead) => {
        // Recompute totals from scratch each call so that a refresh (which
        // replaces state.summaries[key] with fresh data) actually re-lands in
        // the displayed totals. The previous implementation seeded from the
        // caller's `summary` and gated accumulation on `!read[key]`, which
        // meant the second-and-later calls skipped every already-seen key —
        // the refresh button dispatched fresh data but the sums never
        // re-added it, so displayed values never changed. (ak-kpd)
        const updatedSummary: GlobalSummaryInterface = {
            totalInvestment: 0,
            currentValue: 0,
            profit: 0,
            profitPercentage: 0,
        };
        const updatedRead: SecuritiesRead = {
            ppf: false, epf: false, nps: false,
            stocks: false, gold: false, mf: false, fo: false,
        };
        const processContext = (keys: string[], isEPG: boolean) => {
            keys.forEach((key) => {
                const data = state.summaries[key];
                if (isEPG ? data.net !== 0 : data.totalValue !== 0) {
                    updatedRead[key] = true;

                    if (isEPG) {
                        const net = Number(data.net);
                        const profit = Number(data.netProfit);
                        const unaccounted = Number(data.unAccountedProfit || 0);
                        if (key === "ppf") {
                            // PPF: net includes compounded interest but not pending interest
                            updatedSummary.totalInvestment += net - (profit - unaccounted);
                            updatedSummary.currentValue += net + unaccounted;
                        } else {
                            updatedSummary.totalInvestment += net - profit;
                            updatedSummary.currentValue += net;
                        }
                        updatedSummary.profit += profit;
                    } else {
                        // ak-rrrr: an unpriced type's value is unknown (null),
                        // never summed as 0. (No external callers today; the
                        // page totals use utils/portfolioTotals.)
                        const v = readMsnSummary(data);
                        updatedSummary.totalInvestment += v.invested;
                        if (v.currentValue !== null) updatedSummary.currentValue += v.currentValue;
                        if (v.change !== null) updatedSummary.profit += v.change;
                    }
                }
            });
        };

        processContext(msnContextKeys, false);
        processContext(epgContextKeys, true);

        // F&O trades are settled (not active holdings) — exclude from asset total

        updatedSummary.profitPercentage =
            updatedSummary.totalInvestment !== 0
                ? (updatedSummary.profit / updatedSummary.totalInvestment) * 100
                : 0;

        return [updatedRead, updatedSummary];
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
        calculateSummary,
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
