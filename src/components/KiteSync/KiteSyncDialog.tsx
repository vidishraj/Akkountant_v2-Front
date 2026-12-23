import React, {useCallback, useEffect, useId, useLayoutEffect, useRef, useState} from "react";
import {isMoneyMasked, MONEY_DIGITS_MASK} from "../WealthDigest/formatters.ts";
import {createPortal} from "react-dom";
import useModalA11y from "../../hooks/useModalA11y";
import {applyKiteSync, previewKiteSync} from "../../services/investmentService.ts";
import {useMessage} from "../../contexts/MessageContext.tsx";
import {useKite} from "../../contexts/KiteContext.tsx";
import {
    kiteAppliedText,
    kiteApplyError,
    readKitePlan,
    type KiteChange,
    type KitePlan,
} from "../../utils/serverInvestments.ts";
import style from "./KiteSyncDialog.module.scss";

/**
 * ak-52lq: Kite holdings sync as preview → apply (BE ak-54l6, on ak-cnmg).
 * Nothing is written until the user presses Apply, and Apply only ADDS
 * symbols that have no lot yet; quantity differences are listed for review
 * and never changed. If Kite or the lots change between preview and apply,
 * the server answers 409 plan_changed with a fresh plan, which is shown
 * instead (the user applies again).
 */

type Phase = "loading" | "ready" | "applying" | "error";

interface Props {
    open: boolean;
    onClose: () => void;
    /** Holdings were added: refetch the stocks list + summary. */
    onApplied: () => void;
}

const fmtQty = (n: number) => n.toLocaleString("en-IN", {maximumFractionDigits: 4});
// ak-glom m2: the average cost is money → masked while Hide amounts is on.
const fmtAvg = (n: number | null) =>
    n === null ? "" : ` @ ₹${isMoneyMasked() ? MONEY_DIGITS_MASK : n.toLocaleString("en-IN", {minimumFractionDigits: 2, maximumFractionDigits: 2})}`;

// ak-z3w8: quantities only (no money); the group heading says what it means.
const reviewDetail = (c: KiteChange): string => {
    // ak-owvz (BE ak-9jnr): before.qty null = our share count is unknown.
    if (c.kind === "missing") return c.before ? `Your lots ${fmtQty(c.before.qty)} · not in Kite` : "Not in Kite";
    if (c.kind === "unpriced") return c.after ? `Kite ${fmtQty(c.after.qty)} · no price from Kite` : "No price from Kite";
    if (c.before && c.after) return `Your lots ${fmtQty(c.before.qty)} · Kite ${fmtQty(c.after.qty)}`;
    if (!c.before && c.after) return `Your lots — · Kite ${fmtQty(c.after.qty)}`;
    return "Quantities differ";
};

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

const ChangeRow: React.FC<{c: KiteChange}> = ({c}) => (
    <li className={style.row}>
        <span className={style.symbol}>{c.symbol}</span>
        {c.action === "add" ? (
            <span className={style.detail}>
                <span className={style.badgeAdd}>Add</span>
                {c.after ? `${fmtQty(c.after.qty)} shares${fmtAvg(c.after.avg)}` : "new holding"}
            </span>
        ) : (
            <span className={style.detail}>
                <span className={style.badgeReview}>Review</span>
                {reviewDetail(c)}
            </span>
        )}
        {/* ak-owvz: the BE's reason for this row (e.g. share count unknown
            after a split/bonus) — was parsed but never shown. */}
        {c.lotNote && <span className={style.lotNote}>{c.lotNote}</span>}
    </li>
);

