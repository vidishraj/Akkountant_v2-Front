import { useState, useCallback, useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import useModalA11y from '../../hooks/useModalA11y';
import { ProcessedEmail } from '../../utils/interfaces';
import { searchProcessedEmails, linkEmailToCustomer } from '../../services/freelanceService';
import styles from './CustomerManager.module.scss';

interface EmailLinkModalProps {
    customerId: string;
    open: boolean;
    onClose: () => void;
    onLinked: () => void;
}

const EmailLinkModal: React.FC<EmailLinkModalProps> = ({ customerId, open, onClose, onLinked }) => {
    const [query, setQuery] = useState('');
    const [results, setResults] = useState<ProcessedEmail[]>([]);
    const [loading, setLoading] = useState(false);
    const [linking, setLinking] = useState<number | null>(null);
    const [error, setError] = useState('');
    const panelRef = useRef<HTMLDivElement>(null);
    const searchRef = useRef<HTMLInputElement>(null);
    useModalA11y({
        open,
        panelRef: panelRef as React.RefObject<HTMLElement>,
        firstFocusableRef: searchRef as React.RefObject<HTMLElement>,
        onBack: onClose,
    });
    useEffect(() => {
        if (!open) return;
        const onKey = (e: KeyboardEvent) => {
            if (e.key === 'Escape') onClose();
        };
        document.addEventListener('keydown', onKey);
        return () => document.removeEventListener('keydown', onKey);
    }, [open, onClose]);
    const debounceRef = useRef<ReturnType<typeof setTimeout>>();

    const handleSearch = useCallback((searchQuery: string) => {
        setQuery(searchQuery);
        setError('');

        if (debounceRef.current) clearTimeout(debounceRef.current);

        if (searchQuery.length < 2) {
            setResults([]);
            return;
        }

        debounceRef.current = setTimeout(async () => {
            try {
                setLoading(true);
                const emails = await searchProcessedEmails(searchQuery);
                setResults(emails);
            } catch {
                setError('Failed to search emails');
            } finally {
                setLoading(false);
            }
        }, 400);
    }, []);

    const handleLink = async (emailId: number) => {
        try {
            setLinking(emailId);
            setError('');
            await linkEmailToCustomer(customerId, emailId);
            // Remove from results
            setResults(prev => prev.filter(e => e.id !== emailId));
            onLinked();
        } catch (err: unknown) {
            const message = err instanceof Error ? err.message : 'Failed to link email';
            setError(message);
        } finally {
            setLinking(null);
        }
    };

    if (!open) return null;

    // ak-mm8r: Nocturne dialog per Freelance.dc.html › dlg link.
    return createPortal(
        <div className={`dialog-backdrop ${styles.dlgBackdrop}`} onMouseDown={onClose} role="presentation">
            <div
                ref={panelRef}
                className={`dialog ${styles.dlgPanel} ${styles.dlgLink}`}
                role="dialog"
                aria-modal="true"
                aria-label="Link email to customer"
                onMouseDown={e => e.stopPropagation()}
            >
                <span className={styles.dlgTitle}>Link Email to Customer</span>
                <input
                    ref={searchRef}
                    className="input"
                    type="text"
                    aria-label="Search emails"
                    placeholder="Search by subject or sender..."
                    value={query}
                    onChange={e => handleSearch(e.target.value)}
                />

                {error && <div className={styles.dlgError} role="alert">{error}</div>}
                {loading && <div className={styles.dlgMuted}>Searching…</div>}

                {!loading && results.map(email => (
                    <div key={email.id} className={styles.linkRow}>
                        <span className={styles.linkInfo}>
                            <span className={styles.linkSubject}>{email.subject || '(No subject)'}</span>
                            <span className={styles.linkMeta}>
                                {email.sender}
                                {email.received_date ? ` · ${new Date(email.received_date).toLocaleDateString('en-IN', {day: 'numeric', month: 'short', year: 'numeric'})}` : ''}
                            </span>
                        </span>
                        <button
                            type="button"
                            className={`btn btn-secondary ${styles.btn12}`}
                            onClick={() => handleLink(email.id)}
                            disabled={linking === email.id}
                        >
                            {linking === email.id ? 'Linking…' : 'Link'}
                        </button>
                    </div>
                ))}

                {!loading && query.length >= 2 && results.length === 0 && (
                    <div className={styles.dlgMuted}>No emails found matching "{query}"</div>
                )}

                <div className={styles.dlgActions}>
                    <button type="button" className="btn btn-secondary" onClick={onClose}>Close</button>
                </div>
            </div>
        </div>,
        document.body,
    );
};

export default EmailLinkModal;
