import React, {useState} from "react";
import type {UnknownCostTrade} from "../../utils/interfaces";
import {setSellCost} from "../../services/investmentService";
import {useMessage} from "../../contexts/MessageContext";
import {formatCurrency} from "../WealthDigest/formatters.ts";
import {formatUnits, toUnits} from "../../utils/holdings.ts";
import {costSaveError, parseCost} from "../../utils/unknownCostSells";
import style from "./MSNHome.module.scss";

/**
 * ak-gatr (BE ak-9g5b): sales whose buy cost is unknown, listed for the
 * Overseer to fill in. The cost and the P&L read "Cost unknown" / "—", never
 * 0. "Enter cost" saves the real cost per share (PUT /stocks/sells/<id>/cost);
 * the panel then reloads, and the sale moves into the realized trades.
 */
const UnknownCostSells: React.FC<{sells: UnknownCostTrade[]; count: number; onSaved: () => Promise<void> | void}> = ({sells, count, onSaved}) => {
    const {setPayload} = useMessage();
    const [editing, setEditing] = useState<number | null>(null);
    const [draft, setDraft] = useState("");
    const [error, setError] = useState<string | null>(null);
    const [saving, setSaving] = useState(false);

    if (count <= 0) return null;

    const start = (sellID: number) => {
        setEditing(sellID);
        setDraft("");
        setError(null);
    };

    const save = async (sale: UnknownCostTrade) => {
        if (saving) return;
        const parsed = parseCost(draft);
        if (!parsed.ok) {
            setError(parsed.error);
            return;
        }
        setSaving(true);
        try {
            await setSellCost(sale.sellID, parsed.value);
            setEditing(null);
            setPayload({type: "success", message: `Cost saved for ${sale.symbol}`});
            await onSaved();
        } catch (e) {
            const resp = (e as {response?: {status?: number; data?: {code?: string; error?: string}}}).response;
            const message = costSaveError(resp?.status, resp?.data?.code ?? resp?.data?.error);
            setError(message);
            // A stale row (409 already known / 404 gone): reload so the list is
            // current. The reload unmounts the row and its inline error, so
            // the message is also shown as a toast.
            if (resp?.status === 409 || resp?.status === 404) {
                setPayload({type: "error", message});
                await onSaved();
            }
        } finally {
            setSaving(false);
        }
    };

    return (
        <section className={style.unknownCost} aria-labelledby="unknown-cost-title">
            <div className={style.unknownCostHead}>
                <i className="ph ph-question" aria-hidden="true"/>
                <span id="unknown-cost-title" className={style.unknownCostTitle}>
                    Cost unknown · {count} sale{count === 1 ? "" : "s"}
                </span>
            </div>
            <span className={style.unknownCostSub}>
                No earlier buy was found (for example an IPO allotment), so these sales are not in the P&amp;L. Enter the cost per share to include one.
            </span>
            {sells.length < count && (
                <span className={style.unknownCostSub}>Showing {sells.length} of {count}.</span>
            )}
            <div className={style.unknownCostList}>
                {sells.map((sale) => {
                    const open = editing === sale.sellID;
                    const inputId = `unknown-cost-${sale.sellID}`;
                    const errId = `${inputId}-err`;
                    return (
                        <div key={sale.sellID} className={style.unknownCostRow} data-unknown-cost-row>
                            <span className={style.rowSymbol}>{sale.symbol}</span>
                            <span>{sale.sellDate || "—"}</span>
                            <span>Qty: {formatUnits(toUnits(sale.quantity))}</span>
                            <span>Sold at ₹{formatCurrency(sale.sellPrice)}</span>
                            <span className={style.unknownCostValue}>Cost unknown · P&amp;L —</span>
                            {open ? (
                                <form
                                    className={style.unknownCostForm}
                                    onSubmit={(e) => {
                                        e.preventDefault();
                                        void save(sale);
                                    }}
                                >
                                    <label htmlFor={inputId}>Cost per share (₹)</label>
                                    <input
                                        id={inputId}
                                        className="input"
                                        inputMode="decimal"
                                        autoComplete="off"
                                        value={draft}
                                        onChange={(e) => {
                                            setDraft(e.target.value);
                                            setError(null);
                                        }}
                                        aria-invalid={error ? true : undefined}
                                        aria-describedby={error ? errId : undefined}
                                        autoFocus
                                    />
                                    <button type="submit" className="btn btn-primary" disabled={saving}>
                                        {saving ? "Saving…" : "Save cost"}
                                    </button>
                                    <button type="button" className="btn btn-secondary" disabled={saving} onClick={() => setEditing(null)}>
                                        Cancel
                                    </button>
                                    {error && <span id={errId} className={style.unknownCostError} role="alert">{error}</span>}
                                </form>
                            ) : (
                                <button
                                    type="button"
                                    className="btn btn-secondary"
                                    onClick={() => start(sale.sellID)}
                                    aria-label={`Enter cost for ${sale.symbol} sold ${sale.sellDate}`}
                                >
                                    Enter cost
                                </button>
                            )}
                        </div>
                    );
                })}
            </div>
        </section>
    );
};

export default UnknownCostSells;
