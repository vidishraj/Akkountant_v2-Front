import { useState, useEffect, useReducer, useRef } from 'react';
import { InvoiceData } from '../../utils/interfaces';
import InvoiceFormTab from './InvoiceFormTab';
import InvoicePDFPreview from './InvoicePDFPreview';
import ownStyles from './InvoiceForm.module.scss';
import { initialPreviewState, previewReducer, previewView, type DraftUpdate } from '../../utils/invoicePreviewState';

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
    const [activeSubTab, setActiveSubTabRaw] = useState<InvoiceSubTab>(initialSubTab || 'creation');
    // ak-38wg (review m3/m4): the preview keeps the last valid draft; an
    // invoice opened from the list's Preview shows the saved copy as loaded.
    const [preview, dispatchPreview] = useReducer(previewReducer, initialPreviewState(!!editingInvoiceId, initialSubTab === 'pdf-preview'));
    // A new source (another invoice, a duplicate, a blank form) starts over.
    // Reset while rendering, so it lands before the form's load effect hands up.
    const [source, setSource] = useState({editingInvoiceId, duplicatingInvoiceData});
    if (source.editingInvoiceId !== editingInvoiceId || source.duplicatingInvoiceData !== duplicatingInvoiceData) {
        setSource({editingInvoiceId, duplicatingInvoiceData});
        dispatchPreview({type: 'reset', editing: !!editingInvoiceId, fromPreview: initialSubTab === 'pdf-preview'});
    }
    const setActiveSubTab = (tab: InvoiceSubTab) => {
        if (tab === 'creation') dispatchPreview({type: 'formOpened'});
        setActiveSubTabRaw(tab);
    };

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

    // ak-38wg: the preview shows ONLY what the form hands up. The form stays
    // mounted (hidden) on the preview tab and loads an edited invoice itself
    // (failures toast there), so the old refetch here was redundant, and it
    // replaced the unsaved edits with the saved copy (or raced the form's load).

    const handleInvoiceDataChange = (_data: InvoiceData | null, update?: DraftUpdate) => {
        if (update) dispatchPreview({type: 'draft', update});
    };
    // The form's load reports through the callback of the render that started
    // it, so the current id is read from a ref: a load for an invoice we've
    // since moved off is ignored.
    const editingIdRef = useRef(editingInvoiceId);
    editingIdRef.current = editingInvoiceId;
    const handleEditLoad = (invoiceId: string, update: DraftUpdate | null) => {
        if (invoiceId === editingIdRef.current) dispatchPreview({type: 'loaded', update});
    };
    const view = previewView(preview, !editingInvoiceId && !duplicatingInvoiceData);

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
                    invoiceData={preview.snapshot}
                    onEditLoad={handleEditLoad}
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
                    <InvoicePDFPreview view={view} onBackToEditing={() => setActiveSubTab('creation')} />
                </>
            )}
        </div>
    );
};

export default InvoiceCreator;
