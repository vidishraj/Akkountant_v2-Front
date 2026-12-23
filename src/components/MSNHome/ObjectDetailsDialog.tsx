import React, {useEffect, useRef, useState} from "react";
import {useMSNContext} from "../../contexts/MSNContext.tsx";
import CustomModal from "../InputDialogComponent/CustomModal.tsx";
import {insertEPG} from "../../services/investmentService.ts";
import {InsertEPGRequest} from "../../utils/interfaces.ts";
import {useMessage} from "../../contexts/MessageContext.tsx";
import useModalA11y from "../../hooks/useModalA11y.ts";
import {formatCurrency, isMoneyMasked, signedMoney} from "../WealthDigest/formatters.ts";
import style from "./ObjectDetailsDialog.module.scss";

/**
 * ak-66fe: scheme / security look-up dialog, Nocturne-native. Was an MUI
 * raw key dump (CHANGE / CLOSE / COMPANYNAME / … / PCHANGE, blank INDUSTRY,
 * near-invisible close icon, 6 raw hex). Now: name + symbol header, LTP with
 * signed change (NPS: labelled "vs 6 months ago"), a labelled price grid
 * (₹), other fields humanised, and empty values omitted instead of shown
 * blank.
 *
 * Preserved: the MF "Buy" flow (CustomModal → insertEPG("Mutual_Funds") →
 * refresh securities + summary), unchanged.
 */

const CLR_GAIN = "oklch(0.80 0.13 155)";
const CLR_LOSS = "oklch(0.74 0.15 25)";

type Value = string | number | boolean | null | undefined;

interface ObjectDetailsDialogProps {
    open: boolean;
    onClose: () => void;
    title: string;
    data: Record<string, Value>;
}

// Known price fields (₹), in display order.
const PRICE_FIELDS: [string, string][] = [
    ["open", "Open"],
    ["dayHigh", "Day high"],
    ["dayLow", "Day low"],
    ["close", "Close"],
    ["previousClose", "Previous close"],
];
// Rendered in the header, or not at all.
const HEADER_FIELDS = new Set(["companyName", "symbol", "lastPrice", "change", "pChange"]);

const isEmpty = (v: Value): boolean => v === null || v === undefined || (typeof v === "string" && v.trim() === "");
const num = (v: Value): number | null => {
    if (typeof v === "boolean" || isEmpty(v)) return null;
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
};
/** "previousClose" / "scheme_id" → "Previous close" / "Scheme id". */
const humanize = (key: string): string => {
    const words = key.replace(/_/g, " ").replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase().trim();
    return words.charAt(0).toUpperCase() + words.slice(1);
};

