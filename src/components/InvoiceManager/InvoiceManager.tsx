import React, {useCallback, useEffect, useRef, useState} from "react";
import {InvoiceData, Signature} from "../../utils/interfaces";
import {
    fetchAllInvoices,
    deleteInvoice,
    updateInvoice,
    generateInvoicePDFLocal,
    signInvoicePDFLocal,
    markInvoiceSigned,
    fetchDefaultSignature,
    SignatureEmbedError,
} from "../../services/freelanceService";
import {useMessage} from "../../contexts/MessageContext";
import useModalA11y from "../../hooks/useModalA11y";
import ownStyles from "./InvoiceManager.module.scss";
import RecordPaymentDialog, {PaymentTarget} from "../RecordPayment/RecordPaymentDialog";
import {prefillAmount} from "../../utils/recordPayment";
import {appliedById, invoiceCurrencyBalanceText, stillOwes} from "../../utils/invoiceApplied";
import {INVOICE_CURRENCIES, displayMoney} from "../../utils/currencySymbol";
import InvoicePaymentsLedger from "./InvoicePaymentsLedger";
import {sameInvoice, signedSeal} from "../../utils/invoiceSigned";
import {visibleSelection} from "../../utils/invoiceSelection";
import {signatureDataUrl} from "../../utils/signatureUrl";
import {useLoadWhenActive} from "../../hooks/useLoadWhenActive";

/**
 * ak-9aqn (ak-zyli N1 follow-up) InvoiceManager Nocturne rewrite + §4 PII.
 *
 * Two deliverables folded into one commit (per the bead's locked
 * approach + the 2026-11-13 04:41 scope-expansion comment):
 *
 * ## 1. Nocturne rewrite
 * Pre-ak-9aqn the TSX surfaced its chrome via inline `style={{...}}` hex
 * blocks (37 hex in the TSX + 7 in the SCSS); the table/row/drawer were
 * all CSS-in-TSX. Swap to Nocturne tokens via SCSS classes. No MUI was
 * ever in play here (no `from "@mui/..."` imports), so the rewrite is
 * pure styling + chrome migration.
 *
 * ## 2. §4 PII progressive-disclosure
 * Pre-ak-9aqn the list row surfaced: checkbox + invoice# + PROJECT NAME
 * + CUSTOMER NAME + COMPANY + amount (+ PAYMENT BREAKDOWN) + status +
 * ISSUE DATE + due date + 6 inline action buttons. Per the Overseer-
 * locked bead comment ("list = invoice# + status chip + amount + due
 * date + customer NAME ONLY"), the row is stripped to the minimum
 * reveal surface:
 *
 *   SAFE (default-visible) — the row shape per bead:
 *     - Avatar / letter initial  (derived from customer name)
 *     - Invoice number
 *     - Status chip (draft / sent / partially_paid / paid / overdue)
 *     - Amount (currency-symbol + total)
 *     - Due date
 *     - Customer NAME (first-name display line only)
 *     - Checkbox (for bulk ops — preserved from pre-ak-9aqn)
 *     - Status dropdown (preserved — needed inline for the mark-paid
 *       flow)
 *     - Chevron icon suggesting row-click opens the drawer
 *
 *   PII (default-hidden; drawer-open IS the reveal)
 *     - Project name (business-internal label, not catastrophic but
 *       moves to drawer per strict "NOTHING ELSE" reading)
 *     - Customer company, email, address
 *     - Line items (quantity, description, per-line rate)
 *     - Payment breakdown (method / amount / FX details / balance due)
 *     - Notes + terms
 *     - Issue date (due date stays on row; issue date moves to drawer
 *       since the row carries only one date and "due" is more
 *       actionable)
 *
 *   NOT surfaced anywhere
 *     - hiddenCoreFields (internal flag; never meant for display)
 *     - customFields marked hidden
 *
 * ## 3. Nocturne destructive gate for invoice delete (per scope-expansion
 *       comment inheriting ak-e5w3's scope)
 *
 * Pre-ak-9aqn used `window.confirm("Are you sure you want to delete …")`
 * for both single + bulk delete. Replaced with the shared Nocturne
 * destructive-variant gate (role="alertdialog" + ph-warning kicker +
 * `.confirmYesDestructive` + useModalA11y focus-trap). Shape matches
 * FE-10 (ak-2o3x) files vault + ak-c453 CustomerManager.
 *
 * `reminder send` (per the scope-expansion comment) is NOT surfaced in
 * the current InvoiceManager UI — no reminder affordance exists today.
 * Flagged in the handoff as follow-up (would live in InvoiceCreator /
 * ak-73nc or a future bead).
 *
 * ## Preserved semantics (byte-for-byte)
 *
 * Every handler (loadInvoices, handleStatusChange, handleQuickPayment
 * Submit, downloadBlob, handleDownloadPDF, handleDownloadSignedPDF,
 * handleBulkDownload, handleBulkDelete, handleBulkStatusChange,
 * toggleSelectInvoice, toggleSelectAll, clearAllFilters), every state
 * hook, the pre-FE-2 partial-paid summary render logic, and all
 * service calls stay byte-for-byte. Only the render surface changes.
 */

const STATUS_LABELS: Record<string, string> = {
    draft: "DRAFT",
    sent: "SENT",
    partially_paid: "PARTIAL",
    paid: "PAID",
    overdue: "OVERDUE",
};

const STATUS_CHIP_CLASS: Record<string, string> = {
    draft: ownStyles.chipDraft,
    sent: ownStyles.chipSent,
    partially_paid: ownStyles.chipPartial,
    paid: ownStyles.chipPaid,
    overdue: ownStyles.chipOverdue,
};


interface InvoiceManagerProps {
    onEditInvoice?: (invoiceId: string) => void;
    onPreviewInvoice?: (invoiceId: string) => void;
    onDuplicateInvoice?: (invoice: InvoiceData) => void;
    refreshTrigger?: number;
    onInvoiceUpdated?: () => void;
    isActive?: boolean;
}

