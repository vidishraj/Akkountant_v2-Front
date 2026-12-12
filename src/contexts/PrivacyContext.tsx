import React, {createContext, useCallback, useContext, useEffect, useMemo, useState} from "react";
import {setMoneyMasked} from "../components/WealthDigest/formatters.ts";

/**
 * ak-glom: ONE app-wide "Hide amounts" switch (Overseer: persistent, every
 * page). Replaces the per-page toggles on Home and Transactions, which reset
 * on every reload and didn't reach other pages.
 *
 * - Persisted in localStorage ("akk.amountsHidden" = "1" | "0") and synced
 *   across tabs via the storage event. Only this boolean is stored; never
 *   any amount.
 * - The shared money formatters (formatCurrency / formatCompact) return the
 *   mask while hidden, so every surface that formats through them is covered
 *   without its own wiring (see setMoneyMasked).
 * - Toggling RE-RENDERS, never re-mounts (review M1: a remount lost unsaved
 *   forms, the assistant conversation and in-flight streams). App subscribes
 *   via useAmountsHidden(), so the routed page tree re-renders in place; any
 *   useMemo that formats money lists amountsHidden in its deps.
 * - "Hide amounts" hides RUPEE AMOUNTS only (Overseer, ak-glom m6):
 *   percentages and chart shapes stay, and exports / PDFs / documents being
 *   edited stay unmasked. Assistant payloads use the Raw formatters.
 */

const STORAGE_KEY = "akk.amountsHidden";

function readStored(): boolean {
    try {
        return window.localStorage.getItem(STORAGE_KEY) === "1";
    } catch {
        return false; // storage blocked: default to shown, as before
    }
}

interface PrivacyContextValue {
    amountsHidden: boolean;
    setAmountsHidden: (v: boolean) => void;
    toggleAmountsHidden: () => void;
}

const PrivacyContext = createContext<PrivacyContextValue | undefined>(undefined);

export const PrivacyProvider: React.FC<{children: React.ReactNode}> = ({children}) => {
    const [amountsHidden, setState] = useState<boolean>(readStored);

    // Synchronous, before any child formats a number in this render pass.
    setMoneyMasked(amountsHidden);

    const setAmountsHidden = useCallback((v: boolean) => {
        setState(v);
        try {
            window.localStorage.setItem(STORAGE_KEY, v ? "1" : "0");
        } catch {
            /* storage blocked: the switch still works for this session */
        }
    }, []);

    const toggleAmountsHidden = useCallback(() => setAmountsHidden(!amountsHidden), [amountsHidden, setAmountsHidden]);

    useEffect(() => {
        const onStorage = (e: StorageEvent) => {
            if (e.key === STORAGE_KEY) setState(e.newValue === "1");
        };
        window.addEventListener("storage", onStorage);
        return () => window.removeEventListener("storage", onStorage);
    }, []);

    const value = useMemo(
        () => ({amountsHidden, setAmountsHidden, toggleAmountsHidden}),
        [amountsHidden, setAmountsHidden, toggleAmountsHidden],
    );
    return <PrivacyContext.Provider value={value}>{children}</PrivacyContext.Provider>;
};

export function useAmountsHidden(): PrivacyContextValue {
    const ctx = useContext(PrivacyContext);
    if (!ctx) throw new Error("useAmountsHidden must be used inside <PrivacyProvider>");
    return ctx;
}
