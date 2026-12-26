import React, {useEffect, useLayoutEffect, useRef, useState} from "react";
import useModalA11y from "../../hooks/useModalA11y.ts";
import {useMessage} from "../../contexts/MessageContext.tsx";
import {bankName} from "../../utils/bankLabels.ts";
import {formatLedgerDay} from "../../utils/wireDate.ts";
import {formatCurrency, formatCurrencyRaw} from "../WealthDigest/formatters.ts";
import {
    fetchTransactionCategories,
    setTransactionCategory,
    setTransactionNote,
} from "../../services/transactionService.ts";
import type {Transaction} from "../../utils/interfaces.ts";
import {containsAccountId, maskAccountIds} from "../../utils/maskAccountIds.ts";
import {txnPromptParts} from "../../utils/txnPrompt.ts";
import {isOwnTransfer, TXN_NEUTRAL_COLOR, txnAmountText, txnDisplay, txnTone} from "../../utils/txnDirection.ts";
import TransferSection from "../TransferReview/TransferSection.tsx";
import styles from "./TransactionDetailDrawer.module.scss";

/**
 * ak-0dgh: Transaction detail drawer per Transactions.dc.html ›
 * "Transaction detail" (2026-11-24 export):
 * big signed amount + "date · Credit/Debit" · mono "Bank memo · source of
 * truth" · Account / Source / Reference ID / Category · Keep category /
 * Change… · Links · Note · PII footer · Find similar.
 *
 * Category + note use the ak-ep4i contract (PUT /transactions/<ref>/category,
 * PUT /transactions/<ref>/note, GET /transactions/categories). They are
 * annotations: the imported amount and date never change. No merchant field
 * and no suggestion engine exist (ak-ep4i), so the design's Merchant row and
 * "suggested" labels are omitted rather than faked.
 *
 * PII posture unchanged: amount, bank, date, memo, reference ID only — raw
 * email / receipt contents are never rendered here.
 */

const CLR_GAIN = "oklch(0.80 0.13 155)";
const CLR_LOSS = "oklch(0.74 0.15 25)";
const NOTE_MAX = 2000;

// Prod rows arrive as HTTP-dates whose "GMT" is really IST wall time, so the
// day is read from the string's fields (utils/wireDate), never converted.
function fmtDate(date: string | null | undefined): string {
    return formatLedgerDay(date) ?? "—";
}

function errorCode(e: unknown): string | undefined {
    return (e as {response?: {data?: {code?: string}}})?.response?.data?.code;
}

function errorStatus(e: unknown): number | undefined {
    return (e as {response?: {status?: number}})?.response?.status;
}

const CATEGORY_ERRORS: Record<string, string> = {
    invalid_category: "Category must be 1–100 characters.",
    invalid_rule: "The rule text must be 3–100 characters and appear in this memo.",
    invalid_reference: "This transaction can't be edited.",
    not_found: "Transaction not found.",
};

interface Props {
    txn: Transaction | null;
    onClose: () => void;
    /** Send a pre-filled prompt to the Transactions assistant. */
    onAgent: (payload: string) => void;
    /** Called after a category was saved (refresh the ledger). */
    onChanged: () => void;
    /** ak-9z54: page-level "Show account numbers" — memo masked unless true. */
    revealIds?: boolean;
    /** ak-bgbh: page-level "Hide amounts" — amounts render as ₹••••. */
    amountsHidden?: boolean;
    /**
     * ak-71dv slice 8: the desktop layout (wider than 1000px, ak-fbvd) docks the panel
     * beside the page instead of overlaying it: no backdrop, not modal, the
     * ledger stays usable (arrow keys keep moving the selection).
     */
    docked?: boolean;
}

/** Bottom edge of the app header, so a docked panel starts below it. */
function headerBottom(): number {
    const el = document.querySelector(".header");
    return el ? Math.max(0, Math.round(el.getBoundingClientRect().bottom)) : 0;
}

const MEMO_MASK = {memo: true, keepFirst4: true} as const;

