import {useState, useEffect, useCallback, useMemo, useRef} from "react";
import {Customer} from "../../utils/interfaces";
import {
    fetchAllInvoices,
    fetchCustomers,
    fetchFreelanceDashboard,
    createCustomer,
    updateCustomer,
    deleteCustomer,
    batchRelinkEmails,
} from "../../services/freelanceService";
import {useMessage} from "../../contexts/MessageContext";
import useModalA11y from "../../hooks/useModalA11y";
import ownStyles from "./CustomerManager.module.scss";
import CustomerDialog from "./CustomerDialog";
import {changedTdsBase, changedTdsDefaults, customerDefaultsPayload, customerTdsDefaultsPayload, rateText, tdsBaseFormValue} from "../../utils/sellerProfile";
import {INVOICE_CURRENCIES} from "../../utils/currencySymbol";
import CustomerDetailModal from "./CustomerDetailModal";
import {initials, pctLabel, shareOfPaid} from "../../utils/freelanceDashboardView";
import {customerListView, fetchAllCustomerPages, type CustomerSortBy, type SortOrder} from "../../utils/customerList";

// ak-mv9b: billing defaults ride on the customer form.
const EMPTY_FORM = {name: "", email: "", company: "", address: "", phone: "", defaultRate: "", defaultCurrency: "", defaultTdsRate: "", defaultTdsSection: "", defaultTdsBase: "taxable" as "taxable" | "gross"};

/** A 400's client-safe {error} sentence (e.g. a bad default rate), else the fallback. */
const serverErrorText = (error: unknown, fallback: string): string => {
    const r = (error as {response?: {status?: number; data?: {error?: unknown}}})?.response;
    return r?.status === 400 && typeof r.data?.error === "string" && r.data.error ? r.data.error : fallback;
};

/**
 * ak-mm8r: the 2026-11-24 design shows the email (or "Email not on record")
 * on each card. ak-c453's Overseer-confirmed PII rule keeps contact fields
 * off the list (revealed in the detail drawer). The lead kept ak-c453 until
 * the Overseer decides; flip this to show the email per the design.
 */
const SHOW_EMAIL_ON_CARD = false;

/**
 * ak-c453 CustomerManager — PII-contained Nocturne rewrite.
 *
 * Pre-ak-c453 the list row surfaced name + company + email + phone
 * inline on every card. The Overseer's brief 06 §7 PII-containment
 * rule (confirmed on 2026-11-13) says those fields are default-hidden
 * on the list; they only appear in the detail drawer, which IS the
 * explicit reveal action (§4 rule #4 "reveal-on-explicit-action").
 *
 * Current list row shape (strict per bead comment: "NOTHING ELSE"):
 *   - Avatar (initials — no raw PII; initials of the display name)
 *   - Customer name
 *   - Activity-status chip (Recent / Moderate / Dormant — derived from
 *     lastInvoiceDate recency; no raw dates leak unless the Dormant
 *     chip IS the date)
 *   - Lifetime earnings total (₹)
 *   - Last-invoice date
 *
 * Deliberately NOT in the list row (PII-default-hidden):
 *   - Email, phone, mailing address
 *   - Company name (corporate affiliation — identifying by inference)
 *   - GSTIN / tax ID / any free-text contact
 *
 * The drawer-open (click the card) IS the explicit user action that
 * reveals the full PII record. See CustomerDetailModal for the full
 * surface.
 *
 * Edit/Delete moved OFF the list row for two reasons:
 *   1. Keeps the list card maximally compact + PII-free.
 *   2. Both actions require the user to have already identified the
 *      correct customer; the drawer context makes that explicit
 *      (right-click/hover-on-list to find X is replaced by a
 *      deliberate click-to-open).
 *
 * Delete → full Nocturne destructive-variant gate here (useModalA11y
 * focus-trap + ph-warning + role="alertdialog" + .confirmYesDestructive).
 * The bead comment flagged ak-e5w3 as the sibling follow-up that would
 * add the gate styling; this bead delivers the styling directly since
 * all the primitives already exist (FE-7 / ak-6lyp / ak-zl3o).
 */

