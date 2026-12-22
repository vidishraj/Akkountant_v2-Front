import {useEffect, useRef} from "react";
import {createPortal} from "react-dom";
import useModalA11y from "../../hooks/useModalA11y";
import ownStyles from "./CustomerManager.module.scss";
import {INVOICE_CURRENCIES} from "../../utils/currencySymbol";

/**
 * ak-mm8r: add/edit customer form per Freelance.dc.html › dlg custForm
 * (480px Nocturne dialog: Name *, Email | Company, Phone, Address;
 * Cancel / Save customer). Behaviour and fields are unchanged.
 */

interface CustomerFormData {
    name: string;
    email: string;
    company: string;
    address: string;
    phone: string;
    /** ak-mv9b (BE ak-oeb5): billing defaults; "" = none. */
    defaultRate: string;
    defaultCurrency: string;
}

interface CustomerDialogProps {
    open: boolean;
    mode: "add" | "edit";
    formData: CustomerFormData;
    onFormChange: (data: CustomerFormData) => void;
    onSubmit: () => void;
    onCancel: () => void;
    loading: boolean;
    editingName?: string;
}

const CustomerDialog = ({
    open,
    mode,
    formData,
    onFormChange,
    onSubmit,
    onCancel,
    loading,
    editingName,
}: CustomerDialogProps) => {
    const panelRef = useRef<HTMLDivElement>(null);
    const nameRef = useRef<HTMLInputElement>(null);
    useModalA11y({
        open,
        panelRef: panelRef as React.RefObject<HTMLElement>,
        firstFocusableRef: nameRef as React.RefObject<HTMLElement>,
    });

    useEffect(() => {
        if (!open) return;
        const handleKeyDown = (e: KeyboardEvent) => {
            if (e.key === "Escape") onCancel();
        };
        document.addEventListener("keydown", handleKeyDown);
        return () => document.removeEventListener("keydown", handleKeyDown);
    }, [open, onCancel]);

    if (!open) return null;

    const updateField = (field: keyof CustomerFormData, value: string) => {
        onFormChange({...formData, [field]: value});
    };
    const title = mode === "add" ? "Add customer" : "Edit customer";

    return createPortal(
        <div className={`dialog-backdrop ${ownStyles.dlgBackdrop}`} onMouseDown={onCancel} role="presentation">
            <div
                ref={panelRef}
                className={`dialog ${ownStyles.dlgPanel} ${ownStyles.dlgForm}`}
                role="dialog"
                aria-modal="true"
                aria-label={mode === "edit" && editingName ? `Edit customer ${editingName}` : title}
                onMouseDown={(e) => e.stopPropagation()}
            >
                <span className={ownStyles.dlgTitle}>{title}</span>
                <form
                    className={ownStyles.dlgFormBody}
                    onSubmit={(e) => {
                        e.preventDefault();
                        if (!loading && formData.name.trim()) onSubmit();
                    }}
                >
                    <div className="field">
                        <label htmlFor="cf-name">Name *</label>
                        <input
                            id="cf-name"
                            ref={nameRef}
                            className="input"
                            type="text"
                            value={formData.name}
                            onChange={(e) => updateField("name", e.target.value)}
                            placeholder="Customer name"
                        />
                    </div>
                    <div className={ownStyles.dlgTwoCol}>
                        <div className="field">
                            <label htmlFor="cf-email">Email</label>
                            <input
                                id="cf-email"
                                className="input"
                                type="email"
                                value={formData.email}
                                onChange={(e) => updateField("email", e.target.value)}
                                placeholder="customer@email.com"
                            />
                        </div>
                        <div className="field">
                            <label htmlFor="cf-company">Company</label>
                            <input
                                id="cf-company"
                                className="input"
                                type="text"
                                value={formData.company}
                                onChange={(e) => updateField("company", e.target.value)}
                                placeholder="Company name"
                            />
                        </div>
                    </div>
                    <div className="field">
                        <label htmlFor="cf-phone">Phone</label>
                        <input
                            id="cf-phone"
                            className="input"
                            type="tel"
                            value={formData.phone}
                            onChange={(e) => updateField("phone", e.target.value)}
                            placeholder="+1 (555) 123-4567"
                        />
                    </div>
                    <div className="field">
                        <label htmlFor="cf-address">Address</label>
                        <textarea
                            id="cf-address"
                            className={`input ${ownStyles.dlgTextarea}`}
                            rows={2}
                            value={formData.address}
                            onChange={(e) => updateField("address", e.target.value)}
                            placeholder="Customer address"
                        />
                    </div>
                    {/* ak-mv9b: billing defaults the assistant fills a new invoice
                        with when it isn't told a rate or currency. */}
                    <div className={ownStyles.dialogFormGrid}>
                        <div className="field">
                            <label htmlFor="cf-rate">Default rate</label>
                            <input
                                id="cf-rate"
                                className="input"
                                inputMode="decimal"
                                value={formData.defaultRate}
                                onChange={(e) => updateField("defaultRate", e.target.value)}
                                placeholder="e.g. 1500"
                                aria-describedby="cf-defaults-hint"
                            />
                        </div>
                        <div className="field">
                            <label htmlFor="cf-currency">Default currency</label>
                            <select
                                id="cf-currency"
                                className="input"
                                value={formData.defaultCurrency}
                                onChange={(e) => updateField("defaultCurrency", e.target.value)}
                                aria-describedby="cf-defaults-hint"
                            >
                                <option value="">None</option>
                                {INVOICE_CURRENCIES.map((c) => (
                                    <option key={c} value={c}>{c}</option>
                                ))}
                            </select>
                        </div>
                    </div>
                    <p id="cf-defaults-hint" className={ownStyles.dlgHint}>
                        Used when the assistant creates an invoice for this customer without a rate or currency. Leave blank for none.
                    </p>
                    <div className={ownStyles.dlgActions}>
                        <button type="button" className="btn btn-secondary" onClick={onCancel} disabled={loading}>
                            Cancel
                        </button>
                        <button type="submit" className="btn btn-primary" disabled={loading || !formData.name.trim()}>
                            {loading ? "Saving…" : "Save customer"}
                        </button>
                    </div>
                </form>
            </div>
        </div>,
        document.body,
    );
};

export default CustomerDialog;
