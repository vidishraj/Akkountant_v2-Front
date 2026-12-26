import {useState, useEffect, useRef} from 'react';
import {InvoiceData} from '../../utils/interfaces';
import {generateInvoicePDFLocal} from '../../services/freelanceService';
import {useMessage} from '../../contexts/MessageContext';
import styles from './InvoiceForm.module.scss';
import {formatMoney} from '../../utils/currencySymbol';
import {issueCount, type PreviewView} from '../../utils/invoicePreviewState';

interface InvoicePDFPreviewProps {
    /** A saved invoice to show (dashboard). Create passes `view` instead. */
    invoiceData?: InvoiceData | null;
    /** ak-38wg: Create › PDF preview state (see utils/invoicePreviewState). */
    view?: PreviewView;
    /** ak-0und: "Back to editing" in the PDF Controls aside (Create only). */
    onBackToEditing?: () => void;
}

const InvoicePDFPreview = ({invoiceData: savedInvoice, view: viewProp, onBackToEditing}: InvoicePDFPreviewProps) => {
    const view: PreviewView = viewProp ?? (savedInvoice ? {kind: 'preview', invoice: savedInvoice, staleIssues: [], savedIssues: []} : {kind: 'empty'});
    const invoiceData = view.kind === 'preview' ? view.invoice : null;
    // ak-38wg review m6: an out-of-date preview is still a real PDF that could be
    // saved outside the Download button (phone Open PDF, the desktop viewer's own
    // download), carrying superseded totals. While stale, no PDF is made at all.
    const stale = view.kind === 'preview' && view.staleIssues.length > 0;
    const pdfSource = stale ? null : invoiceData;
    const [loading, setLoading] = useState(false);
    const [previewUrl, setPreviewUrl] = useState<string | null>(null);
    const [showFallback, setShowFallback] = useState(false);
    const iframeRef = useRef<HTMLIFrameElement>(null);
    const {setPayload} = useMessage();

    // ak-adlq (mobile S-C3): a blob PDF in an iframe is blank on Android and
    // shows page 1 only on iOS, on any touch device (landscape phones and
    // tablets too, not just <=480px). There, offer Open (the device's own PDF
    // viewer, every page) and Download instead.
    useEffect(() => {
        const coarse = typeof window.matchMedia === 'function' ? window.matchMedia('(pointer: coarse)') : null;
        const check = () => {
            const isMobileDevice = /Android|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(navigator.userAgent);
            setShowFallback(isMobileDevice || !!coarse?.matches);
        };
        check();
        coarse?.addEventListener?.('change', check);
        return () => coarse?.removeEventListener?.('change', check);
    }, []);

    const handleDownloadPDF = async () => {
        if (stale) return;
        if (!invoiceData) {
            setPayload({
                type: 'error',
                message: 'No invoice data available for download'
            });
            return;
        }

        try {
            setLoading(true);
            const blob = await generateInvoicePDFLocal(invoiceData);
            const url = URL.createObjectURL(blob);
            const link = document.createElement('a');
            link.href = url;
            link.download = `${invoiceData.invoiceNumber}.pdf`;
            document.body.appendChild(link);
            link.click();
            document.body.removeChild(link);
            URL.revokeObjectURL(url);

            setPayload({
                type: 'success',
                message: 'Invoice PDF downloaded successfully!'
            });
        } catch (error) {
            setPayload({
                type: 'error',
                message: 'Failed to download PDF.'
            });
            console.error('PDF download error:', error);
        } finally {
            setLoading(false);
        }
    };

    // ak-0und F22: render the preview as soon as there is valid data (the
    // design shows the invoice directly; generation is local via pdf-lib).
    // Old object URLs are revoked so repeated previews don't leak.
    useEffect(() => {
        if (!pdfSource) {
            // A render cut off by going stale leaves no spinner behind.
            setPreviewUrl(null);
            setLoading(false);
            return;
        }
        let live = true;
        let url: string | null = null;
        setLoading(true);
        generateInvoicePDFLocal(pdfSource)
            .then((blob) => {
                if (!live) return;
                url = URL.createObjectURL(blob);
                setPreviewUrl(url);
            })
            .catch((error) => {
                if (!live) return;
                setPayload({type: 'error', message: 'Failed to generate PDF preview.'});
                console.error('PDF preview error:', error);
            })
            .finally(() => {
                if (live) setLoading(false);
            });
        return () => {
            live = false;
            if (url) URL.revokeObjectURL(url);
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [pdfSource]);

    const backButton = onBackToEditing && (
        <button type="button" className={`btn btn-secondary ${styles.btn125}`} onClick={onBackToEditing}>
            <i className="ph ph-pencil-simple" aria-hidden/>
            Back to editing
        </button>
    );

    if (view.kind === 'loading') {
        return (
            <div className={styles.previewEmpty} role="status">
                <i className={`ph ph-file-pdf ${styles.previewEmptyIcon}`} aria-hidden/>
                <span className={styles.panelTitle}>Loading invoice…</span>
            </div>
        );
    }

    if (view.kind === 'issues' || view.kind === 'unavailable') {
        return (
            <div className={styles.previewEmpty}>
                <i className={`ph ph-file-pdf ${styles.previewEmptyIcon}`} aria-hidden/>
                {view.kind === 'issues' ? (
                    <>
                        <span className={styles.panelTitle}>This invoice has {issueCount(view.issues.length)} to fix before it can be previewed</span>
                        <ul className={styles.previewIssues}>
                            {view.issues.map((issue, i) => <li key={i} className={styles.errorItem}>{issue}</li>)}
                        </ul>
                    </>
                ) : (
                    <span className={styles.panelTitle}>This invoice couldn't be loaded</span>
                )}
                {backButton}
            </div>
        );
    }

    if (!invoiceData) {
        return (
            <div className={styles.previewEmpty}>
                <i className={`ph ph-file-pdf ${styles.previewEmptyIcon}`} aria-hidden/>
                <span className={styles.panelTitle}>No invoice to preview yet</span>
                <span className={styles.subLabel}>
                    Fill in the required fields in Invoice details (a customer, project, both parties and every line's description), then come back here.
                </span>
                {backButton}
            </div>
        );
    }

    // ak-ds0q review M2: the shared formatter (one symbol map, per-currency grouping).
    const total = formatMoney(invoiceData.total, invoiceData.currency);
    const staleIssues = view.kind === 'preview' ? view.staleIssues : [];
    const savedIssues = view.kind === 'preview' ? view.savedIssues : [];
    // ak-38wg review m5: an out-of-date preview is the last VALID draft, which
    // can carry superseded amounts, so it can't be downloaded.
    const staleReason = staleIssues.length > 0 ? 'Download is off while the preview is out of date. Fix the issues in Invoice details first.' : undefined;

    return (
        <>
        {staleIssues.length > 0 && (
            <div className={`${styles.errorBox} ${styles.staleBanner}`} role="status">
                <div>
                    <span className={styles.errorTitle}>Preview is out of date: {issueCount(staleIssues.length)}</span>
                    <ul className={styles.previewIssues}>
                        {staleIssues.map((issue, i) => <li key={i} className={styles.errorItem}>{issue}</li>)}
                    </ul>
                </div>
                {backButton}
            </div>
        )}
        <div className={styles.previewLayout}>
            <aside className={styles.pdfControls}>
                <span className={styles.panelTitle}>PDF Controls</span>
                <div className={styles.pdfKv}>
                    <span className={styles.pdfKey}>Invoice</span><span>{invoiceData.invoiceNumber}</span>
                    <span className={styles.pdfKey}>Project</span><span>{invoiceData.projectName || '—'}</span>
                    <span className={styles.pdfKey}>Client</span><span>{invoiceData.to.company || invoiceData.to.name || '—'}</span>
                    <span className={styles.pdfKey}>Total</span><span>{total}</span>
                </div>
                <button type="button" className={`btn btn-primary ${styles.btn125}`} onClick={handleDownloadPDF} disabled={loading || !!staleReason} title={staleReason} aria-describedby={staleReason ? 'pdf-download-off' : undefined}>
                    <i className="ph ph-download-simple" aria-hidden/>
                    {loading ? 'Working…' : 'Download PDF'}
                </button>
                {staleReason && <span id="pdf-download-off" className={styles.subLabel}>{staleReason}</span>}
                {savedIssues.length > 0 && (
                    <span className={styles.subLabel} role="note">
                        This saved invoice has {issueCount(savedIssues.length)} to fix the next time you edit it.
                    </span>
                )}
                {backButton}
                <span className={styles.subLabel}>The downloaded PDF is full A4 quality; use browser zoom to resize the preview.</span>
            </aside>
            <div className={styles.pdfPane}>
                {stale ? (
                    <div className={styles.previewEmpty}>
                        <i className={`ph ph-file-pdf ${styles.previewEmptyIcon}`} aria-hidden/>
                        <span className={styles.subLabel}>No PDF while the preview is out of date. Fix the issues above to see it again.</span>
                    </div>
                ) : previewUrl && !showFallback ? (
                    <iframe
                        ref={iframeRef}
                        src={previewUrl}
                        className={styles.pdfFrame}
                        title="Invoice PDF Preview"
                    />
                ) : showFallback ? (
                    <div className={styles.previewEmpty}>
                        <i className={`ph ph-file-pdf ${styles.previewEmptyIcon}`} aria-hidden/>
                        <span className={styles.subLabel}>
                            {loading && !previewUrl ? 'Rendering…' : 'Open the PDF in your device\'s viewer to see every page.'}
                        </span>
                        {previewUrl && (
                            <a className={`btn btn-primary ${styles.btn125}`} href={previewUrl} target="_blank" rel="noopener noreferrer">
                                <i className="ph ph-arrow-square-out" aria-hidden/>
                                Open PDF
                            </a>
                        )}
                        {/* ak-t2ps: no second download button here; PDF Controls has one. */}
                    </div>
                ) : (
                    <span className={styles.subLabel}>{loading ? 'Rendering preview…' : 'Preview unavailable.'}</span>
                )}
            </div>
        </div>
        </>
    );
};

export default InvoicePDFPreview;
