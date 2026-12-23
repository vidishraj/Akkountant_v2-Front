import React from 'react';
import { InvoiceTemplate } from '../../utils/interfaces';

/**
 * ak-adlq (mobile S-C3, 5pas): a native select. The custom click-only list
 * had no keyboard or screen-reader use; the template list is small and fully
 * loaded, and phones show their own picker for a native select.
 */
interface TemplateDropdownProps {
    value: string;
    onChange: (templateId: string) => void;
    templates: InvoiceTemplate[];
    className?: string;
    disabled?: boolean;
    placeholder?: string;
    id?: string;
}

const optionLabel = (template: InvoiceTemplate): string => {
    const created = new Date(template.createdAt);
    const day = Number.isNaN(created.getTime()) ? '' : ` · ${created.toLocaleDateString('en-IN', {day: 'numeric', month: 'short', year: 'numeric'})}`;
    return `${template.name}${template.customerId ? ' (customer template)' : ''}${day}`;
};

const TemplateDropdown: React.FC<TemplateDropdownProps> = ({
    value,
    onChange,
    templates,
    className = '',
    disabled = false,
    placeholder = "Select a template...",
    id,
}) => (
    <select
        id={id}
        className={`input ${className}`}
        value={templates.some((t) => t.id === value) ? value : ''}
        onChange={(e) => onChange(e.target.value)}
        disabled={disabled}
    >
        <option value="">{templates.length === 0 ? 'No templates available' : placeholder}</option>
        {templates.map((template) => (
            <option key={template.id} value={template.id}>{optionLabel(template)}</option>
        ))}
    </select>
);

export default TemplateDropdown;