const ObjectDetailsDialog: React.FC<ObjectDetailsDialogProps> = ({open, onClose, title, data}) => {
    const {state, fetchAndSetUserSecurities, getServiceType, fetchAndSetSummary, fetchAndSetSearchItems} = useMSNContext();
    const {setPayload} = useMessage();
    const [modalState, setModalState] = useState<boolean>(false);
    const [searchItems, setSearchItems] = useState<any[]>([]);
    const panelRef = useRef<HTMLDivElement | null>(null);
    useModalA11y({open: open && !modalState, panelRef: panelRef as React.RefObject<HTMLElement>, onBack: onClose});

    // Fetch search items when the Buy modal opens for MF (unchanged).
    useEffect(() => {
        if (modalState && state.selectedCard.mf) {
            fetchAndSetSearchItems()
                .then((response) => setSearchItems(response))
                .catch(() => setSearchItems([]));
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [modalState, state.selectedCard.mf]);

    useEffect(() => {
        if (!open || modalState) return;
        const onKey = (e: KeyboardEvent) => {
            if (e.key === "Escape") onClose();
        };
        document.addEventListener("keydown", onKey);
        return () => document.removeEventListener("keydown", onKey);
    }, [open, modalState, onClose]);

    if (!open) return null;

    const d = data || {};
    const name = String(d.companyName || title || d.symbol || "Security");
    const symbol = !isEmpty(d.symbol) ? String(d.symbol) : "";
    const ltp = num(d.lastPrice);
    const change = num(d.change);
    const pChange = num(d.pChange);
    const up = (change ?? pChange ?? 0) >= 0;
    // ak-gsdn: an NPS scheme rate's change is NAV vs six months ago, not a
    // day change; label the basis so it isn't read as today's move. Keyed on
    // the NPS card / NPS-only field (getServiceType() defaults to "NPS").
    const sixMonthBasis = !!state.selectedCard.nps || "sixMonthsAgo" in d;

    const prices = PRICE_FIELDS
        .map(([k, label]) => ({k, label, v: num(d[k])}))
        .filter((p) => p.v !== null);
    const priceKeys = new Set(PRICE_FIELDS.map(([k]) => k));
    const others = Object.entries(d).filter(
        ([k, v]) => !HEADER_FIELDS.has(k) && !priceKeys.has(k) && !isEmpty(v) && typeof v !== "object",
    );

    return (
        <>
            <div className={style.backdrop} onMouseDown={onClose} role="presentation">
                <div
                    ref={panelRef}
                    className={style.panel}
                    role="dialog"
                    aria-modal="true"
                    aria-label={name}
                    tabIndex={-1}
                    onMouseDown={(e) => e.stopPropagation()}
                >
                    <div className={style.head}>
                        <span className={style.headText}>
                            <span className={style.name}>{name}</span>
                            {symbol && symbol !== name && <span className={style.symbol}>{symbol}</span>}
                        </span>
                        <button
                            type="button"
                            onClick={onClose}
                            className={`btn btn-icon ${style.closeBtn}`}
                            aria-label="Close"
                        >
                            <i className="ph ph-x" aria-hidden="true"/>
                        </button>
                    </div>

                    {ltp !== null && (
                        <div className={style.priceBlock}>
                            <span className={style.ltp}>₹{formatCurrency(ltp)}</span>
                            {(change !== null || pChange !== null) && (
                                <span className={style.change} style={{color: isMoneyMasked() ? undefined : up ? CLR_GAIN : CLR_LOSS}}>
                                    {change !== null && `${signedMoney(change)}`}
                                    {pChange !== null && ` (${pChange >= 0 ? "+" : "−"}${Math.abs(pChange).toFixed(2)}%)`}
                                    {sixMonthBasis && " vs 6 months ago"}
                                </span>
                            )}
                            {/* ak-g2sk: null = 6-month history / NAV unknown or stale;
                                show it as unknown, never as a flat 0. */}
                            {sixMonthBasis && change === null && pChange === null && (
                                <span className={`${style.change} ${style.changeUnknown}`}>— vs 6 months ago</span>
                            )}
                        </div>
                    )}

                    {prices.length > 0 && (
                        <dl className={style.grid}>
                            {prices.map((p) => (
                                <div key={p.k} className={style.cell}>
                                    <dt>{p.label}</dt>
                                    <dd>₹{formatCurrency(p.v as number)}</dd>
                                </div>
                            ))}
                        </dl>
                    )}

                    {others.length > 0 && (
                        <dl className={style.list}>
                            {others.map(([k, v]) => (
                                <div key={k} className={style.listRow}>
                                    <dt>{humanize(k)}</dt>
                                    <dd>{String(v)}</dd>
                                </div>
                            ))}
                        </dl>
                    )}

                    {ltp === null && prices.length === 0 && others.length === 0 && (
                        <span className={style.muted}>No details available for this security.</span>
                    )}

                    {state.selectedCard.mf && (
                        <div className={style.actions}>
                            <button type="button" className="btn btn-primary" onClick={() => setModalState(true)}>
                                <i className="ph ph-plus" aria-hidden="true"/>Buy
                            </button>
                        </div>
                    )}
                </div>
            </div>

            <CustomModal
                title={`Buy ${title}`}
                open={modalState}
                onCancel={() => setModalState(false)}
                onSubmit={(formData: any) => {
                    // Insert MF (unchanged)
                    setModalState(false);
                    const requestBody: InsertEPGRequest = {
                        schemeCode: formData.schemeCode || d["scheme_id"],
                        date: formData.date,
                        quantity: formData.quantity,
                        amount: formData.amount,
                    };
                    insertEPG("Mutual_Funds", requestBody)
                        .then((response) => {
                            setPayload({type: "success", message: response.data.Message});
                            fetchAndSetUserSecurities(true);
                            fetchAndSetSummary(getServiceType(), true);
                            onClose();
                        })
                        .catch(() => {
                            setPayload({type: "error", message: "Error occurred while inserting mutual fund"});
                        });
                }}
                cardType={"mf"}
                searchItems={searchItems}
                maxNav={100}
            />
        </>
    );
};

export default ObjectDetailsDialog;