/**
 * ak-9z54: rule-pattern prefill that never exposes a masked identifier —
 * the leading memo words up to the first word that carries an ID.
 */
function safePatternPrefill(memo: string): string {
    const out: string[] = [];
    for (const word of memo.trim().split(/\s+/)) {
        if (!word || containsAccountId(word, MEMO_MASK)) break;
        out.push(word);
    }
    return out.join(" ").slice(0, 100);
}

/** fkqi F13: toast when the note save that closing started fails. */
const NOTE_SAVE_ON_CLOSE_FAILED = "Couldn't save your note. Open the transaction and try again.";

const TransactionDetailDrawer: React.FC<Props> = ({txn, onClose, onAgent, onChanged, revealIds = false, amountsHidden = false, docked = false}) => {
    const {setPayload} = useMessage();
    const panelRef = useRef<HTMLElement | null>(null);
    // Modal focus handling only for the overlay; a docked panel is a region.
    useModalA11y({open: txn !== null && !docked, panelRef: panelRef as React.RefObject<HTMLElement>, onBack: () => closeRef.current()});

    const [dockTop, setDockTop] = useState(0);
    const isOpen = txn !== null;
    useLayoutEffect(() => {
        if (!docked || !isOpen) return;
        const update = () => setDockTop(headerBottom());
        update();
        window.addEventListener("resize", update);
        return () => window.removeEventListener("resize", update);
    }, [docked, isOpen]);

    const [category, setCategory] = useState<string>("");
    const [note, setNote] = useState<string>("");
    const [savedNote, setSavedNote] = useState<string>("");
    const [noteState, setNoteState] = useState<"idle" | "saving" | "saved" | "error">("idle");
    const [editing, setEditing] = useState(false);
    const [draftCat, setDraftCat] = useState("");
    const [options, setOptions] = useState<string[]>([]);
    const [ruleOn, setRuleOn] = useState(false);
    const [pattern, setPattern] = useState("");
    const [applyExisting, setApplyExisting] = useState(false);
    const [busy, setBusy] = useState(false);
    const [catError, setCatError] = useState<string | null>(null);

    // Reset per transaction (the page also keys the drawer by referenceID).
    useEffect(() => {
        setCategory(txn?.tag ?? "");
        const n = txn?.note ?? "";
        setNote(n);
        setSavedNote(n);
        setNoteState("idle");
        setEditing(false);
        setCatError(null);
        setBusy(false);
        // fkqi F14: per transaction, not per object. The page re-picks the
        // same transaction from refreshed rows (fresh transfer state in the
        // header); that must not wipe a note being typed.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [txn?.referenceID]);

    // Esc → the latest close() (which flushes a dirty note). Docked, the
    // page stays live (other dialogs may be open over it), so Esc only
    // closes the panel when focus is inside it.
    const closeRef = useRef<() => void>(onClose);
    // fkqi review A-m2: a save started by blur (docked, clicking another row)
    // can fail after this instance has unmounted (the page keys the drawer
    // by referenceID), where its error state would never be seen.
    const mountedRef = useRef(false);
    useEffect(() => {
        mountedRef.current = true;
        return () => {
            mountedRef.current = false;
        };
    }, []);
    useEffect(() => {
        if (!txn) return;
        const onKey = (e: KeyboardEvent) => {
            if (e.key !== "Escape") return;
            if (docked && !panelRef.current?.contains(document.activeElement)) return;
            closeRef.current();
        };
        document.addEventListener("keydown", onKey);
        return () => document.removeEventListener("keydown", onKey);
    }, [txn, docked]);

    if (!txn) return null;

    // ak-gou2: amount < 0 is money IN (credit). ak-ops3: own-account
    // transfers (BOI sweeps, transfer pairs) are neutral, not In/Out.
    const own = isOwnTransfer(txn);
    const dir = txnDisplay(txn.amount, {ownTransfer: own});
    const tone = txnTone(dir);
    // ak-bgbh: the page's "Hide amounts" also hides the header amount.
    const amountText = amountsHidden ? "₹••••" : txnAmountText(txn.amount, formatCurrency, {ownTransfer: own});
    // The counterparty ref is a deposit / account number: masked like memos.
    const rawCounterparty = typeof txn.counterparty_ref === "string" ? txn.counterparty_ref.trim() : "";
    const counterparty = !rawCounterparty
        ? ""
        : revealIds
            ? rawCounterparty
            : `••••${rawCounterparty.replace(/\s/g, "").slice(-4)}`;
    const memo = txn.details || "";
    const ref = txn.referenceID;

    // fkqi F13: a save started by closing finishes after the panel is gone,
    // so its failure would only set state nobody sees; say so in a toast.
    // Same when the panel unmounted mid-save for any other reason (A-m2).
    const saveNote = async (closing = false) => {
        if (note === savedNote) return;
        setNoteState("saving");
        try {
            const res = await setTransactionNote(ref, note.trim() ? note : null);
            const stored = res?.note ?? "";
            setSavedNote(stored);
            setNote(stored);
            setNoteState("saved");
            onChanged();
        } catch {
            setNoteState("error");
            if (closing || !mountedRef.current) setPayload({type: "error", message: NOTE_SAVE_ON_CLOSE_FAILED});
        }
    };

    // Closing (Esc / X / backdrop) must not drop an unsaved note.
    const close = () => {
        if (note !== savedNote) void saveNote(true);
        // Docked there is no modal focus-restore: hand focus back to the
        // selected ledger row rather than dropping it on <body>.
        if (docked && panelRef.current?.contains(document.activeElement)) {
            document.querySelector<HTMLElement>('[data-ledger-row][aria-selected="true"]')?.focus();
        }
        onClose();
    };
    closeRef.current = close;

    const openEditor = () => {
        setEditing(true);
        setCatError(null);
        setDraftCat(category);
        setRuleOn(false);
        setPattern(revealIds ? memo.trim().slice(0, 100) : safePatternPrefill(memo));
        setApplyExisting(false);
        fetchTransactionCategories().then(setOptions).catch(() => setOptions([]));
    };

    const saveCategory = async (next: string | null, withRule: boolean, successMsg: string) => {
        setBusy(true);
        setCatError(null);
        try {
            const res = await setTransactionCategory(
                ref,
                next,
                withRule ? {pattern: pattern.trim(), apply_to_existing: applyExisting} : undefined,
            );
            setCategory(res?.category ?? "");
            setEditing(false);
            const applied = res?.rule?.applied_to_existing ?? 0;
            setPayload({
                type: "success",
                message: successMsg + (applied ? ` · ${applied} more ${applied === 1 ? "transaction" : "transactions"} tagged` : ""),
            });
            onChanged();
        } catch (e) {
            const code = errorCode(e);
            setCatError(
                (code && CATEGORY_ERRORS[code])
                || (errorStatus(e) === 404 ? "Saving categories isn't available yet." : "Could not save. Try again."),
            );
        } finally {
            setBusy(false);
        }
    };

    const trimmedDraft = draftCat.trim();
    const trimmedPattern = pattern.trim();
    const patternOk = trimmedPattern.length >= 3
        && trimmedPattern.length <= 100
        && memo.toLowerCase().includes(trimmedPattern.toLowerCase());
    const canSaveCat = !busy
        && trimmedDraft.length >= 1 && trimmedDraft.length <= 100
        && (!ruleOn || patternOk);

    // Direction named so the assistant does not have to guess the sign rule.
    // ak-3qom: the prompt becomes the user's chat bubble, so it honours both
    // privacy toggles (masked memo unless IDs are revealed; no figure while
    // amounts are hidden; the assistant reads the row by its reference).
    // m4: the payload gets the REAL figure (raw formatter); the chat masks it on display.
    const prompt = txnPromptParts({memo, dir, revealIds, amountsHidden, format: formatCurrencyRaw});

    return (
        <>
            {!docked && <div className={styles.backdrop} onClick={close} role="presentation"/>}
            <aside
                ref={panelRef}
                className={`${styles.drawer} ${docked ? styles.drawerDocked : ""}`}
                style={docked ? {top: dockTop} : undefined}
                role={docked ? undefined : "dialog"}
                aria-modal={docked ? undefined : true}
                aria-label="Transaction detail"
                tabIndex={-1}
            >
                <div className={styles.head}>
                    <span className={styles.headTitle}>Transaction</span>
                    <button
                        type="button"
                        onClick={close}
                        className={`btn btn-icon ${styles.closeBtn}`}
                        aria-label="Close detail"
                    >
                        <i className="ph ph-x" aria-hidden="true"/>
                    </button>
                </div>

                <div className={styles.body}>
                    <div className={styles.amountBlock}>
                        <span
                            className={styles.amount}
                            style={{color: amountsHidden ? undefined : tone === "gain" ? CLR_GAIN : tone === "loss" ? CLR_LOSS : tone === "neutral" ? TXN_NEUTRAL_COLOR : undefined}}
                        >
                            {amountText}
                        </span>
                        <span className={styles.amountSub}>
                            {fmtDate(txn.date)}
                            {dir && dir.direction === "transfer"
                                ? ` · Transfer ${dir.transferSide === "in" ? "in" : "out"} · not counted in In/Out`
                                : dir ? ` · ${dir.label}` : ""}
                        </span>
                    </div>

                    <div className={styles.memo}>
                        <span className={styles.kicker}>Bank memo · source of truth</span>
                        <code className={styles.memoText}>
                            {(revealIds ? memo : maskAccountIds(memo, MEMO_MASK)) || "—"}
                        </code>
                    </div>

                    <dl className={styles.meta}>
                        <dt>Account</dt>
                        <dd>{bankName(txn.bank)}</dd>
                        {own && (
                            <>
                                <dt>Counterparty</dt>
                                <dd>{counterparty ? `Own account ${counterparty}` : "Own account"}</dd>
                            </>
                        )}
                        <dt>Source</dt>
                        <dd>{txn.source || "—"}</dd>
                        <dt>Reference ID</dt>
                        <dd className={styles.refId}>{ref}</dd>
                        <dt>Category</dt>
                        <dd className={category ? styles.catValue : styles.catNone}>
                            {category || "Uncategorised"}
                        </dd>
                    </dl>

                    {!editing ? (
                        <div className={styles.catActions}>
                            {category && (
                                <button
                                    type="button"
                                    className={`btn btn-primary ${styles.smallBtn}`}
                                    disabled={busy}
                                    onClick={() => void saveCategory(category, false, "Category kept")}
                                >
                                    <i className="ph ph-check" aria-hidden="true"/>Keep category
                                </button>
                            )}
                            <button type="button" className={`btn btn-secondary ${styles.smallBtn}`} onClick={openEditor}>
                                {category ? "Change…" : "Set category…"}
                            </button>
                        </div>
                    ) : (
                        <div className={styles.editor}>
                            <label className={styles.editorLabel} htmlFor="txn-cat-input">Category</label>
                            <input
                                id="txn-cat-input"
                                className="input"
                                list="txn-cat-options"
                                maxLength={100}
                                value={draftCat}
                                placeholder="e.g. Food & dining"
                                onChange={(e) => setDraftCat(e.target.value)}
                                autoFocus
                            />
                            <datalist id="txn-cat-options">
                                {options.map((o) => <option key={o} value={o}/>)}
                            </datalist>

                            <label className={`radio ${styles.check}`}>
                                <input type="checkbox" checked={ruleOn} onChange={() => setRuleOn((v) => !v)}/>
                                <span className={`dot ${styles.checkDot}`}/>
                                Always use this category for memos containing
                            </label>
                            {ruleOn && (
                                <>
                                    <input
                                        className="input"
                                        aria-label="Memo text to match"
                                        maxLength={100}
                                        value={pattern}
                                        onChange={(e) => setPattern(e.target.value)}
                                    />
                                    {!patternOk && (
                                        <span className={styles.hint}>
                                            3–100 characters that appear in this memo (case-insensitive).
                                        </span>
                                    )}
                                    <label className={`radio ${styles.check}`}>
                                        <input
                                            type="checkbox"
                                            checked={applyExisting}
                                            onChange={() => setApplyExisting((v) => !v)}
                                        />
                                        <span className={`dot ${styles.checkDot}`}/>
                                        Also tag existing uncategorised matches
                                    </label>
                                </>
                            )}

                            <div className={styles.editorActions}>
                                {category && (
                                    <button
                                        type="button"
                                        className={`btn btn-ghost ${styles.smallBtn} ${styles.clearBtn}`}
                                        disabled={busy}
                                        onClick={() => void saveCategory(null, false, "Category cleared")}
                                    >
                                        Clear category
                                    </button>
                                )}
                                <span className={styles.spacer}/>
                                <button
                                    type="button"
                                    className={`btn btn-secondary ${styles.smallBtn}`}
                                    disabled={busy}
                                    onClick={() => setEditing(false)}
                                >
                                    Cancel
                                </button>
                                <button
                                    type="button"
                                    className={`btn btn-primary ${styles.smallBtn}`}
                                    disabled={!canSaveCat}
                                    onClick={() => void saveCategory(trimmedDraft, ruleOn, "Category saved")}
                                >
                                    {busy ? "Saving…" : "Save"}
                                </button>
                            </div>
                        </div>
                    )}
                    {catError && <span className={styles.error} role="alert">{catError}</span>}

                    {/* ak-0l9f (ak-v7mb inventory): the "Links" block (attach a
                        Files-vault receipt / link to an investment holding) is
                        gone: no assistant tool can do either. */}

                    {/* ak-bgbh: own-account transfer link (ak-2oln). */}
                    <TransferSection
                        key={ref}
                        self={{referenceID: ref, bank: txn.bank, date: txn.date, amount: txn.amount}}
                        revealIds={revealIds}
                        amountsHidden={amountsHidden}
                        onChanged={onChanged}
                    />

                    <div className="field">
                        <label htmlFor="txn-note">Note — an annotation; the imported amount and date never change</label>
                        <textarea
                            id="txn-note"
                            className={`input ${styles.note}`}
                            placeholder="Add a note for yourself"
                            maxLength={NOTE_MAX}
                            value={note}
                            onChange={(e) => {
                                setNote(e.target.value);
                                if (noteState !== "saving") setNoteState("idle");
                            }}
                            onBlur={() => void saveNote()}
                        />
                        <span className={styles.noteStatus} aria-live="polite">
                            {noteState === "saving" && "Saving…"}
                            {noteState === "saved" && "Saved"}
                            {noteState === "error" && (
                                <span className={styles.errorInline}>
                                    Couldn't save the note.{" "}
                                    <button type="button" className={styles.retry} onClick={() => void saveNote()}>
                                        Retry
                                    </button>
                                </span>
                            )}
                            {note.length > NOTE_MAX - 200 && ` · ${note.length}/${NOTE_MAX}`}
                        </span>
                    </div>

                    <span className={styles.pii}>
                        <i className="ph ph-shield-check" aria-hidden="true"/>
                        Raw email / receipt contents are not displayed here.
                    </span>

                    <button
                        type="button"
                        className={`btn btn-ghost ${styles.smallBtn} ${styles.findBtn}`}
                        onClick={() => {
                            onAgent(`Find similar transactions to ${ref}: "${prompt.memo}" on ${fmtDate(txn.date)} for ${prompt.amount}.`);
                            close();
                        }}
                    >
                        <i className="ph ph-sparkle" aria-hidden="true"/>Find similar with the assistant
                    </button>
                </div>
            </aside>
        </>
    );
};

export default TransactionDetailDrawer;
