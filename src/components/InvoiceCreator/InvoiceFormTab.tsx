import React, {useEffect, useRef, useState, useCallback} from 'react';
import {InvoiceData, InvoiceTemplate, CustomField, InvoiceItem, Customer, PaymentBreakdown} from '../../utils/interfaces';
import useModalA11y from '../../hooks/useModalA11y';
import {
    createInvoice,
    updateInvoice,
    fetchAllInvoices,
    fetchInvoiceById,
    fetchInvoiceTemplates,
    fetchSellerProfile,
    saveInvoiceTemplate,
    updateInvoiceTemplate,
    deleteInvoiceTemplate,
} from '../../services/freelanceService';
import {useMessage} from '../../contexts/MessageContext';
import {useUser} from '../../contexts/GlobalContext';
import CustomerDropdown from './CustomerDropdown';
import TemplateDropdown from './TemplateDropdown';
import {fillFromLastInvoice, latestInvoice, recalcInvoice} from '../../utils/invoiceFill';
import {breakdownAmount, breakdownFromRows, invalidRowIds, newBreakdownRow, rowsFromBreakdown, type BreakdownRow} from '../../utils/paymentBreakdown';
import formStyles from './InvoiceForm.module.scss';
import {INVOICE_CURRENCIES, currencyOptionLabel, formatMoney} from '../../utils/currencySymbol';
import {invoiceSaveErrorText} from '../../utils/invoicePayload';
import {blankPayment, draftFromTemplate, templateBody} from '../../utils/invoiceTemplate';
import {istDayKey} from '../../utils/istDate';
import {
    MAX_CUSTOM_FIELDS,
    applySellerProfile,
    userCustomFieldCount,
    validateReservedCustomFields,
    type SellerProfile,
} from '../../utils/sellerProfile';
import type {DraftUpdate} from '../../utils/invoicePreviewState';

interface InvoiceFormTabProps {
    /** The draft when valid (else null), plus the draft and its errors (ak-38wg preview). */
    onInvoiceDataChange: (data: InvoiceData | null, update?: DraftUpdate) => void;
    /** ak-38wg: an edited invoice finished loading (null: the load failed). */
    onEditLoad?: (invoiceId: string, update: DraftUpdate | null) => void;
    invoiceData: InvoiceData | null;
    editingInvoiceId?: string;
    duplicatingInvoiceData?: InvoiceData;
    onEditComplete?: () => void;
    onInvoiceUpdated?: (invoiceId?: string) => void;
    onDuplicateComplete?: () => void;
    /** ak-0und: the Invoice details / PDF preview switch, shown in the top bar. */
    modeSwitch?: React.ReactNode;
    /** ak-0und: summary-rail "Preview PDF". */
    onPreview?: () => void;
}

const generateInvoiceNumber = () => {
    const date = new Date();
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const random = Math.floor(Math.random() * 1000).toString().padStart(3, '0');
    return `INV-${year}${month}-${random}`;
};

const getDefaultFormData = (): InvoiceData => ({
    invoiceNumber: generateInvoiceNumber(),
    projectName: '',
    issueDate: istDayKey(),
    dueDate: '',
    customerId: '',
    currency: 'USD',
    from: {name: '', email: '', address: '', phone: ''},
    to: {name: '', email: '', address: '', company: ''},
    customFields: [],
    hiddenCoreFields: {},
    items: [{description: '', quantity: 1, rate: 0, amount: 0}],
    subtotal: 0,
    tax: {rate: 0, amount: 0},
    total: 0,
    notes: '',
    terms: '',
    status: 'draft',
    payment: {paymentMethod: '', amountReceived: 0, breakdown: {}, paymentDate: '', notes: ''}
});

