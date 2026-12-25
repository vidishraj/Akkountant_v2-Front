import { useState, useEffect } from 'react';
import { InvoiceData } from '../../utils/interfaces';
import { fetchInvoiceById } from '../../services/freelanceService';
import InvoiceFormTab from './InvoiceFormTab';
import InvoicePDFPreview from './InvoicePDFPreview';
import ownStyles from './InvoiceForm.module.scss';

type InvoiceSubTab = 'creation' | 'pdf-preview';

interface InvoiceCreatorProps {
    editingInvoiceId?: string;
    duplicatingInvoiceData?: InvoiceData;
    onEditComplete?: () => void;
    onInvoiceUpdated?: () => void;
    onDuplicateComplete?: () => void;
    initialSubTab?: InvoiceSubTab;
}

const InvoiceCreator = ({ editingInvoiceId, duplicatingInvoiceData, onEditComplete, onInvoiceUpdated, onDuplicateComplete, initialSubTab }: InvoiceCreatorProps) => {
    const [activeSubTab, setActiveSubTab] = useState<InvoiceSubTab>(initialSubTab || 'creation');

    // ak-t2ps (ak-yr1w #9): while the form (and its phone sticky Save bar) is
    // on screen, toasts sit above the bar instead of covering Preview/Save.
    // NotificationBanner.module.scss reads the class (phones only).
    useEffect(() => {
        if (activeSubTab !== 'creation') return;
        document.body.classList.add('invoice-sticky-save');
        return () => document.body.classList.remove('invoice-sticky-save');
    }, [activeSubTab]);

    useEffect(() => {
        if (initialSubTab) setActiveSubTab(initialSubTab);
    }, [initialSubTab]);
    const [invoiceData, setInvoiceData] = useState<InvoiceData | null>(null);

    // Load invoice data directly when navigating to pdf-preview with an editingInvoiceId
    // (InvoiceFormTab won't be rendered on this sub-tab to load it)
    useEffect(() => {
        if (activeSubTab === 'pdf-preview' && editingInvoiceId) {
            fetchInvoiceById(editingInvoiceId)
                .then(data => setInvoiceData(data))
                .catch(err => console.error('Failed to load invoice for preview:', err));
        }
    }, [activeSubTab, editingInvoiceId]);

    const handleInvoiceDataChange = (data: InvoiceData | null) => {
        setInvoiceData(data);
    };

    // ak-0und F11 (design: Create › Invoice details / PDF preview segment).
    // The form stays MOUNTED in preview mode (hidden), so switching modes no
    // longer throws away unsaved input (it used to unmount and reset).
    const modes = [
        { key: 'creation' as InvoiceSubTab, label: 'Invoice details', icon: 'ph-pencil-simple' },
        { key: 'pdf-preview' as InvoiceSubTab, label: 'PDF preview', icon: 'ph-file-pdf' },
    ];
    const modeSwitch = (
        <div className={ownStyles.modes} role="tablist" aria-label="Invoice view">
            {modes.map(m => (
                <button
                    key={m.key}
                    type="button"
                    role="tab"
                    aria-selected={activeSubTab === m.key}
                    className={`${ownStyles.mode} ${activeSubTab === m.key ? ownStyles.modeActive : ''}`}
                    onClick={() => setActiveSubTab(m.key)}
                    data-tab={m.key}
                >
                    <i className={`ph ${m.icon}`} aria-hidden/>
                    {m.label}
                </button>
            ))}
        </div>
    );

    return (
        <div className={ownStyles.creator}>
            <div hidden={activeSubTab !== 'creation'}>
                <InvoiceFormTab
                    onInvoiceDataChange={handleInvoiceDataChange}
                    invoiceData={invoiceData}
                    editingInvoiceId={editingInvoiceId}
                    duplicatingInvoiceData={duplicatingInvoiceData}
                    onEditComplete={onEditComplete}
                    onInvoiceUpdated={onInvoiceUpdated}
                    onDuplicateComplete={onDuplicateComplete}
                    modeSwitch={modeSwitch}
                    onPreview={() => setActiveSubTab('pdf-preview')}
                />
            </div>
            {activeSubTab === 'pdf-preview' && (
                <>
                    <div className={ownStyles.previewBar}>{modeSwitch}</div>
                    <InvoicePDFPreview invoiceData={invoiceData} onBackToEditing={() => setActiveSubTab('creation')} />
                </>
            )}
        </div>
    );
};

export default InvoiceCreator;
