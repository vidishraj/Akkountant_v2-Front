import React, { useState, useEffect, useRef, useCallback } from 'react';
import {EMAIL_IFRAME_SANDBOX, hardenEmailLinks, withEmailBodyCsp} from "../../utils/emailSandbox.ts";
import {SENTINEL_TAB_STOPS, sentinelTarget} from "../../utils/focusSentinel";
import {isMoneyMasked, MONEY_DIGITS_MASK} from "../WealthDigest/formatters.ts";
import { createPortal } from 'react-dom';
import { Customer, InvoiceData, CustomerEmailLink } from '../../utils/interfaces';
import { fetchAllInvoices, fetchCustomerEmails, unlinkEmailFromCustomer } from '../../services/freelanceService';
import { fetchEmailBody } from '../../services/investmentService';
import useModalA11y from '../../hooks/useModalA11y';
import { useMessage } from '../../contexts/MessageContext';
import EmailLinkModal from './EmailLinkModal';
import { initials, invoiceStatusPill } from '../../utils/freelanceDashboardView';
import styles from './CustomerManager.module.scss';
import { displayMoney } from '../../utils/currencySymbol';
import ScrollFade from "../ScrollFade/ScrollFade.tsx";

interface CustomerDetailModalProps {
    customer: Customer | null;
    open: boolean;
    onClose: () => void;
    // ak-c453: Edit + Delete moved off the list row INTO this drawer.
    // Both callbacks receive the current customer; the parent handles
    // state (start-edit opens the CustomerDialog; delete opens the
    // destructive-variant confirm-gate).
    onEdit?: (customer: Customer) => void;
    onDelete?: (customer: Customer) => void;
}