const InvoiceManager = ({
                            onEditInvoice,
                            onPreviewInvoice,
                            onDuplicateInvoice,
                            refreshTrigger,
                            onInvoiceUpdated,
                            isActive = true,
                        }: InvoiceManagerProps) => {
    const [invoices, setInvoices] = useState<InvoiceData[]>([]);
    const [loading, setLoading] = useState(false);
    const [currentPage, setCurrentPage] = useState(1);
    const [totalInvoices, setTotalInvoices] = useState(0);
    const [searchTerm, setSearchTerm] = useState("");
    const [statusFilter, setStatusFilter] = useState<string>("all");
    const [sortBy, setSortBy] = useState<string>("created_at");
    const [sortOrder, setSortOrder] = useState<"asc" | "desc">("desc");
    const [debouncedSearchTerm, setDebouncedSearchTerm] = useState("");
    const [selectedInvoices, setSelectedInvoices] = useState<Set<string>>(new Set());
    const [bulkLoading, setBulkLoading] = useState(false);
    const [downloadingId, setDownloadingId] = useState<string | null>(null);

    // Additional filters
    const [dateFrom, setDateFrom] = useState("");
    const [dateTo, setDateTo] = useState("");
    const [currencyFilter, setCurrencyFilter] = useState("all");
    const [amountMin, setAmountMin] = useState("");
    const [amountMax, setAmountMax] = useState("");
    // ak-0und F23: date / amount filters collapse under "More filters".
    const [moreFilters, setMoreFilters] = useState(false);

    // Default signature for signed downloads
    const [defaultSignature, setDefaultSignature] = useState<Signature | null>(null);

    // Quick payment dialog for marking as paid from list
    // ak-0und F35: status → Paid without payment info records a payment via
    // the dedicated endpoint (BE ak-dxh0) instead of a PUT with `payment`.
    const [paymentTarget, setPaymentTarget] = useState<PaymentTarget | null>(null);

    // ak-9aqn: detail drawer — §4 reveal surface.
    const [detailInvoice, setDetailInvoice] = useState<InvoiceData | null>(null);
    // ak-eke8: bump to reload the drawer's payments ledger.
    const [ledgerRefresh, setLedgerRefresh] = useState(0);
    const detailDrawerRef = useRef<HTMLDivElement>(null);
    useModalA11y({
        open: detailInvoice !== null,
        panelRef: detailDrawerRef as React.RefObject<HTMLElement>,
        onBack: () => setDetailInvoice(null),
    });

    // ak-9aqn: destructive confirm-gate state. One slot handles both
    // single-invoice and bulk-delete flows via a discriminated payload.
    type DeleteConfirm =
        | {kind: 'single'; invoice: InvoiceData}
        | {kind: 'bulk'; count: number};
    const [deleteConfirm, setDeleteConfirm] = useState<DeleteConfirm | null>(null);
    const deleteDialogRef = useRef<HTMLDivElement>(null);
    useModalA11y({
        open: deleteConfirm !== null,
        panelRef: deleteDialogRef as React.RefObject<HTMLElement>,
        onBack: () => setDeleteConfirm(null),
    });

    const {setPayload} = useMessage();
    const itemsPerPage = 10;
    // ak-adlq (5pas): a failed load must not read as "no invoices yet".
    const [loadError, setLoadError] = useState(false);

    const loadInvoices = useCallback(async () => {
        try {
            setLoading(true);
            setLoadError(false);
            const response = await fetchAllInvoices(
                currentPage,
                itemsPerPage,
                statusFilter,
                sortBy,
                sortOrder,
                debouncedSearchTerm || undefined
            );
            setInvoices(response.invoices);
            setTotalInvoices(response.total_count);
            // ak-eke8: the open drawer was a snapshot; re-sync it from the
            // refreshed list (status/totals change after a payment or undo).
            setDetailInvoice((prev) =>
                prev ? response.invoices.find((i) => sameInvoice(i, prev)) ?? prev : prev);
        } catch (error) {
            setLoadError(true);
            setPayload({
                type: "error",
                message: "Failed to load invoices. Backend connection required.",
            });
            console.error("Error loading invoices:", error);
        } finally {
            setLoading(false);
        }
    }, [currentPage, itemsPerPage, statusFilter, sortBy, sortOrder, debouncedSearchTerm, setPayload]);

    const loadDefaultSignature = async () => {
        const sig = await fetchDefaultSignature();
        setDefaultSignature(sig);
    };

    // Debounce search term
    useEffect(() => {
        const timer = setTimeout(() => {
            setDebouncedSearchTerm(searchTerm);
        }, 300);
        return () => clearTimeout(timer);
    }, [searchTerm]);

    // ak-t2ps: one load per change. Two effects both fired on mount and on
    // every filter change while active (double fetch + double error toast).
    // loadInvoices already captures page/filters/sort/search.
    useLoadWhenActive(loadInvoices, isActive, refreshTrigger);

    useEffect(() => {
        if (isActive) loadDefaultSignature();
    }, [isActive]);

    useEffect(() => {
        setCurrentPage(1);
    }, [statusFilter, sortBy, sortOrder, debouncedSearchTerm]);

    useEffect(() => {
        setSelectedInvoices(new Set());
    }, [invoices]);

    // Inline Esc handlers for the drawer + payment dialog (useModalA11y
    // deliberately leaves Esc to the caller per its docstring).
    useEffect(() => {
        // The Record payment dialog handles its own Esc.
        if (paymentTarget || (!detailInvoice && !deleteConfirm)) return;
        const onKey = (e: KeyboardEvent) => {
            if (e.key !== 'Escape') return;
            if (deleteConfirm) setDeleteConfirm(null);
            else if (detailInvoice) setDetailInvoice(null);
        };
        document.addEventListener('keydown', onKey);
        return () => document.removeEventListener('keydown', onKey);
    }, [detailInvoice, paymentTarget, deleteConfirm]);

    const handleRefresh = () => {
        loadInvoices();
        onInvoiceUpdated?.();
    };

    // ak-9aqn: delete flow now goes through the Nocturne destructive
    // gate instead of window.confirm. Preserves the post-delete semantics
    // (reload + onInvoiceUpdated).
    const openDeleteConfirmSingle = (invoice: InvoiceData) => {
        setDeleteConfirm({kind: 'single', invoice});
    };

    const openDeleteConfirmBulk = () => {
        if (bulkTargets.length === 0) return;
        setDeleteConfirm({kind: 'bulk', count: bulkTargets.length});
    };

    const confirmDelete = async () => {
        const target = deleteConfirm;
        setDeleteConfirm(null);
        if (!target) return;

        if (target.kind === 'single') {
            const {invoice} = target;
            try {
                setLoading(true);
                const result = await deleteInvoice(invoice.invoiceNumber);
                setPayload({type: 'success', message: result.message});
                // If the deleted invoice was open in the drawer, close it.
                setDetailInvoice((prev) => (prev && prev.invoiceNumber === invoice.invoiceNumber ? null : prev));
                await loadInvoices();
                onInvoiceUpdated?.();
            } catch (error) {
                setPayload({type: 'error', message: 'Failed to delete invoice'});
                console.error('Error deleting invoice:', error);
            } finally {
                setLoading(false);
            }
            return;
        }

        // Bulk
        setBulkLoading(true);
        let successCount = 0;
        let failCount = 0;
        for (const invoiceNumber of bulkTargets) {
            try {
                await deleteInvoice(invoiceNumber);
                successCount++;
            } catch { failCount++; }
        }
        setBulkLoading(false);
        setSelectedInvoices(new Set());
        if (failCount === 0) setPayload({type: 'success', message: `Deleted ${successCount} invoice(s)`});
        else setPayload({type: 'error', message: `Deleted ${successCount}, failed ${failCount}`});
        await loadInvoices();
        onInvoiceUpdated?.();
    };

    const handleStatusChange = async (invoice: InvoiceData, newStatus: string) => {
        if (newStatus === "paid") {
            // ak-jd7i (review MAJOR): "paid" is never forced client-side (a
            // partially paid invoice would be marked paid). Always record the
            // payment; the server recomputes the status. Pre-fill only the
            // outstanding amount (never the full total on a part-paid invoice).
            if (invoice.status === "paid") return;
            setPaymentTarget({
                invoiceNumber: invoice.invoiceNumber,
                currency: invoice.currency,
                customerId: invoice.customerId,
                customer: invoice.to?.company || invoice.to?.name,
                amount: prefillAmount({
                    currency: invoice.currency,
                    total: invoice.total,
                    balanceDue: invoice.balanceDue,
                    balanceDueINR: invoice.balanceDueINR,
                    totalPaidINR: invoice.totalPaidINR,
                    legacyAmountReceived: invoice.payment?.amountReceived,
                }),
            });
            return;
        }
        try {
            const updatedInvoice = {...invoice, status: newStatus as InvoiceData["status"]};
            await updateInvoice(invoice.invoiceNumber, updatedInvoice);
            setPayload({type: "success", message: `Invoice ${invoice.invoiceNumber} status updated to ${newStatus}`});
            await loadInvoices();
            onInvoiceUpdated?.();
        } catch (error) {
            setPayload({type: "error", message: "Failed to update invoice status"});
            console.error("Error updating invoice status:", error);
        }
    };

    // PDF Download helpers
    const downloadBlob = (blob: Blob, filename: string) => {
        const url = URL.createObjectURL(blob);
        const link = document.createElement("a");
        link.href = url;
        link.download = filename;
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
        URL.revokeObjectURL(url);
    };

    const handleDownloadPDF = async (invoice: InvoiceData) => {
        try {
            setDownloadingId(invoice.invoiceNumber);
            const blob = await generateInvoicePDFLocal(invoice);
            downloadBlob(blob, `${invoice.invoiceNumber}.pdf`);
        } catch (error) {
            setPayload({type: "error", message: "Failed to generate PDF"});
            console.error("PDF generation error:", error);
        } finally {
            setDownloadingId(null);
        }
    };

    // ak-texp: shared helper (detects JPEG data instead of always claiming PNG).
    const getSignatureDataUrl = (sig: Signature): string => signatureDataUrl(sig);

    const handleDownloadSignedPDF = async (invoice: InvoiceData) => {
        if (!defaultSignature) {
            setPayload({type: "error", message: "No default signature available. Upload one in the Sign Invoices tab."});
            return;
        }
        try {
            setDownloadingId(invoice.invoiceNumber + "-signed");
            const blob = await signInvoicePDFLocal(invoice, {
                signatureUrl: getSignatureDataUrl(defaultSignature),
                x: 20,
                y: 250,
                width: 50,
                height: 20,
            });
            downloadBlob(blob, `signed-${invoice.invoiceNumber}.pdf`);
            // ak-8bt3: a real signed download records the seal (best-effort).
            const marked = await markInvoiceSigned(invoice);
            if (marked.invoice) applySealed([marked.invoice]);
            if (marked.warning) setPayload({type: "warning", message: marked.warning});
        } catch (error) {
            setPayload({type: "error", message: error instanceof SignatureEmbedError
                ? `${error.message}; nothing was downloaded or marked signed.`
                : "Failed to generate signed PDF"});
            console.error("Signed PDF generation error:", error);
        } finally {
            setDownloadingId(null);
        }
    };

    const handleBulkDownload = async (signed: boolean) => {
        setBulkLoading(true);
        let count = 0;
        let failed = 0;
        let unmarked = 0;
        const sealed: InvoiceData[] = [];
        for (const invoiceNumber of bulkTargets) {
            const invoice = invoices.find(inv => inv.invoiceNumber === invoiceNumber);
            if (!invoice) {
                failed++;
                continue;
            }
            try {
                if (signed && defaultSignature) {
                    const blob = await signInvoicePDFLocal(invoice, {
                        signatureUrl: getSignatureDataUrl(defaultSignature),
                        x: 20, y: 250, width: 50, height: 20,
                    });
                    downloadBlob(blob, `signed-${invoice.invoiceNumber}.pdf`);
                    // ak-8bt3: record the seal (best-effort, never fails the download).
                    const marked = await markInvoiceSigned(invoice);
                    if (marked.invoice) sealed.push(marked.invoice);
                    else if (marked.warning) unmarked++;
                } else {
                    const blob = await generateInvoicePDFLocal(invoice);
                    downloadBlob(blob, `${invoice.invoiceNumber}.pdf`);
                }
                count++;
            } catch {
                failed++; // continue with the rest
            }
        }
        setBulkLoading(false);
        applySealed(sealed);
        // ak-adlq (5pas): report failures instead of always claiming success.
        const notMarked = unmarked > 0 ? ` ${unmarked} couldn't be marked signed.` : "";
        setPayload(failed === 0
            ? {type: unmarked > 0 ? "warning" : "success", message: `Downloaded ${count} PDF(s).${notMarked}`}
            : {type: "error", message: `Downloaded ${count} PDF(s), ${failed} failed.${notMarked}`});
    };

    // Bulk operations
    const toggleSelectInvoice = (invoiceNumber: string) => {
        setSelectedInvoices(prev => {
            const next = new Set(prev);
            if (next.has(invoiceNumber)) next.delete(invoiceNumber);
            else next.add(invoiceNumber);
            return next;
        });
    };

    const toggleSelectAll = () => {
        if (allSelectedOnPage) setSelectedInvoices(new Set());
        else setSelectedInvoices(new Set(filteredInvoices.map(inv => inv.invoiceNumber)));
    };

    const handleBulkStatusChange = async (newStatus: string) => {
        setBulkLoading(true);
        let successCount = 0;
        let failCount = 0;
        let skippedCount = 0;
        for (const invoiceNumber of bulkTargets) {
            const invoice = invoices.find(inv => inv.invoiceNumber === invoiceNumber);
            if (!invoice) continue;
            // ak-jd7i: bulk "Paid" never forces a part-paid invoice to paid.
            if (newStatus === 'paid' && (
                !invoice.payment?.paymentMethod
                || (invoice.payment?.amountReceived || 0) <= 0
                || invoice.status === 'partially_paid'
                // ak-zs9p: the invoice-currency balance decides when sent.
                || stillOwes(invoice)
            )) {
                skippedCount++;
                continue;
            }
            try {
                await updateInvoice(invoiceNumber, {...invoice, status: newStatus as InvoiceData["status"]});
                successCount++;
            } catch { failCount++; }
        }
        setBulkLoading(false);
        setSelectedInvoices(new Set());
        let message = `Updated ${successCount} invoice(s) to ${newStatus}`;
        if (skippedCount > 0) message += `, skipped ${skippedCount} (no or partial payment: use Record payment)`;
        if (failCount > 0) message += `, ${failCount} failed`;
        setPayload({type: failCount > 0 ? "error" : "success", message});
        await loadInvoices();
        onInvoiceUpdated?.();
    };

    // Client-side additional filtering (date range, currency, amount)
    const filteredInvoices = invoices.filter(inv => {
        if (dateFrom && new Date(inv.issueDate) < new Date(dateFrom)) return false;
        if (dateTo && new Date(inv.issueDate) > new Date(dateTo)) return false;
        if (currencyFilter !== "all" && inv.currency !== currencyFilter) return false;
        if (amountMin && inv.total < parseFloat(amountMin)) return false;
        if (amountMax && inv.total > parseFloat(amountMax)) return false;
        return true;
    });

    // ak-texp: bulk actions and the count use only the visible selection.
    const bulkTargets = visibleSelection(selectedInvoices, filteredInvoices);

    const hasActiveFilters = dateFrom || dateTo || currencyFilter !== "all" || amountMin || amountMax || statusFilter !== "all" || searchTerm;

    const clearAllFilters = () => {
        setSearchTerm("");
        setStatusFilter("all");
        setSortBy("created_at");
        setSortOrder("desc");
        setDateFrom("");
        setDateTo("");
        setCurrencyFilter("all");
        setAmountMin("");
        setAmountMax("");
    };

    const totalPages = Math.ceil(totalInvoices / itemsPerPage);

    const allSelectedOnPage = filteredInvoices.length > 0
        && filteredInvoices.every(inv => selectedInvoices.has(inv.invoiceNumber));

    // ──────────────────── Render ────────────────────

    // ak-8bt3: "Signed" seal, only when the server says signed (it clears
    // the flag itself when the invoice's content is edited).
    const renderSignedSeal = (invoice: InvoiceData) => {
        const seal = signedSeal(invoice);
        if (!seal) return null;
        return (
            <span className={ownStyles.signedSeal} title={seal.title}>
                <i className="ph ph-seal-check" aria-hidden="true"/>
                {seal.label}
                <span className="sr-only">{`, ${seal.title}`}</span>
            </span>
        );
    };

    // ak-8bt3: merge the server's updated invoice (seal) into the list + drawer.
    const applySealed = (updated: InvoiceData[]) => {
        if (updated.length === 0) return;
        const pick = (inv: InvoiceData) => updated.find((u) => sameInvoice(inv, u));
        setInvoices((prev) => prev.map((inv) => {
            const u = pick(inv);
            return u ? {...inv, ...u} : inv;
        }));
        setDetailInvoice((prev) => {
            const u = prev && pick(prev);
            return prev && u ? {...prev, ...u} : prev;
        });
    };

    const renderStatusChip = (status?: string) => {
        const s = status || 'draft';
        return (
            <span className={`${ownStyles.statusChip} ${STATUS_CHIP_CLASS[s] || ''}`}>
                {STATUS_LABELS[s] || s.toUpperCase()}
            </span>
        );
    };

    const fmtDay = (v?: string) => {
        if (!v) return '—';
        const d = new Date(v);
        return Number.isNaN(d.getTime()) ? v : d.toLocaleDateString('en-IN', {day: 'numeric', month: 'short', year: 'numeric'});
    };
    const moreActive = !!(dateFrom || dateTo || amountMin || amountMax);
    // ak-8kb3 (cgxj F5): Sort / Currency are folded on phones; flag a non-default one there.
    const phoneFoldedActive = currencyFilter !== "all" || `${sortBy}-${sortOrder}` !== "created_at-desc";
    // ak-adlq (5pas): these filters run in the browser over the loaded page only.
    const pageOnlyFilters = !!(moreActive || currencyFilter !== "all");

    return (
        <div className={ownStyles.manage} data-screen-label="Manage invoices">
            {/* ak-0und F23: Search / Status / Sort / Currency + More filters. */}
            {/* ak-8kb3 (cgxj F5): on phones Sort / Currency fold under More filters. */}
            <div className={`${ownStyles.filters} ${moreFilters ? ownStyles.filtersOpen : ''}`}>
                <div className={`field ${ownStyles.fSearch}`}>
                    <label htmlFor="mi-search">Search</label>
                    <input id="mi-search" className="input" type="text" value={searchTerm} onChange={(e) => setSearchTerm(e.target.value)} placeholder="Invoice #, project, client…"/>
                </div>
                <div className={`field ${ownStyles.fStatus}`}>
                    <label htmlFor="mi-status">Status</label>
                    <select id="mi-status" className="input" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
                        <option value="all">All</option>
                        <option value="draft">Draft</option>
                        <option value="sent">Sent</option>
                        <option value="partially_paid">Partially paid</option>
                        <option value="paid">Paid</option>
                        <option value="overdue">Overdue</option>
                    </select>
                </div>
                <div className={`field ${ownStyles.fSort}`}>
                    <label htmlFor="mi-sort">Sort</label>
                    <select
                        id="mi-sort"
                        className="input"
                        value={`${sortBy}-${sortOrder}`}
                        onChange={(e) => {
                            const [s, o] = e.target.value.split("-");
                            setSortBy(s);
                            setSortOrder(o as "asc" | "desc");
                        }}
                    >
                        <option value="created_at-desc">Date Created &darr;</option>
                        <option value="created_at-asc">Date Created &uarr;</option>
                        <option value="issue_date-desc">Issue Date &darr;</option>
                        <option value="issue_date-asc">Issue Date &uarr;</option>
                        <option value="total-desc">Amount &darr;</option>
                        <option value="total-asc">Amount &uarr;</option>
                        <option value="to_name-asc">Client A-Z</option>
                        <option value="to_name-desc">Client Z-A</option>
                    </select>
                </div>
                <div className={`field ${ownStyles.fCur}`}>
                    <label htmlFor="mi-cur">Currency</label>
                    <select id="mi-cur" className="input" value={currencyFilter} onChange={(e) => setCurrencyFilter(e.target.value)}>
                        <option value="all">All</option>
                        {INVOICE_CURRENCIES.map((c) => (
                            <option key={c} value={c}>{c}</option>
                        ))}
                    </select>
                </div>
                <button type="button" className={`btn btn-ghost ${ownStyles.btn125}`} onClick={() => setMoreFilters((v) => !v)} aria-expanded={moreFilters}>
                    <i className="ph ph-sliders-horizontal" aria-hidden/>
                    {moreFilters ? 'Fewer filters' : moreActive ? 'More filters •' : 'More filters'}
                    {!moreFilters && !moreActive && phoneFoldedActive && <span className={ownStyles.phoneDot}> •</span>}
                </button>
                {hasActiveFilters && (
                    <button type="button" className={`btn btn-ghost ${ownStyles.btn125}`} onClick={clearAllFilters}>Clear</button>
                )}
                <button type="button" className={`btn btn-ghost ${ownStyles.btn125}`} onClick={handleRefresh} disabled={loading} title="Refresh">
                    <i className="ph ph-arrows-clockwise" aria-hidden/>
                </button>
            </div>
            {moreFilters && (
                <div className={ownStyles.moreFilters}>
                    <div className={`field ${ownStyles.fDate}`}>
                        <label htmlFor="mi-from">Date From</label>
                        <input id="mi-from" className="input" type="date" value={dateFrom} onChange={(e) => setDateFrom(e.target.value)}/>
                    </div>
                    <div className={`field ${ownStyles.fDate}`}>
                        <label htmlFor="mi-to">Date To</label>
                        <input id="mi-to" className="input" type="date" value={dateTo} onChange={(e) => setDateTo(e.target.value)}/>
                    </div>
                    <div className={`field ${ownStyles.fAmt}`}>
                        <label htmlFor="mi-min">Min Amount</label>
                        <input id="mi-min" className="input" type="number" value={amountMin} onChange={(e) => setAmountMin(e.target.value)} placeholder="0"/>
                    </div>
                    <div className={`field ${ownStyles.fAmt}`}>
                        <label htmlFor="mi-max">Max Amount</label>
                        <input id="mi-max" className="input" type="number" value={amountMax} onChange={(e) => setAmountMax(e.target.value)} placeholder="Any"/>
                    </div>
                </div>
            )}

            {/* F24: bulk bar (behaviour unchanged; bulk Paid still skips
                invoices without payment info). */}
            {bulkTargets.length > 0 && (
                <div className={ownStyles.bulkBar}>
                    <span className={ownStyles.bulkCount}>{bulkTargets.length} selected</span>
                    <span className={ownStyles.bulkHint}>Set status:</span>
                    <button type="button" className={`btn btn-secondary ${ownStyles.btn12}`} onClick={() => handleBulkStatusChange('draft')} disabled={bulkLoading}>Draft</button>
                    <button type="button" className={`btn btn-secondary ${ownStyles.btn12}`} onClick={() => handleBulkStatusChange('sent')} disabled={bulkLoading}>Sent</button>
                    <button type="button" className={`btn btn-secondary ${ownStyles.btn12}`} onClick={() => handleBulkStatusChange('paid')} disabled={bulkLoading} title="Invoices without payment details are skipped">Paid</button>
                    <span className={ownStyles.bulkSep} aria-hidden/>
                    <button type="button" className={`btn btn-secondary ${ownStyles.btn12}`} onClick={() => handleBulkDownload(false)} disabled={bulkLoading}>
                        <i className="ph ph-download-simple" aria-hidden/>
                        Download All
                    </button>
                    {defaultSignature && (
                        <button type="button" className={`btn btn-secondary ${ownStyles.btn12}`} onClick={() => handleBulkDownload(true)} disabled={bulkLoading}>
                            <i className="ph ph-seal-check" aria-hidden/>
                            Download Signed
                        </button>
                    )}
                    <button type="button" className={`btn btn-secondary ${ownStyles.btn12} ${ownStyles.danger}`} onClick={openDeleteConfirmBulk} disabled={bulkLoading}>
                        {bulkLoading ? 'Processing…' : `Delete (${bulkTargets.length})`}
                    </button>
                    <span className={ownStyles.spacer}/>
                    <button type="button" className={`btn btn-ghost ${ownStyles.btn12}`} onClick={() => setSelectedInvoices(new Set())} disabled={bulkLoading}>Deselect</button>
                </div>
            )}

            {/* F25: table per design. Click the invoice number for the
                detail drawer (PDF / signed PDF / payment detail). */}
            {loading && invoices.length === 0 ? (
                <div className={ownStyles.empty}>Loading invoices…</div>
            ) : loadError && invoices.length === 0 ? (
                <div className={ownStyles.empty} role="alert">
                    Couldn't load invoices.{' '}
                    <button type="button" className={ownStyles.linkBtn} onClick={() => void loadInvoices()}>Retry</button>
                </div>
            ) : filteredInvoices.length === 0 ? (
                <div className={ownStyles.empty}>
                    {hasActiveFilters ? (
                        <>
                            No invoices match these filters.{' '}
                            <button type="button" className={ownStyles.linkBtn} onClick={clearAllFilters}>Clear filters</button>
                        </>
                    ) : 'No invoices found. Create your first invoice!'}
                </div>
            ) : (
                <div className={ownStyles.tableWrap}>
                    <table className={`table ${ownStyles.table}`}>
                        <thead>
                            <tr>
                                <th className={ownStyles.selCol}>
                                    <label className={ownStyles.selHit}><input type="checkbox" checked={allSelectedOnPage} onChange={toggleSelectAll} aria-label="Select all on page" title="Select all"/></label>
                                </th>
                                <th>Invoice #</th>
                                <th>Project</th>
                                <th>Client</th>
                                <th className={ownStyles.right}>Amount</th>
                                <th className={ownStyles.center}>Status</th>
                                <th>Issue Date</th>
                                <th>Due Date</th>
                                <th className={ownStyles.center}>Actions</th>
                            </tr>
                        </thead>
                        <tbody>
                            {filteredInvoices.map((invoice) => {
                                const selected = selectedInvoices.has(invoice.invoiceNumber);
                                const status = invoice.status || 'draft';
                                return (
                                    <tr key={invoice.invoiceNumber} className={selected ? ownStyles.rowSelected : undefined}>
                                        <td className={ownStyles.cSel}>
                                            <label className={ownStyles.selHit}><input type="checkbox" checked={selected} onChange={() => toggleSelectInvoice(invoice.invoiceNumber)} aria-label={`Select invoice ${invoice.invoiceNumber}`}/></label>
                                        </td>
                                        <td className={`${ownStyles.nowrap} ${ownStyles.cNum}`}>
                                            <button type="button" className={ownStyles.linkBtn} onClick={() => setDetailInvoice(invoice)} title="Open details">
                                                {invoice.invoiceNumber}
                                            </button>
                                            {renderSignedSeal(invoice)}
                                        </td>
                                        <td className={`${ownStyles.muted400} ${ownStyles.cProject}`}>{invoice.projectName || '—'}</td>
                                        <td className={ownStyles.cClient} title={invoice.to?.name || undefined}>{invoice.to?.name || '—'}</td>
                                        <td className={`${ownStyles.right} ${ownStyles.nowrap} ${ownStyles.cAmount}`}>
                                            {displayMoney(invoice.total, invoice.currency)}
                                        </td>
                                        <td className={`${ownStyles.center} ${ownStyles.cStatus}`}>
                                            <select
                                                className={`${ownStyles.statusSelect} ${STATUS_CHIP_CLASS[status] || ''}`}
                                                value={status}
                                                onChange={(e) => void handleStatusChange(invoice, e.target.value)}
                                                aria-label={`Status of ${invoice.invoiceNumber}`}
                                                disabled={loading}
                                            >
                                                <option value="draft">DRAFT</option>
                                                <option value="sent">SENT</option>
                                                {status === 'partially_paid' && <option value="partially_paid">PARTIAL</option>}
                                                <option value="paid">PAID</option>
                                                <option value="overdue">OVERDUE</option>
                                            </select>
                                        </td>
                                        <td className={`${ownStyles.muted400} ${ownStyles.nowrap} ${ownStyles.cIssue}`}>{fmtDay(invoice.issueDate)}</td>
                                        <td className={`${ownStyles.muted500} ${ownStyles.nowrap} ${ownStyles.cDue}`}>{fmtDay(invoice.dueDate)}</td>
                                        <td className={`${ownStyles.center} ${ownStyles.nowrap} ${ownStyles.cActions}`}>
                                            <button type="button" className={`btn btn-ghost ${ownStyles.rowBtn}`} onClick={() => onPreviewInvoice?.(invoice.invoiceNumber)}>Preview</button>
                                            <button type="button" className={`btn btn-ghost ${ownStyles.rowBtn}`} onClick={() => onEditInvoice?.(invoice.invoiceNumber)}>Edit</button>
                                            <button type="button" className={`btn btn-ghost ${ownStyles.rowBtn}`} onClick={() => onDuplicateInvoice?.(invoice)}>Duplicate</button>
                                            <button type="button" className={`btn btn-ghost ${ownStyles.rowBtn} ${ownStyles.danger}`} onClick={() => openDeleteConfirmSingle(invoice)}>Delete</button>
                                        </td>
                                    </tr>
                                );
                            })}
                        </tbody>
                    </table>
                </div>
            )}

            {pageOnlyFilters && totalPages > 1 && (
                <div className={ownStyles.pageNote}>
                    Date, currency and amount filters apply to this page only.
                </div>
            )}

            {/* F26: pagination. */}
            {totalPages > 1 && (
                <div className={ownStyles.pager}>
                    <button type="button" className={`btn btn-secondary ${ownStyles.btn12}`} onClick={() => setCurrentPage(prev => Math.max(prev - 1, 1))} disabled={currentPage === 1 || loading}>Previous</button>
                    <span>Page {currentPage} of {totalPages} · {totalInvoices} total</span>
                    <button type="button" className={`btn btn-secondary ${ownStyles.btn12}`} onClick={() => setCurrentPage(prev => Math.min(prev + 1, totalPages))} disabled={currentPage === totalPages || loading}>Next</button>
                </div>
            )}

            {/* ak-9aqn: §4 detail drawer — the explicit PII-reveal surface. */}
            {detailInvoice && (
                <>
                    <div
                        className={ownStyles.drawerBackdrop}
                        onMouseDown={() => setDetailInvoice(null)}
                        role="presentation"
                    />
                    <aside
                        ref={detailDrawerRef}
                        className={ownStyles.drawer}
                        role="dialog"
                        aria-modal="true"
                        aria-label={`Invoice ${detailInvoice.invoiceNumber}`}
                        tabIndex={-1}
                    >
                        <header className={ownStyles.drawerHeader}>
                            <div className={ownStyles.drawerHeaderInfo}>
                                <span className={ownStyles.drawerInvoiceNumber}>
                                    {detailInvoice.invoiceNumber}
                                </span>
                                {renderStatusChip(detailInvoice.status)}
                                {renderSignedSeal(detailInvoice)}
                            </div>
                            <button
                                type="button"
                                className={ownStyles.iconBtn}
                                onClick={() => setDetailInvoice(null)}
                                aria-label="Close"
                                title="Close"
                            >
                                <i className="ph ph-x"/>
                            </button>
                        </header>

                        <div className={ownStyles.drawerActions}>
                            <button
                                type="button"
                                className={ownStyles.drawerActionBtn}
                                onClick={() => {
                                    const inv = detailInvoice;
                                    setDetailInvoice(null);
                                    onPreviewInvoice?.(inv.invoiceNumber);
                                }}
                            >
                                <i className="ph ph-eye"/><span>Preview</span>
                            </button>
                            <button
                                type="button"
                                className={ownStyles.drawerActionBtn}
                                onClick={() => {
                                    const inv = detailInvoice;
                                    setDetailInvoice(null);
                                    onEditInvoice?.(inv.invoiceNumber);
                                }}
                            >
                                <i className="ph ph-pencil-simple"/><span>Edit</span>
                            </button>
                            <button
                                type="button"
                                className={ownStyles.drawerActionBtn}
                                onClick={() => {
                                    const inv = detailInvoice;
                                    setDetailInvoice(null);
                                    onDuplicateInvoice?.(inv);
                                }}
                            >
                                <i className="ph ph-copy"/><span>Duplicate</span>
                            </button>
                            <button
                                type="button"
                                className={ownStyles.drawerActionBtn}
                                onClick={() => handleDownloadPDF(detailInvoice)}
                                disabled={downloadingId === detailInvoice.invoiceNumber}
                            >
                                <i className="ph ph-file-pdf"/>
                                <span>{downloadingId === detailInvoice.invoiceNumber ? 'Preparing…' : 'PDF'}</span>
                            </button>
                            {defaultSignature && (
                                <button
                                    type="button"
                                    className={ownStyles.drawerActionBtn}
                                    onClick={() => handleDownloadSignedPDF(detailInvoice)}
                                    disabled={downloadingId === detailInvoice.invoiceNumber + '-signed'}
                                >
                                    <i className="ph ph-signature"/>
                                    <span>{downloadingId === detailInvoice.invoiceNumber + '-signed' ? 'Preparing…' : 'Signed PDF'}</span>
                                </button>
                            )}
                            <button
                                type="button"
                                className={ownStyles.drawerActionBtnDestructive}
                                onClick={() => openDeleteConfirmSingle(detailInvoice)}
                            >
                                <i className="ph ph-trash"/><span>Delete</span>
                            </button>
                        </div>

                        <section className={ownStyles.drawerSection}>
                            <span className={ownStyles.drawerSectionTitle}>Overview</span>
                            <dl className={ownStyles.drawerDL}>
                                <dt>Project</dt><dd>{detailInvoice.projectName || '—'}</dd>
                                <dt>Issue date</dt><dd>{fmtDay(detailInvoice.issueDate)}</dd>
                                <dt>Due date</dt><dd>{fmtDay(detailInvoice.dueDate)}</dd>
                                <dt>Status</dt>
                                <dd>
                                    <select
                                        className={ownStyles.drawerStatusSelect}
                                        value={detailInvoice.status || 'draft'}
                                        onChange={(e) => handleStatusChange(detailInvoice, e.target.value)}
                                        disabled={loading}
                                    >
                                        <option value="draft">Draft</option>
                                        <option value="sent">Sent</option>
                                        {detailInvoice.status === 'partially_paid' && (
                                            <option value="partially_paid">Partially paid</option>
                                        )}
                                        <option value="paid">Paid</option>
                                        <option value="overdue">Overdue</option>
                                    </select>
                                </dd>
                            </dl>
                        </section>

                        <section className={ownStyles.drawerSection}>
                            <span className={ownStyles.drawerSectionTitle}>Customer</span>
                            <dl className={ownStyles.drawerDL}>
                                <dt>Name</dt><dd>{detailInvoice.to?.name || '—'}</dd>
                                {detailInvoice.to?.company && (
                                    <>
                                        <dt>Company</dt><dd>{detailInvoice.to.company}</dd>
                                    </>
                                )}
                                {detailInvoice.to?.email && (
                                    <>
                                        <dt>Email</dt><dd>{detailInvoice.to.email}</dd>
                                    </>
                                )}
                                {detailInvoice.to?.address && (
                                    <>
                                        <dt>Address</dt><dd>{detailInvoice.to.address}</dd>
                                    </>
                                )}
                            </dl>
                        </section>

                        {detailInvoice.items && detailInvoice.items.length > 0 && (
                            <section className={ownStyles.drawerSection}>
                                <span className={ownStyles.drawerSectionTitle}>Line items</span>
                                <div className={ownStyles.lineItemsTable}>
                                    <div className={ownStyles.lineItemsHead}>
                                        <span>Description</span>
                                        <span className={ownStyles.alignRight}>Qty</span>
                                        <span className={ownStyles.alignRight}>Rate</span>
                                        <span className={ownStyles.alignRight}>Amount</span>
                                    </div>
                                    {detailInvoice.items.map((item, i) => (
                                        <div key={i} className={ownStyles.lineItemsRow}>
                                            <span>{item.description || '—'}</span>
                                            <span className={ownStyles.alignRight}>{item.quantity}</span>
                                            <span className={ownStyles.alignRight}>
                                                {displayMoney((item.rate ?? 0), detailInvoice.currency)}
                                            </span>
                                            <span className={ownStyles.alignRight}>
                                                {displayMoney((item.amount ?? 0), detailInvoice.currency)}
                                            </span>
                                        </div>
                                    ))}
                                </div>
                            </section>
                        )}

                        <section className={ownStyles.drawerSection}>
                            <span className={ownStyles.drawerSectionTitle}>Totals</span>
                            <dl className={ownStyles.drawerDL}>
                                <dt>Subtotal</dt>
                                <dd>{displayMoney(detailInvoice.subtotal, detailInvoice.currency)}</dd>
                                {detailInvoice.tax && detailInvoice.tax.amount > 0 && (
                                    <>
                                        {/* ak-0und: tax.rate is already a percent (BE tax_rate_pct); the old ×100 showed 18% as 1800%. */}
                                        <dt>Tax ({Number(detailInvoice.tax.rate).toFixed(2)}%)</dt>
                                        <dd>{displayMoney(detailInvoice.tax.amount, detailInvoice.currency)}</dd>
                                    </>
                                )}
                                <dt className={ownStyles.totalRow}>Total</dt>
                                <dd className={ownStyles.totalRow}>
                                    {displayMoney(detailInvoice.total, detailInvoice.currency)}
                                </dd>
                            </dl>
                        </section>

                        {/* ak-eke8 (BE ak-metr): every payment, balance, overpaid, undo. */}
                        <InvoicePaymentsLedger
                            invoiceNumber={detailInvoice.invoiceNumber}
                            refreshKey={ledgerRefresh}
                            applied={appliedById(detailInvoice.payments)}
                            invoiceBalanceText={invoiceCurrencyBalanceText(detailInvoice)}
                            onRecord={detailInvoice.status === 'paid' ? undefined : () => setPaymentTarget({
                                invoiceNumber: detailInvoice.invoiceNumber,
                                currency: detailInvoice.currency,
                                customerId: detailInvoice.customerId,
                                customer: detailInvoice.to?.company || detailInvoice.to?.name,
                                amount: prefillAmount({
                                    currency: detailInvoice.currency,
                                    total: detailInvoice.total,
                                    balanceDue: detailInvoice.balanceDue,
                                    balanceDueINR: detailInvoice.balanceDueINR,
                                    totalPaidINR: detailInvoice.totalPaidINR,
                                    legacyAmountReceived: detailInvoice.payment?.amountReceived,
                                }),
                            })}
                            onChanged={() => {
                                void loadInvoices();
                                onInvoiceUpdated?.();
                            }}
                        />

                        {(detailInvoice.notes || detailInvoice.terms) && (
                            <section className={ownStyles.drawerSection}>
                                {detailInvoice.notes && (
                                    <>
                                        <span className={ownStyles.drawerSectionTitle}>Notes</span>
                                        <p className={ownStyles.drawerNote}>{detailInvoice.notes}</p>
                                    </>
                                )}
                                {detailInvoice.terms && (
                                    <>
                                        <span className={ownStyles.drawerSectionTitle}>Terms</span>
                                        <p className={ownStyles.drawerNote}>{detailInvoice.terms}</p>
                                    </>
                                )}
                            </section>
                        )}
                    </aside>
                </>
            )}

            {/* ak-9aqn: Nocturne destructive gate for invoice delete
                (single + bulk). Replaces pre-ak-9aqn window.confirm.
                Shape matches FE-10 (files vault) + ak-c453 (customer delete). */}
            {deleteConfirm && (
                <>
                    <div
                        className={ownStyles.dialogBackdrop}
                        onMouseDown={() => setDeleteConfirm(null)}
                        role="presentation"
                    />
                    <div
                        ref={deleteDialogRef}
                        className={ownStyles.confirmDialog}
                        role="alertdialog"
                        aria-modal="true"
                        aria-label="Confirm delete"
                        tabIndex={-1}
                    >
                        <div className={ownStyles.confirmKicker}>
                            <i className="ph ph-warning" aria-hidden/>
                            <span>Destructive action</span>
                        </div>
                        <div className={ownStyles.confirmTitle}>
                            {deleteConfirm.kind === 'single'
                                ? `Delete ${deleteConfirm.invoice.invoiceNumber}?`
                                : `Delete ${deleteConfirm.count} selected invoices?`}
                        </div>
                        <div className={ownStyles.confirmBody}>
                            {deleteConfirm.kind === 'single'
                                ? 'This permanently removes the invoice and any linked payment history. This cannot be undone.'
                                : `This permanently removes ${deleteConfirm.count} invoices and any linked payment history. This cannot be undone.`}
                        </div>
                        <div className={ownStyles.confirmActions}>
                            <button
                                type="button"
                                className="btn btn-secondary"
                                onClick={() => setDeleteConfirm(null)}
                            >
                                Keep it
                            </button>
                            <button
                                type="button"
                                className={ownStyles.confirmYesDestructive}
                                onClick={() => void confirmDelete()}
                            >
                                {deleteConfirm.kind === 'single' ? 'Delete invoice' : `Delete ${deleteConfirm.count} invoices`}
                            </button>
                        </div>
                    </div>
                </>
            )}

            <RecordPaymentDialog
                target={paymentTarget}
                onClose={() => setPaymentTarget(null)}
                onRecorded={() => {
                    void loadInvoices();
                    setLedgerRefresh((n) => n + 1);
                    onInvoiceUpdated?.();
                }}
            />
        </div>
    );
};

export default InvoiceManager;