const CustomerManager = () => {
    // ak-38wg: every customer; search, sort and paging happen on the client
    // (the BE ignores ?search= and has no sort). See utils/customerList.
    const [allCustomers, setAllCustomers] = useState<Customer[]>([]);
    const [dialogMode, setDialogMode] = useState<"add" | "edit" | null>(null);
    const [editingCustomer, setEditingCustomer] = useState<Customer | null>(null);
    const [currentPage, setCurrentPage] = useState(1);
    const [searchTerm, setSearchTerm] = useState("");
    const [debouncedSearch, setDebouncedSearch] = useState("");
    const [sortBy, setSortBy] = useState<CustomerSortBy>("name");
    const [sortOrder, setSortOrder] = useState<SortOrder>("asc");
    const [loading, setLoading] = useState(false);
    const [detailCustomer, setDetailCustomer] = useState<Customer | null>(null);
    // ak-mm8r: card data. totalPaid = the dashboard's all-time paid earnings
    // (same BE get_earnings_in_inr basis as customer.totalEarnings); null =
    // unknown → share "—". overdueIds = customers with an overdue invoice.
    const [totalPaid, setTotalPaid] = useState<number | null>(null);
    const [overdueIds, setOverdueIds] = useState<ReadonlySet<string>>(new Set());

    // ak-c453: destructive delete gate state. useModalA11y adds focus-
    // trap + focus-restore to the opening trigger.
    const [deleteConfirmCustomer, setDeleteConfirmCustomer] = useState<Customer | null>(null);
    const deleteDialogRef = useRef<HTMLDivElement>(null);
    useModalA11y({
        open: deleteConfirmCustomer !== null,
        panelRef: deleteDialogRef as React.RefObject<HTMLElement>,
        onBack: () => setDeleteConfirmCustomer(null),
    });
    // ak-oswh: while the delete confirm is up it owns Esc (= Keep). Capture
    // phase + stopImmediatePropagation, so the drawer's own Esc listener
    // underneath never sees it, wherever focus is (also on <body>).
    useEffect(() => {
        if (!deleteConfirmCustomer) return;
        const onKey = (e: KeyboardEvent) => {
            if (e.key !== "Escape") return;
            e.preventDefault();
            e.stopImmediatePropagation();
            setDeleteConfirmCustomer(null);
        };
        document.addEventListener("keydown", onKey, true);
        return () => document.removeEventListener("keydown", onKey, true);
    }, [deleteConfirmCustomer]);

    const {setPayload} = useMessage();

    const itemsPerPage = 10;

    const [formData, setFormData] = useState(EMPTY_FORM);

    // Debounce search
    useEffect(() => {
        const timer = setTimeout(() => {
            setDebouncedSearch(searchTerm);
        }, 300);
        return () => clearTimeout(timer);
    }, [searchTerm]);

    // Back to page 1 when the search or the sort changes.
    useEffect(() => {
        setCurrentPage(1);
    }, [debouncedSearch, sortBy, sortOrder]);

    // Loads all customers; create/edit/delete call it again to refetch.
    const loadCustomers = useCallback(async () => {
        try {
            setLoading(true);
            setAllCustomers(await fetchAllCustomerPages((page, limit) => fetchCustomers(page, limit)));
        } catch (error) {
            setPayload({type: "error", message: "Failed to load customers"});
            console.error("Error loading customers:", error);
        } finally {
            setLoading(false);
        }
    }, [setPayload]);

    useEffect(() => {
        void loadCustomers();
    }, [loadCustomers]);

    const loadCardContext = useCallback(() => {
        fetchFreelanceDashboard()
            .then((d) => setTotalPaid(Number.isFinite(d?.totalEarnings) ? d.totalEarnings : null))
            .catch(() => setTotalPaid(null));
        fetchAllInvoices(1, 100, "overdue")
            .then((r) => setOverdueIds(new Set(
                (r?.invoices ?? []).map((i) => i.customerId).filter((id): id is string => !!id),
            )))
            .catch(() => setOverdueIds(new Set()));
    }, []);

    useEffect(() => {
        loadCardContext();
    }, [loadCardContext]);

    const handleAddCustomer = async () => {
        if (!formData.name.trim()) {
            setPayload({type: "error", message: "Name is required"});
            return;
        }
        const defaults = customerDefaultsPayload(formData.defaultRate, formData.defaultCurrency, INVOICE_CURRENCIES);
        if (!defaults.ok) {
            setPayload({type: "error", message: defaults.error});
            return;
        }
        // ak-kb2h: default TDS (prefilled on this customer's INR payments).
        const tdsDefaults = customerTdsDefaultsPayload(formData.defaultTdsRate, formData.defaultTdsSection);
        if (!tdsDefaults.ok) {
            setPayload({type: "error", message: tdsDefaults.error});
            return;
        }
        try {
            setLoading(true);
            const result = await createCustomer({
                name: formData.name,
                email: formData.email,
                company: formData.company,
                address: formData.address,
                phone: formData.phone,
                ...defaults.value,
                ...tdsDefaults.value,
                defaultTdsBase: formData.defaultTdsBase,
            });
            resetForm();
            setPayload({type: "success", message: result.message});
            await loadCustomers();
        } catch (error) {
            setPayload({type: "error", message: serverErrorText(error, "Failed to add customer")});
            console.error("Error adding customer:", error);
        } finally {
            setLoading(false);
        }
    };

    const handleEditCustomer = async () => {
        if (!editingCustomer || !formData.name.trim()) {
            setPayload({type: "error", message: "Name is required"});
            return;
        }
        const defaults = customerDefaultsPayload(formData.defaultRate, formData.defaultCurrency, INVOICE_CURRENCIES);
        if (!defaults.ok) {
            setPayload({type: "error", message: defaults.error});
            return;
        }
        // ak-kb2h: default TDS (prefilled on this customer's INR payments).
        const tdsDefaults = customerTdsDefaultsPayload(formData.defaultTdsRate, formData.defaultTdsSection);
        if (!tdsDefaults.ok) {
            setPayload({type: "error", message: tdsDefaults.error});
            return;
        }
        try {
            setLoading(true);
            const result = await updateCustomer(editingCustomer.id, {
                name: formData.name,
                email: formData.email,
                company: formData.company,
                address: formData.address,
                phone: formData.phone,
                ...defaults.value,
                ...changedTdsDefaults(tdsDefaults.value, editingCustomer),
                ...changedTdsBase(formData.defaultTdsBase, editingCustomer),
            });
            resetForm();
            setPayload({type: "success", message: result.message});
            await loadCustomers();
        } catch (error) {
            setPayload({type: "error", message: serverErrorText(error, "Failed to update customer")});
            console.error("Error updating customer:", error);
        } finally {
            setLoading(false);
        }
    };

    // ak-c453: delete flow is a two-step confirm-gate now.
    //   1. openDeleteConfirm(customer) → sets deleteConfirmCustomer,
    //      triggering the Nocturne destructive-variant modal below.
    //   2. confirmDelete() → runs the actual deleteCustomer() API call.
    // The pre-ak-c453 native window.confirm() path is retired.
    const openDeleteConfirm = (customer: Customer) => {
        setDeleteConfirmCustomer(customer);
    };

    const confirmDelete = async () => {
        const customer = deleteConfirmCustomer;
        setDeleteConfirmCustomer(null);
        if (!customer) return;
        try {
            setLoading(true);
            const result = await deleteCustomer(customer.id);
            setPayload({type: "success", message: result.message});
            // Close the drawer if the deleted customer was open there.
            setDetailCustomer((prev) => (prev && prev.id === customer.id ? null : prev));
            await loadCustomers();
        } catch (error) {
            setPayload({type: "error", message: "Failed to delete customer"});
            console.error("Error deleting customer:", error);
        } finally {
            setLoading(false);
        }
    };

    const startEdit = (customer: Customer) => {
        setEditingCustomer(customer);
        setFormData({
            name: customer.name,
            email: customer.email,
            company: customer.company || "",
            address: customer.address,
            phone: customer.phone || "",
            defaultRate: rateText(customer.defaultRate),
            defaultCurrency: customer.defaultCurrency || "",
            defaultTdsRate: rateText(customer.defaultTdsRate),
            defaultTdsSection: customer.defaultTdsSection || "",
            defaultTdsBase: tdsBaseFormValue(customer.defaultTdsBase),
        });
        setDialogMode("edit");
    };

    const openAddDialog = () => {
        setFormData(EMPTY_FORM);
        setEditingCustomer(null);
        setDialogMode("add");
    };

    const resetForm = () => {
        setFormData(EMPTY_FORM);
        setDialogMode(null);
        setEditingCustomer(null);
    };

    // Search and sort run over every customer, then one page is shown.
    const listView = useMemo(
        () => customerListView(allCustomers, {search: debouncedSearch, sortBy, order: sortOrder, page: currentPage, perPage: itemsPerPage}),
        [allCustomers, debouncedSearch, sortBy, sortOrder, currentPage],
    );
    const pageCustomers = listView.rows;
    const page = listView.page;

    // Design: card bar width is relative to the largest share on screen;
    // the leaders (≥ 80% of it) get the full accent.
    const topShare = Math.max(0, ...pageCustomers.map((c) => shareOfPaid(c.totalEarnings, totalPaid) ?? 0));

    const hasActiveFilters = searchTerm !== "" || sortBy !== "name" || sortOrder !== "asc";

    const clearFilters = () => {
        setSearchTerm("");
        setSortBy("name");
        setSortOrder("asc");
    };

    return (
        <div>
            {/* ak-mm8r filter row (design): Search / Sort By / Order + Add customer.
                "Sync Emails" isn't in the design; kept as a ghost button (lead:
                Overseer live-only list L19). */}
            <div className={ownStyles.toolbar}>
                <div className={`field ${ownStyles.fSearch}`}>
                    <label htmlFor="cust-search">Search</label>
                    <input
                        id="cust-search"
                        className="input"
                        type="text"
                        value={searchTerm}
                        onChange={(e) => setSearchTerm(e.target.value)}
                        placeholder="Search by name, email, company…"
                    />
                </div>
                <div className={`field ${ownStyles.fSort}`}>
                    <label htmlFor="cust-sort">Sort By</label>
                    <select id="cust-sort" className="input" value={sortBy} onChange={(e) => setSortBy(e.target.value as typeof sortBy)}>
                        <option value="name">Name</option>
                        <option value="earnings">Total Earnings</option>
                        <option value="lastInvoice">Last Invoice</option>
                    </select>
                </div>
                <div className={`field ${ownStyles.fOrder}`}>
                    <label htmlFor="cust-order">Order</label>
                    <select id="cust-order" className="input" value={sortOrder} onChange={(e) => setSortOrder(e.target.value as SortOrder)}>
                        <option value="asc">Ascending</option>
                        <option value="desc">Descending</option>
                    </select>
                </div>
                {hasActiveFilters && (
                    <button type="button" className={`btn btn-ghost ${ownStyles.btn13}`} onClick={clearFilters}>
                        Clear
                    </button>
                )}
                <button
                    type="button"
                    className={`btn btn-ghost ${ownStyles.btn13}`}
                    onClick={async () => {
                        try {
                            setLoading(true);
                            const result = await batchRelinkEmails();
                            setPayload({type: "success", message: result.message});
                        } catch {
                            setPayload({type: "error", message: "Failed to sync emails"});
                        } finally {
                            setLoading(false);
                        }
                    }}
                    disabled={loading}
                    title="Re-link invoice emails to customers"
                >
                    <i className="ph ph-arrows-clockwise" aria-hidden/>
                    Sync Emails
                </button>
                <button type="button" className={`btn btn-primary ${ownStyles.btn13}`} onClick={openAddDialog} disabled={loading}>
                    <i className="ph ph-plus" aria-hidden/>
                    Add customer
                </button>
            </div>

            {/* Customer Dialog (add/edit) */}
            <CustomerDialog
                open={dialogMode !== null}
                mode={dialogMode || "add"}
                formData={formData}
                onFormChange={setFormData}
                onSubmit={dialogMode === "edit" ? handleEditCustomer : handleAddCustomer}
                onCancel={resetForm}
                loading={loading}
                editingName={editingCustomer?.name}
            />

            {loading && allCustomers.length === 0 ? (
                <div className={ownStyles.empty}>Loading customers…</div>
            ) : pageCustomers.length === 0 ? (
                <div className={ownStyles.empty}>
                    {allCustomers.length === 0 ? "No customers yet. Add your first customer." : "No customers match your search."}
                </div>
            ) : (
                <div className={ownStyles.grid}>
                    {pageCustomers.map((customer) => {
                        const share = shareOfPaid(customer.totalEarnings, totalPaid);
                        const width = share === null || topShare <= 0 ? 0 : (share / topShare) * 100;
                        const overdue = overdueIds.has(customer.id);
                        return (
                            <button
                                type="button"
                                key={customer.id}
                                className={ownStyles.card}
                                onClick={() => setDetailCustomer(customer)}
                                aria-label={`Open details for ${customer.name}`}
                            >
                                <div className={ownStyles.cardTop}>
                                    <span className={ownStyles.mono} aria-hidden>{initials(customer.name)}</span>
                                    <span className={ownStyles.who}>
                                        <span className={ownStyles.name} title={customer.name}>{customer.name}</span>
                                        {SHOW_EMAIL_ON_CARD && (
                                            <span className={ownStyles.email}>{customer.email || "Email not on record"}</span>
                                        )}
                                    </span>
                                    {overdue && <span className={ownStyles.overdue}>OVERDUE</span>}
                                </div>
                                <div className={ownStyles.shareLine}>
                                    <span className={ownStyles.share}>{share === null ? "—" : pctLabel(share)}</span>
                                    <span className={ownStyles.shareLabel}>of paid earnings</span>
                                </div>
                                <div className={ownStyles.track} aria-hidden>
                                    <div
                                        className={share !== null && topShare > 0 && share >= topShare * 0.8 ? ownStyles.fillTop : ownStyles.fill}
                                        style={{width: `${width.toFixed(2)}%`}}
                                    />
                                </div>
                            </button>
                        );
                    })}
                </div>
            )}

            {/* Customer Detail Modal — the explicit PII-reveal surface.
                Edit + Delete moved into the drawer (see CustomerDetailModal). */}
            <CustomerDetailModal
                customer={detailCustomer}
                open={detailCustomer !== null}
                onClose={() => setDetailCustomer(null)}
                onEdit={(c) => {
                    setDetailCustomer(null);
                    startEdit(c);
                }}
                onDelete={(c) => {
                    openDeleteConfirm(c);
                }}
            />

            {/* ak-c453: Nocturne destructive-variant confirm-gate for
                customer delete. Replaces the pre-ak-c453 window.confirm()
                path. Shape matches FE-10 (ak-2o3x) files-vault destructive
                gate: role="alertdialog" + ph-warning kicker + useModalA11y
                focus-trap. The ak-e5w3 sibling bead was flagged to add
                this styling but all primitives were already available
                from FE-7/zl3o/cqfn, so it ships here directly. */}
            {deleteConfirmCustomer && (
                <>
                    <div
                        className={ownStyles.dialogBackdrop}
                        onClick={() => setDeleteConfirmCustomer(null)}
                        role="presentation"
                    />
                    <div
                        ref={deleteDialogRef}
                        className={ownStyles.confirmDialog}
                        role="alertdialog"
                        aria-modal="true"
                        aria-label="Confirm delete customer"
                        tabIndex={-1}
                    >
                        <div className={ownStyles.confirmKicker}>
                            <i className="ph ph-warning" aria-hidden/>
                            <span>Destructive action</span>
                        </div>
                        <div className={ownStyles.confirmTitle}>
                            Delete {deleteConfirmCustomer.name}?
                        </div>
                        <div className={ownStyles.confirmBody}>
                            {/* ak-9k2h: design copy (Freelance.dc.html delCust). True since
                                BE 510b531: invoices are unlinked (customer_id NULL), never
                                deleted; the customer's templates and email links are removed. */}
                            Their invoices stay, but they'll no longer be linked to a customer
                            record or default template. This cannot be undone.
                        </div>
                        <div className={ownStyles.confirmActions}>
                            <button
                                type="button"
                                className="btn btn-secondary"
                                onClick={() => setDeleteConfirmCustomer(null)}
                            >
                                Keep
                            </button>
                            <button
                                type="button"
                                className={ownStyles.confirmYesDestructive}
                                onClick={() => void confirmDelete()}
                            >
                                Confirm delete
                            </button>
                        </div>
                    </div>
                </>
            )}

            {/* Pagination */}
            {listView.matched > itemsPerPage && (
                <div className={ownStyles.paginationStrip}>
                    <button
                        className="btn btn-secondary"
                        onClick={() => setCurrentPage(page - 1)}
                        disabled={page === 1 || loading}
                    >
                        Previous
                    </button>
                    <span className={ownStyles.paginationLabel}>
                        Page {page} of {listView.pageCount} ({listView.matched} {debouncedSearch.trim() ? "matching" : "total"})
                    </span>
                    <button
                        className="btn btn-secondary"
                        onClick={() => setCurrentPage(page + 1)}
                        disabled={page >= listView.pageCount || loading}
                    >
                        Next
                    </button>
                </div>
            )}
        </div>
    );
};

export default CustomerManager;