const CustomerDetailModal: React.FC<CustomerDetailModalProps> = ({ customer, open, onClose, onEdit, onDelete }) => {
    const { setPayload } = useMessage();
    const [invoices, setInvoices] = useState<InvoiceData[]>([]);
    const [loading, setLoading] = useState(false);
    const [totalInvoices, setTotalInvoices] = useState(0);
    const [activeTab, setActiveTab] = useState<'invoices' | 'emails'>('invoices');
    const [emails, setEmails] = useState<CustomerEmailLink[]>([]);
    const [emailsLoading, setEmailsLoading] = useState(false);
    const [unlinking, setUnlinking] = useState<number | null>(null);
    const [showLinkModal, setShowLinkModal] = useState(false);
    const contentRef = useRef<HTMLDivElement>(null);

    // Email viewer state
    const [viewingEmail, setViewingEmail] = useState<CustomerEmailLink | null>(null);
    const [emailBodyHtml, setEmailBodyHtml] = useState<string | null>(null);
    const [emailBodyText, setEmailBodyText] = useState<string | null>(null);
    const [bodyLoading, setBodyLoading] = useState(false);
    const iframeRef = useRef<HTMLIFrameElement>(null);
    const emailViewerRef = useRef<HTMLDivElement>(null);
    // The email viewer has its own Esc (closes just the viewer).
    useEffect(() => {
        if (!viewingEmail) return;
        const onKey = (e: KeyboardEvent) => {
            if (e.key === 'Escape') {
                e.stopImmediatePropagation();
                setViewingEmail(null);
                setEmailBodyHtml(null);
                setEmailBodyText(null);
            }
        };
        document.addEventListener('keydown', onKey, true);
        return () => document.removeEventListener('keydown', onKey, true);
    }, [viewingEmail]);

    // ak-c453: shared modal-a11y hook (FE-7 / ak-6lyp). Focus-on-open to
    // the first focusable inside the drawer, focus-restore on close,
    // Tab-trap within the drawer panel.
    useModalA11y({
        open: open && customer !== null,
        panelRef: contentRef as React.RefObject<HTMLElement>,
        onBack: onClose,
    });
    // ak-38wg #10: the email viewer is its own dialog beside the drawer panel,
    // so the drawer's trap never reached it: focus it on open, trap Tab in it,
    // restore focus to the email row on close; phone Back closes just the viewer.
    useModalA11y({
        open: viewingEmail !== null,
        panelRef: emailViewerRef as React.RefObject<HTMLElement>,
        onBack: () => {
            setViewingEmail(null);
            setEmailBodyHtml(null);
            setEmailBodyText(null);
        },
    });

    // Esc-to-close on the detail drawer. Kept inline per useModalA11y's
    // deliberate "caller defines Esc policy" contract (the email viewer
    // below has its own Esc semantics and shouldn't share this handler).
    useEffect(() => {
        if (!open) return;
        const onKey = (e: KeyboardEvent) => {
            if (e.key !== "Escape") return;
            // ak-adlq (5pas): a dialog stacked on top (the delete-customer
            // confirm) owns Esc; only close when focus is in this panel.
            const active = document.activeElement;
            const panel = contentRef.current;
            if (panel && active && active !== document.body && !panel.contains(active)) return;
            onClose();
        };
        document.addEventListener("keydown", onKey);
        return () => document.removeEventListener("keydown", onKey);
    }, [open, onClose]);

    useEffect(() => {
        if (open && customer) {
            loadInvoices();
            loadEmails();
            setActiveTab('invoices');
        } else {
            setInvoices([]);
            setTotalInvoices(0);
            setEmails([]);
            setViewingEmail(null);
        }
    }, [open, customer]);

    // Auto-resize iframe when HTML body loads
    useEffect(() => {
        const iframe = iframeRef.current;
        if (!iframe || !emailBodyHtml) return;

        const handleLoad = () => {
            try {
                const doc = iframe.contentDocument;
                if (doc?.body) {
                    iframe.style.height = doc.body.scrollHeight + 20 + 'px';
                }
            } catch {
                // cross-origin restriction — ignore
            }
        };

        iframe.addEventListener('load', handleLoad);
        return () => iframe.removeEventListener('load', handleLoad);
    }, [emailBodyHtml]);

    const loadInvoices = async () => {
        if (!customer) return;
        try {
            setLoading(true);
            const result = await fetchAllInvoices(1, 50, undefined, undefined, undefined, undefined, customer.id);
            setInvoices(result.invoices);
            setTotalInvoices(result.total_count);
        } catch (error) {
            console.error('Error loading customer invoices:', error);
            setPayload({type: 'error', message: "Couldn't load this customer's invoices."});
        } finally {
            setLoading(false);
        }
    };

    const loadEmails = async () => {
        if (!customer) return;
        try {
            setEmailsLoading(true);
            const result = await fetchCustomerEmails(customer.id);
            setEmails(result);
        } catch (error) {
            console.error('Error loading customer emails:', error);
            setPayload({type: 'error', message: "Couldn't load this customer's linked emails."});
        } finally {
            setEmailsLoading(false);
        }
    };

    const handleUnlink = async (emailId: number, e: React.MouseEvent) => {
        e.stopPropagation();
        if (!customer) return;
        try {
            setUnlinking(emailId);
            await unlinkEmailFromCustomer(customer.id, emailId);
            setEmails(prev => prev.filter(e => e.email_id !== emailId));
        } catch (error) {
            console.error('Error unlinking email:', error);
            setPayload({type: 'error', message: "Couldn't unlink the email. Try again."});
        } finally {
            setUnlinking(null);
        }
    };

    const handleViewEmail = useCallback(async (link: CustomerEmailLink) => {
        if (!link.email?.gmail_id) return;
        setViewingEmail(link);
        setEmailBodyHtml(null);
        setEmailBodyText(null);
        setBodyLoading(true);
        try {
            const data = await fetchEmailBody(link.email.gmail_id);
            setEmailBodyHtml(data.body_html);
            setEmailBodyText(data.body_text);
        } catch {
            setEmailBodyText('Failed to load email body.');
        } finally {
            setBodyLoading(false);
        }
    }, []);

    const closeEmailViewer = () => {
        setViewingEmail(null);
        setEmailBodyHtml(null);
        setEmailBodyText(null);
    };

    if (!open || !customer) return null;

    const fmtDay = (v: string | null | undefined): string => {
        if (!v) return '—';
        const d = new Date(v);
        return Number.isNaN(d.getTime())
            ? v
            : d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
    };

    // ak-ds0q review M2: the shared formatter (lakh grouping for INR only);
    // ak-glom (M2): the display variant, masked while Hide amounts is on.
    const formatCurrency = (amount: number, currency: string) => displayMoney(amount, currency);

    // ak-mm8r: Nocturne dialog per Freelance.dc.html › dlg cust (720px):
    // header (initials, name, Edit, Delete, close), contact grid, stat tiles,
    // Invoices / Linked emails segment. Behaviour is unchanged.
    return createPortal(
        <div className={`dialog-backdrop ${styles.dlgBackdrop}`} onMouseDown={onClose} role="presentation">
            <div
                className={`dialog ${styles.dlgPanel} ${styles.dlgDetail}`}
                ref={contentRef}
                role="dialog"
                aria-modal="true"
                aria-label={`Customer detail: ${customer.name}`}
                tabIndex={-1}
                onMouseDown={e => e.stopPropagation()}
            >
                <div className={styles.cdHead}>
                    <span className={styles.cdMono} aria-hidden>{initials(customer.name)}</span>
                    <span className={styles.cdName}>
                        {customer.name}
                        {customer.company && <span className={styles.cdCompany}>{customer.company}</span>}
                    </span>
                    {/* ak-c453: Edit + Delete live here, not on the list card. */}
                    {onEdit && (
                        <button type="button" className={`btn btn-ghost ${styles.btn125}`} onClick={() => onEdit(customer)} title="Edit customer">
                            <i className="ph ph-pencil-simple" aria-hidden/>
                            Edit
                        </button>
                    )}
                    {onDelete && (
                        <button type="button" className={`btn btn-ghost ${styles.btn125} ${styles.cdDelete}`} onClick={() => onDelete(customer)} title="Delete customer">
                            <i className="ph ph-trash" aria-hidden/>
                            Delete
                        </button>
                    )}
                    <button type="button" className={`btn btn-icon ${styles.cdClose}`} onClick={onClose} aria-label="Close detail">
                        <i className="ph ph-x" aria-hidden/>
                    </button>
                </div>

                <div className={styles.cdContact}>
                    {([
                        ['Email', customer.email || '—'],
                        ['Phone', customer.phone || '—'],
                        ['Address', customer.address || '—'],
                        ['Since', fmtDay(customer.createdAt)],
                    ] as const).map(([l, v]) => (
                        <div key={l} className={styles.cdKv}>
                            <span className={styles.cdKey}>{l}</span>
                            <span>{v}</span>
                        </div>
                    ))}
                </div>

                <div className={styles.cdStats}>
                    {([
                        ['Total Earnings', `\u20B9${isMoneyMasked() ? MONEY_DIGITS_MASK : customer.totalEarnings.toLocaleString('en-IN', { minimumFractionDigits: 0, maximumFractionDigits: 0 })}`],
                        ['Projects', String(customer.projectCount)],
                        ['Invoices', String(totalInvoices)],
                        ['Last Invoice', fmtDay(customer.lastInvoiceDate)],
                    ] as const).map(([l, v]) => (
                        <div key={l} className={styles.cdStat}>
                            <span className={styles.cdStatValue}>{v}</span>
                            <span className={styles.cdKey}>{l}</span>
                        </div>
                    ))}
                </div>

                <div className={styles.cdTabs} role="tablist" aria-label="Customer sections">
                    {([['invoices', `Invoices (${totalInvoices})`], ['emails', `Linked emails (${emails.length})`]] as const).map(([k, label]) => (
                        <button
                            key={k}
                            type="button"
                            role="tab"
                            aria-selected={activeTab === k}
                            className={`${styles.cdTab} ${activeTab === k ? styles.cdTabActive : ''}`}
                            onClick={() => setActiveTab(k)}
                        >
                            {label}
                        </button>
                    ))}
                </div>

                {activeTab === 'invoices' && (
                    loading ? (
                        <div className={styles.dlgMuted}>Loading invoices…</div>
                    ) : invoices.length === 0 ? (
                        <div className={styles.dlgMuted}>No invoices found for this customer.</div>
                    ) : (
                        <ScrollFade className={styles.cdTableWrap}>
                            <table className={`table ${styles.cdTable}`}>
                                <thead>
                                    <tr>
                                        <th>Invoice #</th>
                                        <th>Project</th>
                                        <th>Date</th>
                                        <th className={styles.right}>Amount</th>
                                        <th>Status</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {invoices.map(inv => {
                                        const pill = invoiceStatusPill(inv.status);
                                        return (
                                            <tr key={inv.invoiceNumber}>
                                                <td>{inv.invoiceNumber}</td>
                                                <td className={styles.cdMutedCell}>{inv.projectName}</td>
                                                <td>{fmtDay(inv.issueDate)}</td>
                                                <td className={styles.right}>{formatCurrency(inv.total, inv.currency)}</td>
                                                <td><span className={`${styles.pill} ${styles[`pill_${pill.tone}`]}`}>{pill.label}</span></td>
                                            </tr>
                                        );
                                    })}
                                </tbody>
                            </table>
                        </ScrollFade>
                    )
                )}

                {activeTab === 'emails' && (
                    <>
                        <div className={styles.cdMailHead}>
                            <span className={styles.cdMailLead}>Emails you've linked to this customer</span>
                            <button type="button" className={`btn btn-secondary ${styles.btn12}`} onClick={() => setShowLinkModal(true)}>
                                <i className="ph ph-link" aria-hidden/>
                                Link email
                            </button>
                        </div>
                        {emailsLoading ? (
                            <div className={styles.dlgMuted}>Loading emails…</div>
                        ) : emails.length === 0 ? (
                            <div className={styles.dlgMuted}>No emails linked to this customer yet.</div>
                        ) : emails.map(link => (
                            <div key={link.id} className={styles.cdMail}>
                                <button
                                    type="button"
                                    className={styles.cdMailOpen}
                                    onClick={() => link.email?.gmail_id && handleViewEmail(link)}
                                    disabled={!link.email?.gmail_id}
                                >
                                    <span className={styles.linkSubject}>{link.email?.subject || '(No subject)'}</span>
                                    <span className={styles.linkMeta}>
                                        {link.email?.sender}
                                        {link.email?.received_date ? ` · ${fmtDay(link.email.received_date)}` : ''}
                                        {link.email?.category ? ` · ${link.email.category.replace(/_/g, ' ')}` : ''}
                                        {link.linked_by ? ` · linked ${link.linked_by}` : ''}
                                    </span>
                                </button>
                                <button
                                    type="button"
                                    className={`btn btn-icon ${styles.cdUnlink}`}
                                    onClick={(e) => handleUnlink(link.email_id, e)}
                                    disabled={unlinking === link.email_id}
                                    title="Unlink email"
                                    aria-label="Unlink email"
                                >
                                    <i className={`ph ${unlinking === link.email_id ? 'ph-circle-notch' : 'ph-link-break'}`} aria-hidden/>
                                </button>
                            </div>
                        ))}
                    </>
                )}
            </div>

            {showLinkModal && (
                <EmailLinkModal
                    customerId={customer.id}
                    open={showLinkModal}
                    onClose={() => setShowLinkModal(false)}
                    onLinked={() => loadEmails()}
                />
            )}

            {viewingEmail && (
                <div
                    className={`dialog-backdrop ${styles.dlgBackdrop}`}
                    onMouseDown={(e) => { e.stopPropagation(); closeEmailViewer(); }}
                    role="presentation"
                >
                    <div
                        ref={emailViewerRef}
                        className={`dialog ${styles.dlgPanel} ${styles.dlgDetail}`}
                        role="dialog"
                        aria-modal="true"
                        aria-label={viewingEmail.email?.subject || 'Email details'}
                        onMouseDown={e => e.stopPropagation()}
                    >
                        <div className={styles.cdHead}>
                            <span className={styles.cdName}>{viewingEmail.email?.subject || 'Email details'}</span>
                            <button type="button" className={`btn btn-icon ${styles.cdClose}`} onClick={closeEmailViewer} aria-label="Close email">
                                <i className="ph ph-x" aria-hidden/>
                            </button>
                        </div>
                        <div className={styles.cdMeta}>
                            <span className={styles.cdKey}>From</span>
                            <span>{viewingEmail.email?.sender || '—'}</span>
                            <span className={styles.cdKey}>Date</span>
                            <span>{fmtDay(viewingEmail.email?.received_date)}</span>
                            {viewingEmail.email?.category && (
                                <>
                                    <span className={styles.cdKey}>Category</span>
                                    <span>{viewingEmail.email.category.replace(/_/g, ' ')}</span>
                                </>
                            )}
                        </div>
                        <div className={styles.cdBody}>
                            {bodyLoading ? (
                                <span className={styles.dlgMuted}>Loading email…</span>
                            ) : emailBodyHtml ? (
                                <iframe
                                    ref={iframeRef}
                                    // ak-36mz CSP: no remote images / pixels / CSS. ak-9i7a: links
                                    // open in a new tab only (no in-frame navigation to trackers).
                                    srcDoc={withEmailBodyCsp(emailBodyHtml)}
                                    className={styles.emailIframe}
                                    sandbox={EMAIL_IFRAME_SANDBOX}
                                    onLoad={(e) => {
                                        hardenEmailLinks(e.currentTarget);
                                        // Keys inside the body don't reach the page's Esc
                                        // handler either; the frame is same-origin (no
                                        // scripts), so listen on its document. Each load is
                                        // a new document, so this never stacks.
                                        e.currentTarget.contentDocument?.addEventListener('keydown', (ev) => {
                                            if (ev.key !== 'Escape') return;
                                            ev.preventDefault();
                                            setViewingEmail(null);
                                            setEmailBodyHtml(null);
                                            setEmailBodyText(null);
                                        });
                                    }}
                                    title="Email content"
                                />
                            ) : emailBodyText ? (
                                <pre className={styles.emailTextPre}>{emailBodyText}</pre>
                            ) : (
                                <span className={styles.dlgMuted}>No email content available.</span>
                            )}
                        </div>
                        <span className={styles.dlgMuted}>Email content loads when opened — never cached.</span>
                        {/* ak-38wg #10 review m1: key events inside the email-body
                            iframe never reach this panel, so the Tab trap can't see a
                            Tab from there. Focus leaving the iframe lands here and is
                            sent to the first control (Close). m1b: a Shift+Tab wrap from
                            Close also lands here and continues back to the iframe. */}
                        <span
                            tabIndex={0}
                            className={styles.focusSentinel}
                            onFocus={(e) => {
                                const panel = emailViewerRef.current;
                                if (!panel) return;
                                const stops = Array.from(panel.querySelectorAll<HTMLElement>(SENTINEL_TAB_STOPS))
                                    .filter((el) => el !== e.currentTarget);
                                sentinelTarget(e.relatedTarget, stops)?.focus();
                            }}
                        />
                    </div>
                </div>
            )}
        </div>,
        document.body
    );
};

export default CustomerDetailModal;
