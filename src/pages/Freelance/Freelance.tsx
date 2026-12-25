import {useCallback, useEffect, useState} from "react";
import {useSearchParams} from "react-router-dom";
import FreelanceDashboard from "../../components/FreelanceDashboard/FreelanceDashboard";
import InvoiceCreator from "../../components/InvoiceCreator/InvoiceCreator";
import InvoiceManager from "../../components/InvoiceManager/InvoiceManager";
import InvoiceSigner from "../../components/InvoiceSigner/InvoiceSigner";
import DocumentSigner from "../../components/DocumentSigner/DocumentSigner";
import InvoiceExporter from "../../components/InvoiceExporter/InvoiceExporter";
import CustomerManager from "../../components/CustomerManager/CustomerManager";
import SellerProfileSettings from "../../components/SellerProfile/SellerProfileSettings";
import AgentChat from "../../components/AgentChat/LazyAgentChat.tsx";
import {FreelanceDashboard as DashboardData, InvoiceData} from "../../utils/interfaces";
import {fetchFreelanceDashboard} from "../../services/freelanceService";
import styles from "./Freelance.module.scss";
import {readStatusCounts} from "../../utils/invoiceCounts";
import {useMainAssistantMutations} from "../../hooks/useMainAssistantMutations.ts";
import {useAppResume} from "../../hooks/useAppResume.ts";
import {freelanceTabParams, readFreelanceTabs, type FreelanceInvoiceSub, type FreelanceTopTab} from "../../utils/tabParams";

/**
 * FE-9 (ak-55ks) shell + ak-zyli Invoices-hub consolidation.
 *
 * Pre-ak-zyli: 7 top-level tabs (Dashboard / Create / Manage / Sign /
 * Sign Doc / Export / Customers). Brief 06 §7 IA restructure asks
 * for the 4 invoice-specific flows to collapse into a single
 * "Invoices" tab with a sub-nav; this file delivers that.
 *
 * Post-ak-zyli top-level IA (4 tabs instead of 7):
 *
 *   Dashboard   → FreelanceDashboard
 *   Invoices    → sub-nav for Create / Manage / Sign / Sign Doc
 *   Export      → InvoiceExporter
 *   Customers   → CustomerManager
 *   Settings    → SellerProfileSettings (ak-mv9b)
 *
 * Deep-link contract (bead ask):
 *   ?tab=invoices&sub=create|manage|signer|docsigner
 * `?sub=` alone implies `?tab=invoices`. Explicit `?tab=` wins when
 * both are present. ak-n18d: the URL is the source of truth (useSearchParams);
 * a tab/sub change pushes, so the phone back button steps back a tab.
 *
 * §23 cross-cutting (self-check): identical posture to ak-55ks — the
 * shell owns no money math, no PII, no charts; it routes state and
 * the sub-nav. Children are unchanged; the handful of
 * `setActiveTab("create" | "manage")` legacy call sites move to
 * `navigate("invoices", <sub>)` to reach the same destination
 * through the new IA.
 *
 * Scope note (ak-zyli): per the bead headline "consolidation" is the
 * primary deliverable + the bead's own "keeps the 4 code paths intact
 * behind one tab" clause, child-component Nocturne rewrites are
 * deferred to per-child follow-up beads flagged in the ak-zyli
 * handoff comment. 3,844 lines of children in a single commit would
 * carry non-trivial regression risk; the IA restructure is both
 * immediately user-visible and safe.
 */

type TopTabType = FreelanceTopTab;
type InvoiceSubType = FreelanceInvoiceSub;

interface TopTabDef {
    key: TopTabType;
    label: string;
    icon: string; // phosphor ph-* class name
}

interface InvoiceSubDef {
    key: InvoiceSubType;
    label: string;
    icon: string;
}

const TOP_TABS: TopTabDef[] = [
    {key: "dashboard", label: "Dashboard", icon: "ph-chart-pie-slice"},
    {key: "invoices", label: "Invoices", icon: "ph-receipt"},
    {key: "export", label: "Export", icon: "ph-download-simple"},
    {key: "customers", label: "Customers", icon: "ph-users-three"},
    // ak-mv9b: the seller profile stamped on every invoice (BE ak-oeb5).
    {key: "settings", label: "Settings", icon: "ph-gear-six"},
];

const INVOICE_SUBS: InvoiceSubDef[] = [
    {key: "create", label: "Create", icon: "ph-note-pencil"},
    {key: "manage", label: "Manage", icon: "ph-list-checks"},
    {key: "signer", label: "Sign invoice", icon: "ph-signature"},
    {key: "docsigner", label: "Sign doc", icon: "ph-file-text"},
];