const InvoiceFormTab = ({
    onInvoiceDataChange,
    editingInvoiceId,
    duplicatingInvoiceData,
    onEditComplete,
    onInvoiceUpdated,
    onDuplicateComplete,
    modeSwitch,
    onPreview,
    onEditLoad,
}: InvoiceFormTabProps) => {
    // ak-0und F13: validation box only after a save attempt (not on a pristine form).
    const [showErrors, setShowErrors] = useState(false);
    const [filling, setFilling] = useState(false);
    const [formData, setFormData] = useState<InvoiceData>(getDefaultFormData());
    const [errors, setErrors] = useState<string[]>([]);
    const [loading, setLoading] = useState(false);
    const [templates, setTemplates] = useState<InvoiceTemplate[]>([]);
    const [selectedTemplate, setSelectedTemplate] = useState('');
    const [templateName, setTemplateName] = useState('');
    const [showSaveTemplate, setShowSaveTemplate] = useState(false);
    const [selectedCustomerForTemplate, setSelectedCustomerForTemplate] = useState('');
    const [isCustomerTemplate, setIsCustomerTemplate] = useState(false);
    const [isEditMode, setIsEditMode] = useState(false);
    // ak-9k2h: an invoice whose customer was deleted keeps customerId null
    // (BE unlinks, never deletes). Editing it must not force a re-link, so
    // the customer rule is waived for that invoice. A ref, because
    // updateFormData validates synchronously right after the load.
    const unlinkedEditRef = useRef(false);
    // ak-mv9b (BE ak-oeb5): the seller profile. undefined = not loaded yet,
    // null = none saved. Once one exists the server stamps the From block and
    // the GSTIN/PAN/bank custom fields, so the form shows them read-only. A
    // ref too, because updateFormData normalises synchronously.
    const [sellerProfile, setSellerProfile] = useState<SellerProfile | null | undefined>(undefined);
    const sellerProfileRef = useRef<SellerProfile | null | undefined>(undefined);
    // ak-38wg: the breakdown editor works on rows with stable ids (see
    // utils/paymentBreakdown); formData keeps the label → amount record.
    const [breakdownRows, setBreakdownRows] = useState<BreakdownRow[]>([]);
    const breakdownIssuesRef = useRef<string[]>([]);
    // The record object the rows editor last wrote. Any other breakdown
    // reaching updateFormData (load for edit, template, reset, fill) is
    // external: the rows and their issues are reset before validating.
    const ownBreakdownRef = useRef<PaymentBreakdown | undefined>(undefined);
    // The last invoice handed to updateFormData, set synchronously. Effects read
    // this, not the render's formData, which can be older (e.g. the Edit load
    // landing between a render and its effect).
    const latestFormRef = useRef<InvoiceData>(formData);
    // ak-38wg: the invoice the form is editing now (undefined = new/duplicate).
    // An Edit load whose id no longer matches is dropped, so a slow response for
    // A can't fill the form while B (or a new invoice) is open and then be saved
    // over B (or created as a copy of A).
    const currentEditIdRef = useRef<string | undefined>(editingInvoiceId);
    const [showTemplateActions, setShowTemplateActions] = useState(false);
    const [editingTemplate, setEditingTemplate] = useState<InvoiceTemplate | null>(null);
    const [editTemplateName, setEditTemplateName] = useState('');
    const [saveAsDefault, setSaveAsDefault] = useState(false);
    // ak-73nc: destructive-gate state for template delete.
    const [deleteTemplateConfirm, setDeleteTemplateConfirm] = useState<InvoiceTemplate | null>(null);
    const deleteTemplateDialogRef = useRef<HTMLDivElement>(null);
    useModalA11y({
        open: deleteTemplateConfirm !== null,
        panelRef: deleteTemplateDialogRef as React.RefObject<HTMLElement>,
        onBack: () => setDeleteTemplateConfirm(null),
    });
    // Inline Esc per useModalA11y's caller-defined-policy.
    useEffect(() => {
        if (!deleteTemplateConfirm) return;
        const onKey = (e: KeyboardEvent) => {
            if (e.key === 'Escape') setDeleteTemplateConfirm(null);
        };
        document.addEventListener('keydown', onKey);
        return () => document.removeEventListener('keydown', onKey);
    }, [deleteTemplateConfirm]);
    const {setPayload} = useMessage();
    const {setInvoiceJsonDraft} = useUser();

    useEffect(() => {
        unlinkedEditRef.current = false;
        currentEditIdRef.current = editingInvoiceId;
        if (editingInvoiceId) {
            loadInvoiceForEdit(editingInvoiceId);
            setIsEditMode(true);
        } else if (duplicatingInvoiceData) {
            const duplicated = {
                ...duplicatingInvoiceData,
                invoiceNumber: generateInvoiceNumber(),
                issueDate: istDayKey(),
                status: 'draft' as const,
                payment: blankPayment()
            };
            updateFormData(duplicated);
            setIsEditMode(false);
        } else {
            updateFormData(getDefaultFormData());
        }
        loadTemplates();
    }, [editingInvoiceId, duplicatingInvoiceData]);

    useEffect(() => {
        let live = true;
        fetchSellerProfile()
            .then((p) => {
                if (!live) return;
                sellerProfileRef.current = p;
                setSellerProfile(p);
            })
            .catch(() => {
                // Unknown (stays undefined): the form is left as typed; the
                // server still stamps from a saved profile on save.
            });
        return () => {
            live = false;
        };
    }, []);

    // ak-mv9b: when the profile arrives, re-show the current invoice with it.
    // ak-38wg: the latest invoice, never this render's formData; that could be
    // the blank pre-load form and would wipe an invoice opened with Edit.
    useEffect(() => {
        if (sellerProfile === undefined) return;
        updateFormData(latestFormRef.current);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [sellerProfile]);

    const loadTemplates = async () => {
        try {
            const data = await fetchInvoiceTemplates();
            setTemplates(data);
        } catch {
            setPayload({type: 'error', message: 'Failed to load invoice templates'});
        }
    };

    /**
     * DISPLAY-ONLY money math (Arc A / ak-lvu FE-1). Runs on every field
     * change so the user sees an immediate preview of subtotal, tax, and
     * total while typing. The values it produces are NOT trusted for
     * persistence — `freelanceService.createInvoice/updateInvoice` strip
     * them before send and the server returns authoritative 2dp
     * recomputes that overwrite these preview values.
     *
     * The preview PDF prints these, so recalcInvoice (utils/invoiceFill,
     * checked there) uses the backend's exact 2dp rule, not raw floats.
     */
    const recalculate = useCallback((data: InvoiceData): InvoiceData => recalcInvoice(data), []);

    const validate = useCallback((data: InvoiceData): string[] => {
        const errs: string[] = [];
        if (!data.invoiceNumber) errs.push('Invoice number is required');
        if (!data.projectName) errs.push('Project name is required');
        if (!data.from?.name) errs.push('Sender name is required');
        if (!data.to?.name) errs.push('Recipient name is required');
        if (!data.currency) errs.push('Currency is required');
        if (!data.customerId && !unlinkedEditRef.current) errs.push('Select a customer');

        if (!data.items || data.items.length === 0) {
            errs.push('Add at least one line item with a description');
        } else {
            data.items.forEach((item, i) => {
                if (!item.description) errs.push(`Item ${i + 1}: description is required`);
            });
        }

        if (data.status === 'paid') {
            if (!data.payment?.paymentMethod) errs.push('Payment method is required for paid invoices');
            if (!data.payment?.amountReceived || data.payment.amountReceived <= 0)
                errs.push('Amount received must be > 0 for paid invoices');
        }

        errs.push(...breakdownIssuesRef.current);

        if (data.customFields) {
            // ak-mv9b: profile-stamped (reserved) fields don't count toward the cap.
            if (userCustomFieldCount(data.customFields) > MAX_CUSTOM_FIELDS) errs.push(`Max ${MAX_CUSTOM_FIELDS} custom fields allowed`);
            errs.push(...validateReservedCustomFields(data.customFields, sellerProfileRef.current));
            data.customFields.forEach((f, i) => {
                if (!f.key) errs.push(`Custom field ${i + 1}: key is required`);
                if (f.key && f.key.length > 50) errs.push(`Custom field ${i + 1}: key max 50 chars`);
                if (f.value && f.value.length > 200) errs.push(`Custom field ${i + 1}: value max 200 chars`);
            });
        }

        return errs;
    }, []);

    const updateFormData = useCallback((data: InvoiceData): DraftUpdate => {
        const incoming = data.payment?.breakdown;
        if (incoming !== ownBreakdownRef.current) {
            ownBreakdownRef.current = incoming;
            breakdownIssuesRef.current = [];
            setBreakdownRows(rowsFromBreakdown(incoming));
        }
        // ak-mv9b: show the invoice as the server will save it (profile-stamped).
        const recalculated = recalculate(applySellerProfile(data, sellerProfileRef.current));
        latestFormRef.current = recalculated;
        setFormData(recalculated);
        const validationErrors = validate(recalculated);
        setErrors(validationErrors);

        const update: DraftUpdate = {valid: validationErrors.length === 0 ? recalculated : null, draft: recalculated, errors: validationErrors};
        if (update.valid) {
            onInvoiceDataChange(recalculated, update);
            setInvoiceJsonDraft(JSON.stringify(recalculated, null, 2));
        } else {
            onInvoiceDataChange(null, update);
        }
        return update;
    }, [recalculate, validate, onInvoiceDataChange, setInvoiceJsonDraft]);

    const updateField = (path: string, value: any) => {
        const next = {...formData};
        const parts = path.split('.');
        let obj: any = next;
        for (let i = 0; i < parts.length - 1; i++) {
            if (obj[parts[i]] === undefined || obj[parts[i]] === null) obj[parts[i]] = {};
            obj[parts[i]] = {...obj[parts[i]]};
            obj = obj[parts[i]];
        }
        obj[parts[parts.length - 1]] = value;
        updateFormData(next);
    };

    const toggleHiddenCoreField = (field: string) => {
        setFormData(prev => {
            const next = {...prev};
            const hidden = {...(next.hiddenCoreFields || {})};
            if (hidden[field]) {
                delete hidden[field];
            } else {
                hidden[field] = true;
            }
            next.hiddenCoreFields = hidden;
            updateFormData(next);
            return next;
        });
    };

    // Line items
    const addItem = () => {
        setFormData(prev => {
            const next = {...prev, items: [...prev.items, {description: '', quantity: 1, rate: 0, amount: 0}]};
            updateFormData(next);
            return next;
        });
    };

    const removeItem = (index: number) => {
        if (formData.items.length <= 1) return;
        setFormData(prev => {
            const next = {...prev, items: prev.items.filter((_, i) => i !== index)};
            updateFormData(next);
            return next;
        });
    };

    const updateItem = (index: number, field: keyof InvoiceItem, value: string | number) => {
        setFormData(prev => {
            const items = [...prev.items];
            items[index] = {...items[index], [field]: value};
            const next = {...prev, items};
            updateFormData(next);
            return next;
        });
    };

    // Custom fields
    const addCustomField = () => {
        if (userCustomFieldCount(formData.customFields) >= MAX_CUSTOM_FIELDS) return;
        setFormData(prev => {
            const next = {...prev, customFields: [...(prev.customFields || []), {key: '', value: '', hidden: false}]};
            updateFormData(next);
            return next;
        });
    };

    const removeCustomField = (index: number) => {
        setFormData(prev => {
            const fields = [...(prev.customFields || [])];
            fields.splice(index, 1);
            const next = {...prev, customFields: fields};
            updateFormData(next);
            return next;
        });
    };

    const updateCustomField = (index: number, field: keyof CustomField, value: string | boolean) => {
        setFormData(prev => {
            const fields = [...(prev.customFields || [])];
            fields[index] = {...fields[index], [field]: value};
            const next = {...prev, customFields: fields};
            updateFormData(next);
            return next;
        });
    };

    // Payment breakdown (ak-38wg: rows with stable ids; the record is derived).
    // A breakdown from outside replaces the rows in updateFormData (above).
    const applyBreakdownRows = (rows: BreakdownRow[]) => {
        const {breakdown, issues} = breakdownFromRows(rows);
        breakdownIssuesRef.current = issues;
        ownBreakdownRef.current = breakdown;
        setBreakdownRows(rows);
        setFormData(prev => {
            const next = {...prev, payment: {...(prev.payment || {paymentMethod: '', amountReceived: 0, breakdown: {}}), breakdown}};
            updateFormData(next);
            return next;
        });
    };
    const addBreakdownEntry = () => applyBreakdownRows([...breakdownRows, newBreakdownRow(breakdownRows)]);
    const removeBreakdownEntry = (id: string) => applyBreakdownRows(breakdownRows.filter(r => r.id !== id));
    const updateBreakdownEntry = (id: string, patch: Partial<Pick<BreakdownRow, 'label' | 'amount'>>) =>
        applyBreakdownRows(breakdownRows.map(r => (r.id === id ? {...r, ...patch} : r)));
    const invalidBreakdownIds = invalidRowIds(breakdownRows);

    // Customer selection
    const handleCustomerSelection = (customerId: string, customer?: Customer) => {
        if (!customerId) {
            updateField('customerId', '');
            return;
        }

        setFormData(prev => {
            const next = {
                ...prev,
                customerId,
                to: {
                    name: customer?.name || prev.to.name,
                    email: customer?.email || prev.to.email,
                    address: customer?.address || prev.to.address,
                    company: customer?.company || prev.to.company
                }
            };

            // Auto-load customer default template if available
            if (customer?.defaultTemplate) {
                // ak-texp: draftFromTemplate drops any payment/status/dates a
                // stored template may still hold, and blanks the payment.
                const merged = {
                    ...draftFromTemplate(next, customer.defaultTemplate),
                    customerId,
                    to: {
                        name: customer.name || next.to.name,
                        email: customer.email || next.to.email,
                        address: customer.address || next.to.address,
                        company: customer.company || next.to.company
                    },
                };
                updateFormData(merged);
                return merged;
            }

            updateFormData(next);
            return next;
        });
    };

    // Template operations
    const loadTemplate = (templateId: string) => {
        const template = templates.find(t => t.id === templateId);
        if (!template) return;
        // ak-texp: fresh number/date, template body only, blank payment.
        const merged: InvoiceData = draftFromTemplate(getDefaultFormData(), template.templateData);
        updateFormData(merged);
        setShowTemplateActions(true);
    };

    const saveTemplate = async () => {
        if (!templateName.trim()) {
            setPayload({type: 'error', message: 'Please enter a template name'});
            return;
        }
        const validationErrors = validate(formData);
        if (validationErrors.length > 0) {
            setPayload({type: 'error', message: 'Fix validation errors before saving template'});
            return;
        }
        if ((isCustomerTemplate || saveAsDefault) && !selectedCustomerForTemplate) {
            setPayload({type: 'error', message: 'Please select a customer for the template'});
            return;
        }

        try {
            setLoading(true);
            // Arc A / FE-3, ak-texp: a template never carries the invoice's
            // payment, status, due date or server-owned fields (templateBody).
            const templateData: InvoiceData = templateBody(formData);
            const result = await saveInvoiceTemplate(
                templateName,
                templateData,
                (isCustomerTemplate || saveAsDefault) ? selectedCustomerForTemplate : undefined,
                saveAsDefault
            );
            setTemplateName('');
            setSelectedCustomerForTemplate('');
            setIsCustomerTemplate(false);
            setSaveAsDefault(false);
            setShowSaveTemplate(false);
            setPayload({type: 'success', message: saveAsDefault ? 'Template saved and set as customer default' : result.message});
            await loadTemplates();
        } catch {
            setPayload({type: 'error', message: 'Failed to save template'});
        } finally {
            setLoading(false);
        }
    };

    // ak-73nc: template-delete runs through the Nocturne destructive-
    // variant gate instead of native window.confirm. Two-phase:
    //   1. handleDeleteTemplate(id) → opens the gate (stores template
    //      in `deleteTemplateConfirm`).
    //   2. confirmDeleteTemplate() → calls deleteInvoiceTemplate(id).
    // Shape matches ak-9aqn / ak-c453 / FE-10 destructive gates:
    // role="alertdialog" + ph-warning + useModalA11y focus-trap.
    const handleDeleteTemplate = (templateId: string) => {
        const template = templates.find(t => t.id === templateId);
        if (!template) return;
        setDeleteTemplateConfirm(template);
    };

    const confirmDeleteTemplate = async () => {
        const template = deleteTemplateConfirm;
        setDeleteTemplateConfirm(null);
        if (!template) return;
        try {
            setLoading(true);
            const result = await deleteInvoiceTemplate(template.id);
            setPayload({type: 'success', message: result.message});
            setSelectedTemplate('');
            setShowTemplateActions(false);
            await loadTemplates();
        } catch {
            setPayload({type: 'error', message: 'Failed to delete template'});
        } finally {
            setLoading(false);
        }
    };

    const handleEditTemplate = (templateId: string) => {
        const template = templates.find(t => t.id === templateId);
        if (template) {
            setEditingTemplate(template);
            setEditTemplateName(template.name);
        }
    };

    const handleUpdateTemplate = async () => {
        if (!editingTemplate || !editTemplateName.trim()) {
            setPayload({type: 'error', message: 'Please enter a template name'});
            return;
        }
        const validationErrors = validate(formData);
        if (validationErrors.length > 0) {
            setPayload({type: 'error', message: 'Fix validation errors before updating template'});
            return;
        }
        try {
            setLoading(true);
            const result = await updateInvoiceTemplate(editingTemplate.id, {
                name: editTemplateName,
                // ak-texp (audit ak-38wg P0): same strip as Save; this path
                // used to store the whole form, payment included.
                templateData: templateBody(formData)
            });
            setEditingTemplate(null);
            setEditTemplateName('');
            setPayload({type: 'success', message: result.message});
            await loadTemplates();
        } catch {
            setPayload({type: 'error', message: 'Failed to update template'});
        } finally {
            setLoading(false);
        }
    };

    // ak-0und F21 (rule approved by the lead): copy from the selected
    // customer's latest invoice. See utils/invoiceFill.fillFromLastInvoice.
    const fillFromLastMonth = async () => {
        if (isEditMode || !formData.customerId) return;
        try {
            setFilling(true);
            const resp = await fetchAllInvoices(1, 5, undefined, 'issue_date', 'desc', undefined, formData.customerId);
            const last = latestInvoice(resp.invoices || []);
            if (!last) {
                setPayload({type: 'info', message: 'No earlier invoice for this customer to copy from'});
                return;
            }
            updateFormData(fillFromLastInvoice(formData, last, {
                today: new Date().toLocaleDateString('en-CA'),
                newNumber: generateInvoiceNumber(),
            }));
            setPayload({type: 'success', message: `Filled from ${last.invoiceNumber}. Review the amounts before saving.`});
        } catch {
            setPayload({type: 'error', message: 'Could not load the last invoice'});
        } finally {
            setFilling(false);
        }
    };

    const resetToDefault = () => {
        setShowErrors(false);
        updateFormData(getDefaultFormData());
        setSelectedTemplate('');
        setShowTemplateActions(false);
    };

    const loadInvoiceForEdit = async (invoiceId: string) => {
        try {
            setLoading(true);
            const invoice = await fetchInvoiceById(invoiceId);
            if (currentEditIdRef.current !== invoiceId) return;
            unlinkedEditRef.current = !invoice.customerId;
            onEditLoad?.(invoiceId, updateFormData(invoice));
        } catch {
            if (currentEditIdRef.current !== invoiceId) return;
            onEditLoad?.(invoiceId, null);
            setPayload({type: 'error', message: 'Failed to load invoice for editing'});
        } finally {
            // A newer Edit load owns the spinner; otherwise clear it.
            if (!currentEditIdRef.current || currentEditIdRef.current === invoiceId) setLoading(false);
        }
    };

    const handleCreateOrUpdateInvoice = async () => {
        const validationErrors = validate(formData);
        if (validationErrors.length > 0) {
            setErrors(validationErrors);
            setPayload({type: 'error', message: 'Please fix validation errors before saving'});
            return;
        }

        try {
            setLoading(true);
            if (isEditMode && editingInvoiceId) {
                // ak-9k2h: an unlinked invoice saved without a customer omits the
                // key (BE keeps customer_id NULL); never send '' as a FK value.
                await updateInvoice(editingInvoiceId, formData.customerId ? formData : {...formData, customerId: undefined});
                setPayload({type: 'success', message: 'Invoice updated successfully!'});
                onInvoiceUpdated?.(editingInvoiceId);
                onEditComplete?.();
            } else {
                await createInvoice(formData);
                setPayload({type: 'success', message: 'Invoice created successfully!'});
                onInvoiceUpdated?.();
                if (duplicatingInvoiceData) {
                    onDuplicateComplete?.();
                } else {
                    resetToDefault();
                }
            }
        } catch (err) {
            // ak-0und / BE ak-dxh0: with 2+ payments a changed legacy payment
            // is refused (409 PAYMENTS_EDIT_CONFLICT) rather than dropped.
            // ak-kb2h: + 409 PAYMENT_HAS_TDS and the BE's VALIDATION text (inrCredited).
            const data = (err as {response?: {data?: {error_code?: unknown; error?: unknown}}})?.response?.data;
            setPayload({type: 'error', message: invoiceSaveErrorText(data?.error_code, data?.error, isEditMode)});
        } finally {
            setLoading(false);
        }
    };


    const isFieldError = (field: string) => errors.some(e => e.toLowerCase().includes(field.toLowerCase()));
    // ak-mv9b: the server owns the From block once a seller profile exists.
    const fromLocked = !!sellerProfile;


    const railExtra = (
        <button
            type="button"
            className={`btn btn-ghost ${formStyles.btn125}`}
            onClick={() => void fillFromLastMonth()}
            // ak-jd7i (review MAJOR): never in EDIT mode: it would reset an
            // existing (possibly paid) invoice's status, dates and payment.
            disabled={isEditMode || !formData.customerId || filling || loading}
            title={isEditMode
                ? 'Not available while editing an existing invoice'
                : formData.customerId ? "Copy line items, currency, tax, notes and terms from this customer's latest invoice" : 'Select a customer first'}
        >
            <i className={`ph ${filling ? 'ph-circle-notch' : 'ph-sparkle'}`} aria-hidden/>
            Fill from last month
        </button>
    );
    // ak-ds0q: shared formatter (one symbol map, grouping per currency, JPY 0 dp).
    const money = (v: number) => formatMoney(Number.isFinite(v) ? v : 0, formData.currency);
    // ak-0und F13: errors are shown only after a save attempt.
    const visibleErrors = showErrors ? errors : [];
    const fieldErr = (field: string) => showErrors && isFieldError(field);
    const saveLabel = loading
        ? (isEditMode ? 'Updating…' : 'Saving…')
        : (isEditMode ? 'Update invoice' : duplicatingInvoiceData ? 'Save duplicate' : 'Save invoice');
    const editingLabel = isEditMode
        ? `Editing ${formData.invoiceNumber}`
        : duplicatingInvoiceData ? 'Duplicating an invoice' : 'New invoice';

    const hideToggle = (key: string) => {
        const hidden = !!formData.hiddenCoreFields?.[key];
        return (
            <button
                type="button"
                className={`${formStyles.hideBtn} ${hidden ? formStyles.hideBtnOn : ''}`}
                onClick={() => toggleHiddenCoreField(key)}
                aria-pressed={hidden}
                title="Hide from PDF"
            >
                <i className={`ph ${hidden ? 'ph-eye-slash' : 'ph-eye'}`} aria-hidden/>
                Hide
            </button>
        );
    };

    return (
        <div className={formStyles.create}>
            {/* ak-0und F11: mode switch + editing label + Save as template / Save. */}
            <div className={formStyles.topBar}>
                {modeSwitch}
                {/* ak-8kb3 (cgxj F4): "New invoice" repeats the Create tab; phones hide it (Editing / Duplicating stay). */}
                <span className={`${formStyles.editingLabel} ${!isEditMode && !duplicatingInvoiceData ? formStyles.editingLabelPlain : ''}`}>{editingLabel}</span>
                <span className={formStyles.spacer}/>
                {isEditMode && (
                    <button type="button" className={`btn btn-ghost ${formStyles.btn125}`} onClick={() => {setIsEditMode(false); onEditComplete?.();}} disabled={loading}>
                        Cancel edit
                    </button>
                )}
                {duplicatingInvoiceData && !isEditMode && (
                    <button type="button" className={`btn btn-ghost ${formStyles.btn125}`} onClick={() => onDuplicateComplete?.()} disabled={loading}>
                        Cancel duplicate
                    </button>
                )}
                <button type="button" className={`btn btn-ghost ${formStyles.btn125}`} onClick={resetToDefault} disabled={loading} title="Clear the form">
                    <i className="ph ph-arrow-counter-clockwise" aria-hidden/>
                    Reset
                </button>
                <button type="button" className={`btn btn-secondary ${formStyles.btn125}`} onClick={() => setShowSaveTemplate(!showSaveTemplate)} aria-label="Save as template" title="Save as template">
                    <i className="ph ph-bookmark-simple" aria-hidden/>
                    <span className={formStyles.longLabel}>Save as template</span>
                    <span className={formStyles.shortLabel} aria-hidden>Template</span>
                </button>
                {/* ak-8kb3 (cgxj F4): phones save from the sticky bar; this one was a second "Save invoice". */}
                <button type="button" className={`btn btn-primary ${formStyles.btn13} ${formStyles.topSave}`} onClick={() => { setShowErrors(true); void handleCreateOrUpdateInvoice(); }} disabled={loading}>
                    <i className="ph ph-floppy-disk" aria-hidden/>
                    {saveLabel}
                </button>
            </div>

            {visibleErrors.length > 0 && (
                <div className={formStyles.errorBox} role="alert">
                    <span className={formStyles.errorTitle}>Validation errors:</span>
                    {visibleErrors.map((err, i) => <span key={i} className={formStyles.errorItem}>• {err}</span>)}
                </div>
            )}

            {/* F12: Save as Template inline panel. */}
            {showSaveTemplate && (
                <div className={formStyles.tplPanel}>
                    <span className={formStyles.panelTitle}>Save as Template</span>
                    <div className={formStyles.tplGrid}>
                        <div className="field">
                            <label htmlFor="tpl-name">Template Name *</label>
                            <input id="tpl-name" className="input" type="text" value={templateName} onChange={e => setTemplateName(e.target.value)} placeholder="Enter template name..."/>
                        </div>
                        {isCustomerTemplate && (
                            <div className="field">
                                <label>Select Customer *</label>
                                <CustomerDropdown value={selectedCustomerForTemplate} onChange={id => setSelectedCustomerForTemplate(id)}/>
                            </div>
                        )}
                    </div>
                    <label className={formStyles.check}>
                        <input type="checkbox" checked={isCustomerTemplate} onChange={e => {setIsCustomerTemplate(e.target.checked); if (!e.target.checked) {setSelectedCustomerForTemplate(''); setSaveAsDefault(false);}}}/>
                        Link to a specific customer
                    </label>
                    {isCustomerTemplate && (
                        <label className={formStyles.check}>
                            <input type="checkbox" checked={saveAsDefault} onChange={e => setSaveAsDefault(e.target.checked)}/>
                            Use as this customer's default template
                        </label>
                    )}
                    <div className={formStyles.rowBtns}>
                        <button type="button" className={`btn btn-primary ${formStyles.btn125}`} onClick={saveTemplate} disabled={loading}>{loading ? 'Saving…' : 'Save template'}</button>
                        <button type="button" className={`btn btn-secondary ${formStyles.btn125}`} onClick={() => {setShowSaveTemplate(false); setTemplateName(''); setSelectedCustomerForTemplate(''); setIsCustomerTemplate(false); setSaveAsDefault(false);}} disabled={loading}>Cancel</button>
                    </div>
                </div>
            )}

            {editingTemplate && (
                <div className={formStyles.tplPanel}>
                    <span className={formStyles.panelTitle}>Edit Template: {editingTemplate.name}</span>
                    <div className="field">
                        <label htmlFor="tpl-edit-name">Template Name *</label>
                        <input id="tpl-edit-name" className="input" type="text" value={editTemplateName} onChange={e => setEditTemplateName(e.target.value)} placeholder="Enter template name..."/>
                    </div>
                    <div className={formStyles.rowBtns}>
                        <button type="button" className={`btn btn-primary ${formStyles.btn125}`} onClick={handleUpdateTemplate} disabled={loading}>{loading ? 'Updating…' : 'Update template'}</button>
                        <button type="button" className={`btn btn-secondary ${formStyles.btn125}`} onClick={() => {setEditingTemplate(null); setEditTemplateName('');}} disabled={loading}>Cancel</button>
                    </div>
                </div>
            )}

            <div className={formStyles.layout}>
                <div className={formStyles.main}>
                    {/* F14: template + customer. */}
                    <section className={formStyles.pickCard}>
                        <div className="field">
                            <label htmlFor="inv-template">Load Saved Template</label>
                            <TemplateDropdown
                                id="inv-template"
                                value={selectedTemplate}
                                onChange={(templateId) => {
                                    setSelectedTemplate(templateId);
                                    if (templateId) loadTemplate(templateId);
                                }}
                                templates={templates}
                                placeholder="Select a template..."
                            />
                        </div>
                        <div className="field">
                            <label>{isEditMode && unlinkedEditRef.current ? 'Customer' : 'Select Customer (Required) *'}</label>
                            <CustomerDropdown value={formData.customerId || ''} onChange={handleCustomerSelection} className={fieldErr('select a customer') ? formStyles.inputError : ''}/>
                            {isEditMode && unlinkedEditRef.current && !formData.customerId && (
                                <span className={formStyles.unlinkedNote}>
                                    Not linked to a customer (the customer was deleted). Save as is, or pick one to link it.
                                </span>
                            )}
                        </div>
                        {selectedTemplate && showTemplateActions && (
                            <div className="field">
                                <label>Template Actions</label>
                                <div className={formStyles.rowBtns}>
                                    <button type="button" className={`btn btn-secondary ${formStyles.btn12}`} onClick={() => handleEditTemplate(selectedTemplate)} disabled={loading}>Edit Template</button>
                                    <button type="button" className={`btn btn-secondary ${formStyles.btn12} ${formStyles.danger}`} onClick={() => handleDeleteTemplate(selectedTemplate)} disabled={loading}>Delete Template</button>
                                </div>
                            </div>
                        )}
                    </section>

                    {/* F15: invoice fields in one flat row. */}
                    <section className={formStyles.section}>
                        <span className={formStyles.kicker}>Invoice</span>
                        <div className={formStyles.invoiceRow}>
                            <div className="field">
                                <label htmlFor="inv-no">Invoice Number *</label>
                                <input id="inv-no" className={`input ${fieldErr('invoice number') ? formStyles.inputError : ''}`} value={formData.invoiceNumber} onChange={e => updateField('invoiceNumber', e.target.value)}/>
                            </div>
                            <div className="field">
                                <label htmlFor="inv-project">Project Name *</label>
                                <input id="inv-project" className={`input ${fieldErr('project name') ? formStyles.inputError : ''}`} value={formData.projectName} onChange={e => updateField('projectName', e.target.value)} placeholder="e.g. Engineering consulting"/>
                            </div>
                            <div className="field">
                                <label htmlFor="inv-issue">Issue Date</label>
                                <input id="inv-issue" className="input" type="date" value={formData.issueDate} onChange={e => updateField('issueDate', e.target.value)}/>
                            </div>
                            <div className="field">
                                <label htmlFor="inv-due">Due Date</label>
                                <input id="inv-due" className="input" type="date" value={formData.dueDate} onChange={e => updateField('dueDate', e.target.value)}/>
                            </div>
                            <div className="field">
                                <label htmlFor="inv-cur">Currency</label>
                                <select id="inv-cur" className="input" value={formData.currency} onChange={e => updateField('currency', e.target.value)}>
                                    {INVOICE_CURRENCIES.map((c) => (
                                        <option key={c} value={c}>{currencyOptionLabel(c)}</option>
                                    ))}
                                </select>
                            </div>
                            <div className="field">
                                <label htmlFor="inv-status">Status</label>
                                <select id="inv-status" className="input" value={formData.status || 'draft'} onChange={e => updateField('status', e.target.value)}>
                                    <option value="draft">Draft</option>
                                    <option value="sent">Sent</option>
                                    <option value="paid">Paid</option>
                                    <option value="overdue">Overdue</option>
                                </select>
                            </div>
                        </div>
                    </section>

                    {/* F16: From / To side by side, hide-from-PDF toggles. */}
                    <section className={formStyles.parties}>
                        <div className={formStyles.party}>
                            <span className={formStyles.kicker}>From</span>
                            {/* ak-mv9b: with a seller profile the server stamps these; read-only here. */}
                            {fromLocked && (
                                <span className={formStyles.lockedNote}>
                                    <i className="ph ph-lock-simple" aria-hidden/> From your seller profile. Edit it in Freelance › Settings.
                                </span>
                            )}
                            <div className="field">
                                <label htmlFor="from-name">Name *</label>
                                <input id="from-name" readOnly={fromLocked} className={`input ${fromLocked ? formStyles.locked : ''} ${fieldErr('sender name') ? formStyles.inputError : ''}`} value={formData.from.name} onChange={e => updateField('from.name', e.target.value)}/>
                            </div>
                            <div className="field">
                                <label htmlFor="from-email" className={formStyles.labelRow}><span>Email</span>{hideToggle('from.email')}</label>
                                <input id="from-email" readOnly={fromLocked} className={`input ${fromLocked ? formStyles.locked : ''} ${formData.hiddenCoreFields?.['from.email'] ? formStyles.dimmed : ''}`} type="email" value={formData.from.email} onChange={e => updateField('from.email', e.target.value)}/>
                            </div>
                            <div className="field">
                                <label htmlFor="from-address">Address</label>
                                <textarea id="from-address" readOnly={fromLocked} className={`input ${fromLocked ? formStyles.locked : ''}`} rows={2} value={formData.from.address} onChange={e => updateField('from.address', e.target.value)}/>
                            </div>
                            <div className="field">
                                <label htmlFor="from-phone" className={formStyles.labelRow}><span>Phone</span>{hideToggle('from.phone')}</label>
                                <input id="from-phone" readOnly={fromLocked} className={`input ${fromLocked ? formStyles.locked : ''} ${formData.hiddenCoreFields?.['from.phone'] ? formStyles.dimmed : ''}`} value={formData.from.phone || ''} onChange={e => updateField('from.phone', e.target.value)}/>
                            </div>
                        </div>
                        <div className={formStyles.party}>
                            <span className={formStyles.kicker}>To</span>
                            <div className="field">
                                <label htmlFor="to-name">Name *</label>
                                <input id="to-name" className={`input ${fieldErr('recipient name') ? formStyles.inputError : ''}`} value={formData.to.name} onChange={e => updateField('to.name', e.target.value)}/>
                            </div>
                            <div className="field">
                                <label htmlFor="to-email" className={formStyles.labelRow}><span>Email</span>{hideToggle('to.email')}</label>
                                <input id="to-email" className={`input ${formData.hiddenCoreFields?.['to.email'] ? formStyles.dimmed : ''}`} type="email" value={formData.to.email} onChange={e => updateField('to.email', e.target.value)}/>
                            </div>
                            <div className="field">
                                <label htmlFor="to-address">Address</label>
                                <textarea id="to-address" className="input" rows={2} value={formData.to.address} onChange={e => updateField('to.address', e.target.value)}/>
                            </div>
                            <div className="field">
                                <label htmlFor="to-company" className={formStyles.labelRow}><span>Company</span>{hideToggle('to.company')}</label>
                                <input id="to-company" className={`input ${formData.hiddenCoreFields?.['to.company'] ? formStyles.dimmed : ''}`} value={formData.to.company || ''} onChange={e => updateField('to.company', e.target.value)}/>
                            </div>
                        </div>
                    </section>

                    {/* F17: line items + tax + totals (display-only preview math). */}
                    <section className={formStyles.section}>
                        <span className={formStyles.kicker}>Line items</span>
                        <div className={`${formStyles.itemGrid} ${formStyles.itemHead}`}>
                            <span>Description *</span><span>Qty</span><span>Rate</span><span className={formStyles.right}>Amount</span><span/>
                        </div>
                        {formData.items.map((item, index) => (
                            <div key={index} className={formStyles.itemGrid}>
                                <input className={`input ${fieldErr(`item ${index + 1}`) ? formStyles.inputError : ''}`} aria-label={`Item ${index + 1} description`} value={item.description} onChange={e => updateItem(index, 'description', e.target.value)} placeholder="Service description..."/>
                                {/* ak-adlq: phones hide the header row, so each cell carries its own small label. */}
                                <span className={formStyles.cell}>
                                    <span className={formStyles.cellLabel} aria-hidden>Qty</span>
                                    <input className="input" type="number" inputMode="decimal" aria-label={`Item ${index + 1} quantity`} value={item.quantity} onChange={e => updateItem(index, 'quantity', parseFloat(e.target.value) || 0)} min={0} step="0.5"/>
                                </span>
                                <span className={formStyles.cell}>
                                    <span className={formStyles.cellLabel} aria-hidden>Rate</span>
                                    <input className="input" type="number" inputMode="decimal" aria-label={`Item ${index + 1} rate`} value={item.rate} onChange={e => updateItem(index, 'rate', parseFloat(e.target.value) || 0)} min={0} step="0.01"/>
                                </span>
                                <span className={formStyles.cell}>
                                    <span className={`${formStyles.cellLabel} ${formStyles.right}`} aria-hidden>Amount</span>
                                    <span className={formStyles.amount}>{money(item.amount)}</span>
                                </span>
                                <button type="button" className={`btn btn-icon ${formStyles.iconBtn}`} onClick={() => removeItem(index)} disabled={formData.items.length <= 1} title="Remove line" aria-label={`Remove item ${index + 1}`}>
                                    <i className="ph ph-x" aria-hidden/>
                                </button>
                            </div>
                        ))}
                        <button type="button" className={`btn btn-ghost ${formStyles.addBtn}`} onClick={addItem}>
                            <i className="ph ph-plus" aria-hidden/>
                            Add line
                        </button>
                        <div className={formStyles.totalsRow}>
                            <div className={`field ${formStyles.taxField}`}>
                                <label htmlFor="inv-tax">Tax Rate (%)</label>
                                <input id="inv-tax" className="input" type="number" value={formData.tax?.rate || 0} onChange={e => updateField('tax.rate', parseFloat(e.target.value) || 0)} min={0} step="0.1"/>
                            </div>
                            <div className={formStyles.totals}>
                                <div className={formStyles.totalLine}><span>Subtotal</span><span>{money(formData.subtotal)}</span></div>
                                <div className={formStyles.totalLine}><span>Tax Amount</span><span>{money(formData.tax?.amount || 0)}</span></div>
                                <div className={formStyles.grandTotal}><span>Total</span><span>{money(formData.total)}</span></div>
                            </div>
                        </div>
                    </section>

                    {/* F18: custom fields (max 8). */}
                    <section className={formStyles.section}>
                        <span className={formStyles.kicker}>Custom fields ({userCustomFieldCount(formData.customFields)}/{MAX_CUSTOM_FIELDS})</span>
                        {(formData.customFields || []).some((f) => f.reserved) && (
                            <span className={formStyles.lockedNote}>
                                <i className="ph ph-lock-simple" aria-hidden/> Locked fields come from your seller profile and
                                don't count toward the {MAX_CUSTOM_FIELDS}. You can still hide them from the PDF.
                            </span>
                        )}
                        {(formData.customFields || []).map((field, index) => (
                            <div key={index} className={formStyles.customGrid}>
                                <input className={`input ${field.reserved ? formStyles.locked : ''}`} readOnly={!!field.reserved} aria-label={`Custom field ${index + 1} name${field.reserved ? ' (from your seller profile)' : ''}`} value={field.key} onChange={e => updateCustomField(index, 'key', e.target.value)} placeholder="Field name"/>
                                <input className={`input ${field.reserved ? formStyles.locked : ''}`} readOnly={!!field.reserved} aria-label={`Custom field ${index + 1} value${field.reserved ? ' (from your seller profile)' : ''}`} value={field.value} onChange={e => updateCustomField(index, 'value', e.target.value)} placeholder="Field value"/>
                                <button
                                    type="button"
                                    className={`${formStyles.hideBtn} ${field.hidden ? formStyles.hideBtnOn : ''}`}
                                    onClick={() => updateCustomField(index, 'hidden', !field.hidden)}
                                    aria-pressed={!!field.hidden}
                                    title="Hide from PDF"
                                >
                                    <i className={`ph ${field.hidden ? 'ph-eye-slash' : 'ph-eye'}`} aria-hidden/>
                                    Hide
                                </button>
                                {field.reserved ? (
                                    <span className={formStyles.iconBtn} title="From your seller profile" aria-hidden>
                                        <i className="ph ph-lock-simple"/>
                                    </span>
                                ) : (
                                    <button type="button" className={`btn btn-icon ${formStyles.iconBtn}`} onClick={() => removeCustomField(index)} aria-label={`Remove custom field ${index + 1}`}>
                                        <i className="ph ph-x" aria-hidden/>
                                    </button>
                                )}
                            </div>
                        ))}
                        {userCustomFieldCount(formData.customFields) < MAX_CUSTOM_FIELDS && (
                            <button type="button" className={`btn btn-ghost ${formStyles.addBtn}`} onClick={addCustomField}>
                                <i className="ph ph-plus" aria-hidden/>
                                Add field
                            </button>
                        )}
                    </section>

                    {/* F19: payment section only when the invoice is paid. */}
                    {formData.status === 'paid' && (
                        <section className={formStyles.payment}>
                            <span className={formStyles.paymentKicker}>Payment</span>
                            <div className={formStyles.payGrid}>
                                <div className="field">
                                    <label htmlFor="pay-method">Payment Method *</label>
                                    <select id="pay-method" className={`input ${fieldErr('payment method') ? formStyles.inputError : ''}`} value={formData.payment?.paymentMethod || ''} onChange={e => updateField('payment.paymentMethod', e.target.value)}>
                                        <option value="">Select method...</option>
                                        <option value="bank_transfer">Bank Transfer</option>
                                        <option value="check">Check</option>
                                        <option value="cash">Cash</option>
                                        <option value="paypal">PayPal</option>
                                        <option value="credit_card">Credit Card</option>
                                        <option value="upi">UPI</option>
                                        <option value="other">Other</option>
                                    </select>
                                </div>
                                <div className="field">
                                    <label htmlFor="pay-amt">Amount Received *</label>
                                    <input id="pay-amt" className={`input ${fieldErr('amount received') ? formStyles.inputError : ''}`} type="number" value={formData.payment?.amountReceived || 0} onChange={e => updateField('payment.amountReceived', parseFloat(e.target.value) || 0)} min={0} step="0.01"/>
                                </div>
                                {formData.currency !== 'INR' && (
                                    // ak-kb2h (BE ak-dbm3): cash basis — what the bank credited, never today's rate.
                                    <div className="field">
                                        <label htmlFor="pay-inr">INR credited</label>
                                        <input id="pay-inr" className="input" type="number" min={0} step="0.01" inputMode="decimal" placeholder="What the bank credited" value={formData.payment?.inrCredited ?? ''} onChange={e => updateField('payment.inrCredited', e.target.value === '' ? undefined : parseFloat(e.target.value))}/>
                                    </div>
                                )}
                                <div className="field">
                                    <label htmlFor="pay-date">Payment Date</label>
                                    <input id="pay-date" className="input" type="date" value={formData.payment?.paymentDate || ''} onChange={e => updateField('payment.paymentDate', e.target.value)}/>
                                </div>
                            </div>
                            <div className="field">
                                <label htmlFor="pay-notes">Payment Notes</label>
                                <textarea id="pay-notes" className="input" rows={2} value={formData.payment?.notes || ''} onChange={e => updateField('payment.notes', e.target.value)} placeholder="Payment notes..."/>
                            </div>
                            <div className={formStyles.breakdown}>
                                <span className={formStyles.subLabel}>Payment Breakdown (optional)</span>
                                {breakdownRows.map((row, i) => (
                                    <div key={row.id} className={formStyles.breakdownGrid}>
                                        <input className="input" aria-label={`Breakdown row ${i + 1} label`} aria-invalid={invalidBreakdownIds.label.has(row.id) || undefined} value={row.label} onChange={e => updateBreakdownEntry(row.id, {label: e.target.value})} placeholder="Label"/>
                                        <input className="input" type="number" aria-label={`Breakdown row ${i + 1} amount`} aria-invalid={invalidBreakdownIds.amount.has(row.id) || undefined} value={row.amount} onChange={e => updateBreakdownEntry(row.id, {amount: breakdownAmount(e.target.value)})} min={0} step="0.01"/>
                                        <button type="button" className={`btn btn-icon ${formStyles.iconBtn}`} onClick={() => removeBreakdownEntry(row.id)} aria-label={`Remove breakdown row ${i + 1}`}>
                                            <i className="ph ph-x" aria-hidden/>
                                        </button>
                                    </div>
                                ))}
                                <button type="button" className={`btn btn-ghost ${formStyles.addBtn}`} onClick={addBreakdownEntry}>
                                    <i className="ph ph-plus" aria-hidden/>
                                    Add entry
                                </button>
                            </div>
                        </section>
                    )}

                    {/* F20: notes / terms. */}
                    <section className={formStyles.notes}>
                        <div className="field">
                            <label htmlFor="inv-notes">Notes</label>
                            <textarea id="inv-notes" className="input" rows={3} value={formData.notes || ''} onChange={e => updateField('notes', e.target.value)} placeholder="Additional notes for the client..."/>
                        </div>
                        <div className="field">
                            <label htmlFor="inv-terms">Terms &amp; Conditions</label>
                            <textarea id="inv-terms" className="input" rows={3} value={formData.terms || ''} onChange={e => updateField('terms', e.target.value)} placeholder="Payment terms and conditions..."/>
                        </div>
                    </section>
                </div>

                {/* F21: summary rail. */}
                <aside className={formStyles.rail}>
                    <span className={formStyles.kicker}>Summary</span>
                    <span className={formStyles.railNo}>{formData.invoiceNumber || '—'}</span>
                    <span className={formStyles.railClient}>{formData.to.company || formData.to.name || 'No customer yet'}</span>
                    <span className={formStyles.railTotal}>{money(formData.total)}</span>
                    <span className={formStyles.railMeta}>
                        {formData.items.length} line{formData.items.length === 1 ? '' : 's'} · status {formData.status || 'draft'}
                    </span>
                    {onPreview && (
                        <button type="button" className={`btn btn-secondary ${formStyles.btn125}`} onClick={onPreview}>
                            <i className="ph ph-file-pdf" aria-hidden/>
                            Preview PDF
                        </button>
                    )}
                    {railExtra}
                </aside>
            </div>

            {/* ak-73nc: Nocturne destructive gate for template delete.
                Replaces pre-ak-73nc window.confirm. Shape matches
                ak-9aqn InvoiceManager + ak-c453 CustomerManager + FE-10
                files vault (role=alertdialog + ph-warning kicker +
                useModalA11y focus-trap + .confirmYesDestructive). */}
            {/* ak-adlq: on phones the top-bar Save is a long scroll away; this bar
                stays at the bottom of the screen (hidden above 600px). */}
            <div className={formStyles.stickySave}>
                {/* ak-0299 F1: the total gets its own line, so a money value is
                    never cut ("€2,720…" at 360); Preview / Save sit below it. */}
                <span className={formStyles.stickyTotal}>
                    <span className={formStyles.stickyTotalLabel}>Total</span>
                    <span className={formStyles.stickyTotalValue}>{money(formData.total)}</span>
                </span>
                {onPreview && (
                    <button type="button" className={`btn btn-secondary ${formStyles.stickyPreview}`} onClick={onPreview} disabled={loading}>
                        <i className="ph ph-eye" aria-hidden/>
                        Preview
                    </button>
                )}
                <button type="button" className={`btn btn-primary ${formStyles.stickySaveBtn}`} onClick={() => { setShowErrors(true); void handleCreateOrUpdateInvoice(); }} disabled={loading}>
                    <i className="ph ph-floppy-disk" aria-hidden/>
                    {saveLabel}
                </button>
            </div>

            {deleteTemplateConfirm && (
                <>
                    <div
                        className={formStyles.dialogBackdrop}
                        onMouseDown={() => setDeleteTemplateConfirm(null)}
                        role="presentation"
                    />
                    <div
                        ref={deleteTemplateDialogRef}
                        className={formStyles.confirmDialog}
                        role="alertdialog"
                        aria-modal="true"
                        aria-label="Confirm delete template"
                        tabIndex={-1}
                    >
                        <div className={formStyles.confirmKicker}>
                            <i className="ph ph-warning" aria-hidden/>
                            <span>Destructive action</span>
                        </div>
                        <div className={formStyles.confirmTitle}>
                            Delete template "{deleteTemplateConfirm.name}"?
                        </div>
                        <div className={formStyles.confirmBody}>
                            This permanently removes the invoice template. Invoices
                            that were created from it stay intact — only the
                            template is deleted. This cannot be undone.
                        </div>
                        <div className={formStyles.confirmActions}>
                            <button
                                type="button"
                                className="btn btn-secondary"
                                onClick={() => setDeleteTemplateConfirm(null)}
                            >
                                Cancel
                            </button>
                            <button
                                type="button"
                                className={formStyles.confirmYesDestructive}
                                onClick={() => void confirmDeleteTemplate()}
                            >
                                Confirm delete
                            </button>
                        </div>
                    </div>
                </>
            )}
        </div>
    );
};

export default InvoiceFormTab;