const KiteSyncDialog: React.FC<Props> = ({open, onClose, onApplied}) => {
    const {setPayload} = useMessage();
    const {beginReconnect} = useKite();
    const [phase, setPhase] = useState<Phase>("loading");
    const [plan, setPlan] = useState<KitePlan | null>(null);
    const [note, setNote] = useState<string | null>(null);
    const [error, setError] = useState<string | null>(null);
    const panelRef = useRef<HTMLDivElement | null>(null);
    const titleId = useId();
    const reqRef = useRef(0);
    // Review M2: parents pass inline callbacks; keep them in refs so a parent
    // re-render can never re-run the preview (which used to flip "applying"
    // back to "loading" and re-enable Apply with the old token).
    const onCloseRef = useRef(onClose);
    const onAppliedRef = useRef(onApplied);
    const beginReconnectRef = useRef(beginReconnect);
    useLayoutEffect(() => {
        onCloseRef.current = onClose;
        onAppliedRef.current = onApplied;
        beginReconnectRef.current = beginReconnect;
    });
    // Synchronous guard: at most one apply in flight, whatever React batches.
    const applyingRef = useRef(false);

    useModalA11y({open, panelRef: panelRef as React.RefObject<HTMLElement>, onBack: () => { if (!applyingRef.current) onCloseRef.current(); }});

    const load = useCallback(async () => {
        if (applyingRef.current) return;
        const req = ++reqRef.current;
        setPhase("loading");
        setError(null);
        setNote(null);
        try {
            const body = await previewKiteSync();
            if (req !== reqRef.current) return;
            setPlan(readKitePlan(body));
            setPhase("ready");
        } catch (e) {
            if (req !== reqRef.current) return;
            const out = kiteApplyError(e);
            if (out.kind === "reconnect") {
                onCloseRef.current();
                void beginReconnectRef.current();
                return;
            }
            setError("Couldn't check Kite right now. Nothing was changed.");
            setPhase("error");
        }
    }, []);

    // Preview once per open (load is stable: it only reads refs).
    useEffect(() => {
        if (open) void load();
        else reqRef.current++; // drop any late preview after close
    }, [open, load]);

    useEffect(() => {
        if (!open) return;
        const onKey = (e: KeyboardEvent) => {
            if (e.key === "Escape" && !applyingRef.current) onCloseRef.current();
        };
        document.addEventListener("keydown", onKey);
        return () => document.removeEventListener("keydown", onKey);
    }, [open]);

    if (!open) return null;

    const apply = async () => {
        if (!plan?.token || phase !== "ready" || applyingRef.current) return;
        applyingRef.current = true;
        setPhase("applying");
        setError(null);
        try {
            const body = await applyKiteSync(plan.token);
            setPayload({type: "success", message: kiteAppliedText(body)});
            onAppliedRef.current();
            onCloseRef.current();
        } catch (e) {
            const out = kiteApplyError(e);
            if (out.kind === "plan_changed") {
                setPlan(out.plan);
                setNote("Kite or your holdings changed since the preview. Here is the updated plan; apply again if it looks right.");
                setPhase("ready");
            } else if (out.kind === "reconnect") {
                onCloseRef.current();
                void beginReconnectRef.current();
            } else {
                setError(out.message);
                setPhase("ready");
            }
        } finally {
            applyingRef.current = false;
        }
    };

    const adds = plan?.changes.filter((c) => c.action === "add") ?? [];
    const reviews = plan?.changes.filter((c) => c.action === "review") ?? [];
    const differs = reviews.filter((c) => c.kind === "differs");
    const missing = reviews.filter((c) => c.kind === "missing");
    const unpriced = reviews.filter((c) => c.kind === "unpriced");
    const busy = phase === "applying";

    return createPortal(
        <div className={`dialog-backdrop ${style.backdrop}`} onMouseDown={() => !busy && onCloseRef.current()} role="presentation">
            <div
                ref={panelRef}
                className={`dialog ${style.panel}`}
                role="dialog"
                aria-modal="true"
                aria-labelledby={titleId}
                aria-busy={phase === "loading" || busy || undefined}
                onMouseDown={(e) => e.stopPropagation()}
            >
                <div id={titleId} className="dialog-title">Sync holdings from Kite</div>
                <div className="dialog-body">
                    {phase === "loading" && <p className={style.muted}>Checking Kite…</p>}
                    {phase === "error" && <p className={style.error} role="alert">{error}</p>}
                    {plan && phase !== "loading" && phase !== "error" && (
                        <>
                            {note && <p className={style.note} role="status">{note}</p>}
                            {adds.length === 0 && reviews.length === 0 ? (
                                <p className={style.muted}>
                                    Everything matches Kite{plan.totalHoldings !== null ? ` (${plan.totalHoldings} holdings)` : ""}. Nothing to add.
                                </p>
                            ) : (
                                <>
                                    {adds.length > 0 && (
                                        <>
                                            <p className={style.lead}>
                                                Apply adds {adds.length} holding{adds.length === 1 ? "" : "s"} you don't have yet, at
                                                Kite's settled quantity and average price:
                                            </p>
                                            <ul className={style.list}>{adds.map((c) => <ChangeRow key={`a-${c.symbol}`} c={c}/>)}</ul>
                                        </>
                                    )}
                                    {/* ak-z3w8: one group per BE list, so "not in Kite" and
                                        "can't be added" no longer read as quantity differences. */}
                                    {differs.length > 0 && (
                                        <>
                                            <p className={style.lead}>
                                                {plural(differs.length, "holding differs", "holdings differ")} from Kite. Not
                                                changed; check your statements or lots:
                                            </p>
                                            <ul className={style.list}>{differs.map((c) => <ChangeRow key={`d-${c.symbol}`} c={c}/>)}</ul>
                                        </>
                                    )}
                                    {missing.length > 0 && (
                                        <>
                                            <p className={style.lead}>
                                                {plural(missing.length, "holding you track isn't", "holdings you track aren't")} in
                                                Kite. Not changed; check whether they were sold or are held elsewhere:
                                            </p>
                                            <ul className={style.list}>{missing.map((c) => <ChangeRow key={`m-${c.symbol}`} c={c}/>)}</ul>
                                        </>
                                    )}
                                    {unpriced.length > 0 && (
                                        <>
                                            <p className={style.lead}>
                                                {plural(unpriced.length, "Kite holding", "Kite holdings")} can't be added: Kite gives
                                                no average price. Add {unpriced.length === 1 ? "it" : "them"} by hand if needed:
                                            </p>
                                            <ul className={style.list}>{unpriced.map((c) => <ChangeRow key={`u-${c.symbol}`} c={c}/>)}</ul>
                                        </>
                                    )}
                                </>
                            )}
                            <p className={style.muted}>Existing lots and your statement cost basis are never changed by a sync.</p>
                            {error && <p className={style.error} role="alert">{error}</p>}
                        </>
                    )}
                </div>
                <div className="dialog-actions">
                    <button type="button" className="btn btn-secondary" onClick={onClose} disabled={busy}>
                        {adds.length > 0 ? "Cancel" : "Close"}
                    </button>
                    {phase === "error" && (
                        <button type="button" className="btn btn-secondary" onClick={() => void load()}>Retry</button>
                    )}
                    {/* Review m3: Apply only from a settled plan ("ready"); while
                        applying it stays visible but disabled. */}
                    {adds.length > 0 && (phase === "ready" || phase === "applying") && (
                        <button type="button" className="btn btn-primary" onClick={() => void apply()} disabled={busy || !plan?.token}>
                            {busy ? "Applying…" : `Add ${adds.length} holding${adds.length === 1 ? "" : "s"}`}
                        </button>
                    )}
                </div>
            </div>
        </div>,
        document.body,
    );
};

export default KiteSyncDialog;