const Freelance = () => {
    const [searchParams, setSearchParams] = useSearchParams();
    const {top: activeTopTab, sub: invoiceSub} = readFreelanceTabs(searchParams);
    // ak-n18d: one navigation per change (top + sub together); no entry when unchanged.
    const goTo = useCallback((top: TopTabType, sub?: InvoiceSubType) => {
        const next = freelanceTabParams(searchParams, top, sub);
        if (next.toString() !== searchParams.toString()) setSearchParams(next);
    }, [searchParams, setSearchParams]);
    const setActiveTopTab = useCallback((top: TopTabType) => goTo(top), [goTo]);
    const setInvoiceSub = useCallback((sub: InvoiceSubType) => goTo("invoices", sub), [goTo]);

    // ak-nzm7 P2-3 (kept under ak-n18d): an in-app navigation to /freelance
    // while it's open (a tapped notification via PushBridge, a link) doesn't
    // remount the page. The tab is read from the router's search params on
    // every render above, so the new ?tab/?sub is followed with no extra
    // effect, and there's no replaceState left to make the router's URL stale.

    const [editingInvoiceId, setEditingInvoiceId] = useState<string | undefined>(undefined);
    const [duplicatingInvoiceData, setDuplicatingInvoiceData] = useState<InvoiceData | undefined>(undefined);
    const [refreshTrigger, setRefreshTrigger] = useState(0);
    const [initialSubTab, setInitialSubTab] = useState<"creation" | "pdf-preview">("creation");
    // ak-35q5: overdue count for the Invoices tab badge (design). The
    // dashboard reports what it loads; when the page opens on another tab
    // the shell reads it once itself. null = unknown → no badge.
    const [overdueCount, setOverdueCount] = useState<number | null>(null);
    const onDashboardData = useCallback((d: DashboardData | null) => {
        // ak-eke8 (BE ak-iicj): the server's count over every invoice, not
        // the 5 recent ones; unknown (no badge) when the BE doesn't send it.
        setOverdueCount(d ? readStatusCounts(d.invoiceStatusCounts)?.overdue ?? null : null);
    }, []);
    useEffect(() => {
        if (activeTopTab === "dashboard") return;
        let live = true;
        fetchFreelanceDashboard()
            .then((d) => live && onDashboardData(d))
            .catch(() => live && onDashboardData(null));
        return () => {
            live = false;
        };
        // Only on mount / after a mutation; the dashboard reports otherwise.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [refreshTrigger]);

    // ak-zyli: cross-tab navigation helper used by every setActiveTab
    // call site that pre-ak-zyli targeted "create" / "manage" directly.
    // Now those destinations live under the Invoices hub, so the helper
    // sets both top + sub atomically.
    const goToInvoiceSub = useCallback((sub: InvoiceSubType) => goTo("invoices", sub), [goTo]);

    // All handlers preserve their pre-ak-55ks behavior byte-for-byte;
    // only the destination plumbing swaps `setActiveTab("<legacy>")`
    // for the hub-aware `goToInvoiceSub(<sub>)`.
    // ak-35q5: header "New invoice" CTA → a blank Create form.
    const handleNewInvoice = () => {
        setEditingInvoiceId(undefined);
        setDuplicatingInvoiceData(undefined);
        setInitialSubTab("creation");
        goToInvoiceSub("create");
    };

    const handleEditInvoice = (invoiceId: string) => {
        setEditingInvoiceId(invoiceId);
        setDuplicatingInvoiceData(undefined);
        setInitialSubTab("creation");
        goToInvoiceSub("create");
    };

    const handlePreviewInvoice = (invoiceId: string) => {
        setEditingInvoiceId(invoiceId);
        setDuplicatingInvoiceData(undefined);
        setInitialSubTab("pdf-preview");
        goToInvoiceSub("create");
    };

    const handleDuplicateInvoice = (invoice: InvoiceData) => {
        setEditingInvoiceId(undefined);
        setDuplicatingInvoiceData(invoice);
        goToInvoiceSub("create");
    };

    const handleEditComplete = () => {
        setEditingInvoiceId(undefined);
        setDuplicatingInvoiceData(undefined);
        setRefreshTrigger((prev) => prev + 1);
        goToInvoiceSub("manage");
    };

    const handleDuplicateComplete = () => {
        setDuplicatingInvoiceData(undefined);
        setRefreshTrigger((prev) => prev + 1);
        goToInvoiceSub("manage");
    };

    const handleInvoiceUpdated = () => {
        setRefreshTrigger((prev) => prev + 1);
    };

    const handleAgentMutation = useCallback(() => {
        setRefreshTrigger((prev) => prev + 1);
    }, []);
    // ak-sd3k: a write from the app-wide main Assistant refreshes this page too.
    useMainAssistantMutations(handleAgentMutation);
    // ak-84mp: back from a long hide → dashboard / invoices refetch.
    useAppResume(handleAgentMutation);

    // ak-zyli: sub-content renderer for the Invoices hub. Returns one
    // of the 4 consolidated child components by current sub-tab.
    const renderInvoiceSubContent = () => {
        switch (invoiceSub) {
            case "create":
                return (
                    <InvoiceCreator
                        editingInvoiceId={editingInvoiceId}
                        duplicatingInvoiceData={duplicatingInvoiceData}
                        onEditComplete={handleEditComplete}
                        onInvoiceUpdated={handleInvoiceUpdated}
                        onDuplicateComplete={handleDuplicateComplete}
                        initialSubTab={initialSubTab}
                    />
                );
            case "manage":
                return (
                    <InvoiceManager
                        onEditInvoice={handleEditInvoice}
                        onPreviewInvoice={handlePreviewInvoice}
                        onDuplicateInvoice={handleDuplicateInvoice}
                        refreshTrigger={refreshTrigger}
                        onInvoiceUpdated={handleInvoiceUpdated}
                        isActive={activeTopTab === "invoices" && invoiceSub === "manage"}
                    />
                );
            case "signer":
                return <InvoiceSigner/>;
            case "docsigner":
                return <DocumentSigner/>;
            default:
                return null;
        }
    };

    const renderTopTabContent = () => {
        switch (activeTopTab) {
            case "dashboard":
                return (
                    <FreelanceDashboard
                        refreshTrigger={refreshTrigger}
                        isActive={activeTopTab === "dashboard"}
                        onNavigateToManage={() => goToInvoiceSub("manage")}
                        onData={onDashboardData}
                    />
                );
            case "invoices":
                return (
                    <div className={styles.invoicesHub}>
                        <nav
                            className={styles.subTabBar}
                            role="tablist"
                            aria-label="Invoice sections"
                        >
                            {INVOICE_SUBS.map((sub) => (
                                <button
                                    key={sub.key}
                                    type="button"
                                    role="tab"
                                    aria-selected={invoiceSub === sub.key}
                                    className={`${styles.subTab} ${invoiceSub === sub.key ? styles.subTabActive : ""}`}
                                    onClick={() => setInvoiceSub(sub.key)}
                                >
                                    <i className={`ph ${sub.icon}`} aria-hidden/>
                                    <span>{sub.label}</span>
                                </button>
                            ))}
                        </nav>
                        <div className={styles.subContent}>
                            {renderInvoiceSubContent()}
                        </div>
                    </div>
                );
            case "export":
                return <InvoiceExporter/>;
            case "customers":
                return <CustomerManager/>;
            case "settings":
                return <SellerProfileSettings/>;
            default:
                return <FreelanceDashboard/>;
        }
    };

    return (
        <div className={styles.page}>
            {/* ak-8kb3 (cgxj F9): the page's main landmark (the assistant sits outside it). */}
            <main className={styles.shellContent}>
                {/* ak-35q5 (design: Freelance.dc.html header): title +
                    segmented section tabs (Invoices carries the overdue
                    count) + "New invoice" CTA. */}
                {/* ak-8kb3 (cgxj F4): on Create the header CTA repeats the open form; phones drop it. */}
                <div className={`${styles.shellHead} ${activeTopTab === "invoices" && invoiceSub === "create" ? styles.onCreate : ""}`}>
                    <h3 className={styles.shellTitle}>Freelance</h3>
                    <nav className={styles.segTabs} role="tablist" aria-label="Freelance sections">
                        {TOP_TABS.map((tab) => (
                            <button
                                key={tab.key}
                                type="button"
                                role="tab"
                                aria-selected={activeTopTab === tab.key}
                                className={`${styles.segTab} ${activeTopTab === tab.key ? styles.segTabActive : ""}`}
                                onClick={() => setActiveTopTab(tab.key)}
                            >
                                <i className={`ph ${tab.icon}`} aria-hidden/>
                                <span className={styles.segTabLabel}>{tab.label}</span>
                                {tab.key === "invoices" && overdueCount !== null && overdueCount > 0 && (
                                    <span
                                        className={styles.tabBadge}
                                        aria-label={`${overdueCount} overdue`}
                                        title={`${overdueCount} overdue`}
                                    >
                                        {overdueCount}
                                    </span>
                                )}
                            </button>
                        ))}
                    </nav>
                    <span className={styles.shellSpacer}/>
                    <button type="button" className={`btn btn-primary ${styles.newInvoiceBtn}`} onClick={handleNewInvoice}>
                        <i className="ph ph-note-pencil" aria-hidden/>
                        New invoice
                    </button>
                </div>
                {renderTopTabContent()}
            </main>

            <AgentChat agentType="freelance" onMutation={handleAgentMutation}/>
        </div>
    );
};

export default Freelance;
