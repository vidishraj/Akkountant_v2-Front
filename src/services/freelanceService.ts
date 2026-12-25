import axios from './AxiosConfig.tsx';
import {requestCacheId} from '../utils/requestCacheId.ts';
import {queueRequest} from './AxiosQueueManager.tsx';
import {withCacheCleared} from './transactionService.ts';
import {signedMarkErrorCopy, signedMarkPath} from '../utils/invoiceSigned';
import {
    FreelanceDashboard,
    InvoiceData,
    FreelanceEarning,
    SignatureData,
    CreateInvoiceResponse,
    UpdateInvoiceResponse,
    DeleteInvoiceResponse,
    FetchInvoicesResponse,
    FetchCustomersResponse,
    CreateCustomerRequest,
    CreateCustomerResponse,
    UpdateCustomerRequest,
    UpdateCustomerResponse,
    DeleteCustomerResponse,
    UpdateCustomerTemplateResponse,
    Customer,
    InvoiceTemplate,
    CreateTemplateResponse,
    UpdateTemplateResponse,
    DeleteTemplateResponse,
    Signature,
    UploadSignatureResponse,
    DeleteSignatureResponse,
    CustomerEmailLink,
    ProcessedEmail
} from '../utils/interfaces';
// ak-7am7: jsPDF (~340 KB) is loaded on first PDF use, not in the entry chunk.
import type {jsPDF} from 'jspdf';
import type {PaymentRequest} from '../utils/recordPayment';
import {invoiceWirePayload} from '../utils/invoicePayload';
import {readProfile, type ProfileKey, type SellerProfile} from '../utils/sellerProfile';
import {formatPdfMoney} from '../utils/currencySymbol';
import {signatureImageFormat} from '../utils/signatureUrl';

/**
 * Helper to add request ID for tracking or cache invalidation.
 */
function withRequestId(endpoint: string, options: Record<string, unknown> = {}): Record<string, unknown> {
    return {
        ...options,
        id: requestCacheId(endpoint, options.params as Record<string, unknown> | undefined),
    };
}

// Dashboard endpoints

/**
 * Fetch freelance dashboard analytics data.
 */
export async function fetchFreelanceDashboard(): Promise<FreelanceDashboard> {
    const options = withRequestId('api/freelance/dashboard', withCacheCleared());
    const response = await queueRequest(() =>
        axios.get('freelance/dashboard', options)
    );
    return response.data;
}

/**
 * Fetch earnings filtered by date range.
 */
export async function fetchEarningsByDateRange(
    startDate: string,
    endDate: string
): Promise<FreelanceEarning[]> {
    const options = withRequestId('api/freelance/earnings', withCacheCleared({
        params: {startDate, endDate}
    }));
    const response = await queueRequest(() =>
        axios.get('freelance/earnings', options)
    );
    const data = response.data;
    // Backend returns {total_earnings, invoices: [...]} — extract and map
    const invoices = data.invoices || data;
    if (!Array.isArray(invoices)) return [];
    return invoices.map((inv: Record<string, unknown>) => ({
        ...inv,
        date: inv.issueDate || inv.date,
    })) as FreelanceEarning[];
}

// Invoice management endpoints

/**
 * Create a new invoice.
 */
export async function createInvoice(invoiceData: InvoiceData): Promise<CreateInvoiceResponse> {
    const options = withRequestId('api/freelance/invoices/create', withCacheCleared());
    const response = await queueRequest(() =>
        axios.post('freelance/invoices', invoiceWirePayload(invoiceData), options)
    );
    return response.data;
}

/**
 * Update an existing invoice. Client-computed money fields are stripped
 * before send; the server response carries the authoritative recomputed
 * values in `response.invoice` (Arc A / ak-lvu) — callers should update
 * their local state from that rather than trust their pre-send data.
 */
export async function updateInvoice(
    invoiceId: string,
    invoiceData: InvoiceData
): Promise<UpdateInvoiceResponse> {
    const options = withRequestId(`api/freelance/invoices/${invoiceId}`, withCacheCleared());
    const response = await queueRequest(() =>
        axios.put(`freelance/invoices/${invoiceId}`, invoiceWirePayload(invoiceData), options)
    );
    return response.data;
}

/**
 * Delete an invoice.
 */
export async function deleteInvoice(invoiceId: string): Promise<DeleteInvoiceResponse> {
    const options = withRequestId(`api/freelance/invoices/${invoiceId}/delete`, withCacheCleared());
    const response = await queueRequest(() =>
        axios.delete(`freelance/invoices/${invoiceId}`, options)
    );
    return response.data;
}

/**
 * Fetch specific invoice by ID.
 */
export async function fetchInvoiceById(
    invoiceId: string
): Promise<InvoiceData> {
    const options = withRequestId(`api/freelance/invoices/${invoiceId}`, withCacheCleared());
    const response = await queueRequest(() =>
        axios.get(`freelance/invoices/${invoiceId}`, options)
    );
    return response.data.invoice;
}

/**
 * Fetch all invoices with pagination, filtering, sorting, and search.
 */
export async function fetchAllInvoices(
    page = 1,
    limit = 10,
    status?: string,
    sortBy?: string,
    sortOrder?: 'asc' | 'desc',
    search?: string,
    customerId?: string
): Promise<FetchInvoicesResponse> {
    const params: Record<string, string | number> = {page, limit};

    if (status && status !== 'all') {
        params.status = status;
    }
    if (sortBy) {
        params.sort_by = sortBy;
    }
    if (sortOrder) {
        params.sort_order = sortOrder;
    }
    if (search) {
        params.search = search;
    }
    if (customerId) {
        params.customerId = customerId;
    }

    const options = withRequestId('api/freelance/invoices', withCacheCleared({
        params
    }));
    const response = await queueRequest(() =>
        axios.get('freelance/invoices', options)
    );
    return response.data;
}

// PDF generation and preview endpoints

/**
 * Generate PDF from invoice data.
 */
export async function generateInvoicePDF(invoiceData: InvoiceData): Promise<Blob> {
    const options = withRequestId('api/freelance/invoices/pdf', {
        responseType: 'blob'
    });
    const response = await queueRequest(() =>
        axios.post('freelance/invoices/pdf', invoiceData, options)
    );
    return response.data;
}

/**
 * Core PDF generation function that both regular and signed PDFs use.
 */
/** ak-texp: the signature image could not be put on the PDF. */
export class SignatureEmbedError extends Error {
    constructor(cause: unknown) {
        super("The signature image couldn't be added to the PDF");
        this.name = "SignatureEmbedError";
        (this as {cause?: unknown}).cause = cause;
    }
}

function generatePDFCore(JsPDF: typeof jsPDF, invoiceData: InvoiceData, signatureData?: SignatureData): jsPDF {
    // Create a new jsPDF instance with A4 format
    const doc = new JsPDF({
        orientation: 'portrait',
        unit: 'mm',
        format: 'a4'
    });

    // Set up colors
    const primaryColor = [123, 104, 238]; // #7B68EE
    const textColor = [51, 51, 51]; // #333

    // Money is printed with formatPdfMoney: ASCII-safe symbols for jsPDF's
    // Helvetica, one shared map incl. CAD/JPY, per-currency grouping (ak-ds0q).

    // Page dimensions
    const pageWidth = doc.internal.pageSize.getWidth();
    const margin = 20;
    let yPosition = margin;

    // Add rounded image in top left corner (hardcoded path - replace with your image)
    const logoImagePath = 'img.png'; // Replace with your base64 image
    const logoSize = 25; // Size in mm
    const logoX = margin;
    const logoY = margin;

    try {
        // Add the image (you'll need to replace logoImagePath with your actual image data)
        doc.addImage(logoImagePath, 'PNG', logoX, logoY, logoSize, logoSize);

        // Create rounded corners effect by adding a white border mask
        doc.setDrawColor(255, 255, 255);
        doc.setLineWidth(2);

        // Draw rounded rectangle outline to create the rounded effect
        const radius = 3;
        doc.roundedRect(logoX - 1, logoY - 1, logoSize + 2, logoSize + 2, radius, radius, 'S');

        // Adjust yPosition to account for the logo
        yPosition = Math.max(yPosition, logoY + logoSize + 10);
    } catch (error) {
        console.warn('Failed to add logo image to PDF:', error);
        // Continue without logo if image fails to load
    }

    // Helper function to add text with automatic line breaks
    const addText = (text: string, x: number, y: number, maxWidth?: number) => {
        if (maxWidth) {
            const lines = doc.splitTextToSize(text, maxWidth);
            doc.text(lines, x, y);
            return y + (lines.length * 5); // 5mm line height
        } else {
            doc.text(text, x, y);
            return y + 7; // Single line height
        }
    };

    // Helper function to add right-aligned text
    const addRightAlignedText = (text: string, y: number, maxWidth?: number) => {
        if (maxWidth) {
            const lines = doc.splitTextToSize(text, maxWidth);
            lines.forEach((line: string, index: number) => {
                doc.text(line, pageWidth - margin, y + (index * 5), {align: 'right'});
            });
            return y + (lines.length * 5);
        } else {
            doc.text(text, pageWidth - margin, y, {align: 'right'});
            return y + 7;
        }
    };

    // Add "From" section in top right, parallel to logo - RIGHT ALIGNED
    const fromSectionY = logoY; // Same Y position as logo
    const fromSectionWidth = 80; // Max width for text wrapping

    doc.setFontSize(12);
    doc.setTextColor(primaryColor[0], primaryColor[1], primaryColor[2]);
    doc.text('From:', pageWidth - margin, fromSectionY, {align: 'right'});

    doc.setFontSize(10);
    doc.setTextColor(textColor[0], textColor[1], textColor[2]);
    let fromY = fromSectionY + 7;
    doc.setFont('helvetica', 'bold');
    fromY = addRightAlignedText(invoiceData.from.name, fromY, fromSectionWidth);
    doc.setFont('helvetica', 'normal');

    // Check if email should be hidden
    if (!invoiceData.hiddenCoreFields?.['from.email']) {
        fromY = addRightAlignedText(invoiceData.from.email, fromY, fromSectionWidth);
    }

    fromY = addRightAlignedText(invoiceData.from.address, fromY, fromSectionWidth);

    // Check if phone should be hidden
    if (invoiceData.from.phone && !invoiceData.hiddenCoreFields?.['from.phone']) {
        fromY = addRightAlignedText(invoiceData.from.phone, fromY, fromSectionWidth);
    }

    // Update yPosition to account for both logo and from section
    yPosition = Math.max(yPosition, fromY + 10);

    // Add horizontal separating line below logo and from section
    doc.setDrawColor(primaryColor[0], primaryColor[1], primaryColor[2]);
    doc.setLineWidth(0.5);
    doc.line(margin, yPosition, pageWidth - margin, yPosition);

    yPosition += 15; // Add space after the line

    // Create two columns below the separator line
    const leftColumnWidth = (pageWidth - 3 * margin) / 2;
    const sectionStartY = yPosition;

    // LEFT COLUMN: To section
    doc.setFontSize(12);
    doc.setTextColor(primaryColor[0], primaryColor[1], primaryColor[2]);
    doc.text('To:', margin, sectionStartY);

    doc.setFontSize(10);
    doc.setTextColor(textColor[0], textColor[1], textColor[2]);
    let toY = sectionStartY + 7;
    doc.setFont('helvetica', 'bold');
    toY = addText(invoiceData.to.name, margin, toY, leftColumnWidth);
    doc.setFont('helvetica', 'normal');

    // Check if company should be hidden
    if (invoiceData.to.company && !invoiceData.hiddenCoreFields?.['to.company']) {
        doc.setFont('helvetica', 'italic');
        toY = addText(invoiceData.to.company, margin, toY, leftColumnWidth);
        doc.setFont('helvetica', 'normal');
    }

    // Check if email should be hidden
    if (!invoiceData.hiddenCoreFields?.['to.email']) {
        toY = addText(invoiceData.to.email, margin, toY, leftColumnWidth);
    }

    toY = addText(invoiceData.to.address, margin, toY, leftColumnWidth);

    // RIGHT COLUMN: Invoice details (invoice number, dates, custom fields) - RIGHT ALIGNED
    let detailsY = sectionStartY;

    // Invoice Number
    doc.setFontSize(12);
    const invoiceLabel = 'Invoice#: ';
    const invoiceValue = `${invoiceData.invoiceNumber}`;

    // Calculate total width to position correctly when right-aligned
    doc.setFont('helvetica', 'normal');
    const invoiceLabelWidth = doc.getTextWidth(invoiceLabel);
    doc.setFont('helvetica', 'bold');
    const invoiceValueWidth = doc.getTextWidth(invoiceValue);
    const totalWidth = invoiceLabelWidth + invoiceValueWidth;

    // Draw label in purple
    doc.setTextColor(primaryColor[0], primaryColor[1], primaryColor[2]);
    doc.setFont('helvetica', 'normal');
    doc.text(invoiceLabel, pageWidth - margin - totalWidth, detailsY);

    // Draw value in black (bold)
    doc.setTextColor(textColor[0], textColor[1], textColor[2]);
    doc.setFont('helvetica', 'bold');
    doc.text(invoiceValue, pageWidth - margin - invoiceValueWidth, detailsY);

    detailsY += 8; // spacing

    // Issue Date
    doc.setFontSize(10);
    const issueDateLabel = 'Issue Date: ';
    const issueDateValue = new Date(invoiceData.issueDate).toLocaleDateString();

    // Calculate total width to position correctly when right-aligned
    doc.setFont('helvetica', 'normal');
    const issueDateLabelWidth = doc.getTextWidth(issueDateLabel);
    const issueDateValueWidth = doc.getTextWidth(issueDateValue);
    const issueDateTotalWidth = issueDateLabelWidth + issueDateValueWidth;

    // Draw label in purple
    doc.setTextColor(primaryColor[0], primaryColor[1], primaryColor[2]);
    doc.text(issueDateLabel, pageWidth - margin - issueDateTotalWidth, detailsY);

    // Draw value in black
    doc.setTextColor(textColor[0], textColor[1], textColor[2]);
    doc.text(issueDateValue, pageWidth - margin - issueDateValueWidth, detailsY);

    detailsY += 6; // spacing

    // Due Date
    doc.setFontSize(10);
    const dueDateLabel = 'Due Date: ';
    const dueDateValue = new Date(invoiceData.dueDate).toLocaleDateString();

    // Calculate total width to position correctly when right-aligned
    doc.setFont('helvetica', 'normal');
    const dueDateLabelWidth = doc.getTextWidth(dueDateLabel);
    const dueDateValueWidth = doc.getTextWidth(dueDateValue);
    const dueDateTotalWidth = dueDateLabelWidth + dueDateValueWidth;

    // Draw label in purple
    doc.setTextColor(primaryColor[0], primaryColor[1], primaryColor[2]);
    doc.text(dueDateLabel, pageWidth - margin - dueDateTotalWidth, detailsY);

    // Draw value in black
    doc.setTextColor(textColor[0], textColor[1], textColor[2]);
    doc.text(dueDateValue, pageWidth - margin - dueDateValueWidth, detailsY);

    detailsY += 8; // spacing before custom fields

    // Custom Fields (Additional Information) in right column - RIGHT ALIGNED
    const visibleCustomFields = invoiceData.customFields?.filter(field => !field.hidden) || [];
    if (visibleCustomFields.length > 0) {
        visibleCustomFields.forEach((field) => {
            doc.setFontSize(10);
            const fieldLabel = `${field.key}: `;
            const fieldValue = field.value || '-';

            // Calculate total width to position correctly when right-aligned
            doc.setFont('helvetica', 'normal');
            const fieldLabelWidth = doc.getTextWidth(fieldLabel);
            const fieldValueWidth = doc.getTextWidth(fieldValue);
            const fieldTotalWidth = fieldLabelWidth + fieldValueWidth;

            // Draw label in purple
            doc.setTextColor(primaryColor[0], primaryColor[1], primaryColor[2]);
            doc.text(fieldLabel, pageWidth - margin - fieldTotalWidth, detailsY);

            // Draw value in black
            doc.setTextColor(textColor[0], textColor[1], textColor[2]);
            doc.text(fieldValue, pageWidth - margin - fieldValueWidth, detailsY);

            detailsY += 6; // spacing between fields
        });
    }

    // Set yPosition to the bottom of both columns
    yPosition = Math.max(toY, detailsY) + 15;

    // Items table
    // ak-adlq (5pas): a long item list breaks across pages; each page's part
    // of the table gets its own border and a repeated header row.
    let tableStartY = yPosition;
    const colWidths = [70, 25, 35, 35]; // Description, Qty, Rate, Amount
    const tableWidth = colWidths.reduce((sum, width) => sum + width, 0);
    const tableStartX = margin;

    // Column positions
    const col1X = tableStartX + 2; // Description
    const col2X = tableStartX + colWidths[0]; // Qty
    const col3X = tableStartX + colWidths[0] + colWidths[1]; // Rate
    const col4X = tableStartX + colWidths[0] + colWidths[1] + colWidths[2]; // Amount

    const drawTableHeader = () => {
        doc.setFillColor(245, 245, 245);
        doc.rect(tableStartX, yPosition, tableWidth, 8, 'F');
        doc.setFontSize(10);
        doc.setFont('helvetica', 'bold');
        doc.setTextColor(textColor[0], textColor[1], textColor[2]);
        doc.text('Description', col1X, yPosition + 5.5);
        doc.text('Qty', col2X + colWidths[1] - 2, yPosition + 5.5, {align: 'right'});
        doc.text('Rate', col3X + colWidths[2] - 2, yPosition + 5.5, {align: 'right'});
        doc.text('Amount', col4X + colWidths[3] - 2, yPosition + 5.5, {align: 'right'});
        yPosition += 8;
        doc.setFont('helvetica', 'normal');
    };
    const drawTableFrame = () => {
        doc.setDrawColor(221, 221, 221);
        doc.rect(tableStartX, tableStartY, tableWidth, yPosition - tableStartY);
        let x = tableStartX;
        for (let i = 0; i < colWidths.length - 1; i++) {
            x += colWidths[i];
            doc.line(x, tableStartY, x, yPosition);
        }
    };
    const tablePageBottom = doc.internal.pageSize.getHeight() - margin;

    // Table header
    drawTableHeader();

    // Table rows
    invoiceData.items.forEach((item, index) => {
        // Calculate dynamic row height based on description text wrapping
        const descriptionLines = doc.splitTextToSize(item.description, colWidths[0] - 4);
        const minRowHeight = 8;
        const lineHeight = 5;
        const rowHeight = Math.max(minRowHeight, descriptionLines.length * lineHeight + 4);

        // Next page when this row would cross the bottom margin.
        if (yPosition + rowHeight > tablePageBottom && index > 0) {
            drawTableFrame();
            doc.addPage();
            yPosition = margin;
            tableStartY = yPosition;
            drawTableHeader();
        }

        // Alternate row background
        if (index % 2 === 1) {
            doc.setFillColor(250, 250, 250);
            doc.rect(tableStartX, yPosition, tableWidth, rowHeight, 'F');
        }

        // Description column (with text wrapping)
        doc.text(descriptionLines, col1X, yPosition + 5.5);

        // Qty column (right-aligned)
        doc.text(item.quantity.toString(), col2X + colWidths[1] - 2, yPosition + 5.5, {align: 'right'});

        // Rate column (right-aligned)
        doc.text(formatPdfMoney(item.rate, invoiceData.currency), col3X + colWidths[2] - 2, yPosition + 5.5, {align: 'right'});

        // Amount column (right-aligned)
        doc.text(formatPdfMoney(item.amount, invoiceData.currency), col4X + colWidths[3] - 2, yPosition + 5.5, {align: 'right'});

        yPosition += rowHeight;
    });

    // Table border + vertical lines (for the last page's part of the table)
    drawTableFrame();

    yPosition += 15;

    // Totals section (ak-adlq: moved to the next page when it wouldn't fit, ~30mm)
    if (yPosition + 30 > tablePageBottom) {
        doc.addPage();
        yPosition = margin + 5;
    }
    const totalsX = pageWidth - margin - 60;

    doc.setFontSize(10);
    doc.text(`Subtotal:`, totalsX, yPosition);
    doc.text(formatPdfMoney(invoiceData.subtotal, invoiceData.currency), pageWidth - margin, yPosition, {align: 'right'});

    if (invoiceData.tax && invoiceData.tax.rate > 0) {
        yPosition += 6;
        doc.text(`Tax (${invoiceData.tax.rate}%):`, totalsX, yPosition);
        doc.text(formatPdfMoney(invoiceData.tax.amount, invoiceData.currency), pageWidth - margin, yPosition, {align: 'right'});
    }

    yPosition += 8;
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(12);
    doc.setTextColor(primaryColor[0], primaryColor[1], primaryColor[2]);

    // Total line
    doc.setDrawColor(primaryColor[0], primaryColor[1], primaryColor[2]);
    doc.setLineWidth(0.5);
    doc.line(totalsX, yPosition - 2, pageWidth - margin, yPosition - 2);

    doc.text(`Total:`, totalsX, yPosition + 3);
    doc.text(formatPdfMoney(invoiceData.total, invoiceData.currency), pageWidth - margin, yPosition + 3, {align: 'right'});

    // ── Footer block: Notes + Terms + Signature (kept together) ──────────
    const pageHeight = doc.internal.pageSize.getHeight();
    const bottomMargin = 20;
    const maxY = pageHeight - bottomMargin;
    const usingCustomY = signatureData?.y !== undefined;
    const sigH = signatureData?.height || 20;
    const lineHeight = 5;
    const contentWidth = pageWidth - 2 * margin;

    // Pre-calculate how much vertical space the footer block needs
    doc.setFontSize(10);
    doc.setFont('helvetica', 'normal');

    let notesHeight = 0;
    if (invoiceData.notes) {
        const notesLines = doc.splitTextToSize(invoiceData.notes, contentWidth);
        notesHeight = 7 + notesLines.length * lineHeight + 5; // label + text + gap
    }

    let termsHeight = 0;
    if (invoiceData.terms) {
        const termsLines = doc.splitTextToSize(invoiceData.terms, contentWidth);
        termsHeight = 7 + termsLines.length * lineHeight;
    }

    const signatureBlockHeight = 7 + sigH + 5; // label + image/line
    const footerHeight = notesHeight + termsHeight + 15 + signatureBlockHeight; // 15 = pre-sig gap

    // Default spacing values (compressible)
    const defaultPostTotals = 20;
    const defaultPreSignature = 15;
    const defaultPostNotes = 5;
    const totalDefaultGaps = defaultPostTotals + defaultPreSignature + defaultPostNotes;
    const minGapScale = 0.15; // Compress gaps down to 15% at most

    const remainingSpace = maxY - yPosition;
    const spaceNeeded = defaultPostTotals + footerHeight;

    let postTotalsGap = defaultPostTotals;
    let postNotesGap = defaultPostNotes;
    let preSignatureGap = defaultPreSignature;

    if (remainingSpace >= spaceNeeded) {
        // Fits normally — use default spacing
    } else if (remainingSpace >= spaceNeeded * 0.4) {
        // Between 40-100%: compress gaps proportionally to make it fit
        const deficit = spaceNeeded - remainingSpace;
        const scale = Math.max(minGapScale, 1 - deficit / totalDefaultGaps);
        postTotalsGap = defaultPostTotals * scale;
        postNotesGap = defaultPostNotes * scale;
        preSignatureGap = defaultPreSignature * scale;
    } else {
        // Less than 40% remaining — overflow all to next page
        doc.addPage();
        yPosition = margin;
        postTotalsGap = defaultPostTotals;
    }

    yPosition += postTotalsGap;

    // Draw Notes
    if (invoiceData.notes) {
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(10);
        doc.setTextColor(textColor[0], textColor[1], textColor[2]);
        doc.text('Notes:', margin, yPosition);
        doc.setFont('helvetica', 'normal');
        yPosition = addText(invoiceData.notes, margin, yPosition + 6, contentWidth);
        yPosition += postNotesGap;
    }

    // Draw Terms
    if (invoiceData.terms) {
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(10);
        doc.setTextColor(textColor[0], textColor[1], textColor[2]);
        doc.text('Terms & Conditions:', margin, yPosition);
        doc.setFont('helvetica', 'normal');
        yPosition = addText(invoiceData.terms, margin, yPosition + 6, contentWidth);
    }

    // Draw Signature
    yPosition += preSignatureGap;

    doc.setFontSize(10);
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(textColor[0], textColor[1], textColor[2]);
    doc.text('Authorized Signature:', margin, yPosition);

    if (signatureData?.signatureUrl) {
        try {
            const signatureX = signatureData.x !== undefined ? signatureData.x : margin;
            const signatureY = usingCustomY ? signatureData.y! : yPosition + 5;
            const signatureWidth = signatureData.width || 50;
            const format = signatureImageFormat(signatureData.signatureUrl);
            if (!format) throw new Error('unsupported signature image type');
            doc.addImage(signatureData.signatureUrl, format, signatureX, signatureY, signatureWidth, sigH);
        } catch (error) {
            // ak-texp (audit ak-38wg P1): a signed PDF without its signature
            // must not be produced. This used to draw a blank line and carry
            // on, so the "unsigned" PDF downloaded and the invoice was then
            // marked Signed. Fail instead; callers show the error and never
            // record the seal.
            throw new SignatureEmbedError(error);
        }
    } else {
        doc.setDrawColor(textColor[0], textColor[1], textColor[2]);
        doc.setLineWidth(0.5);
        doc.line(margin, yPosition + 15, margin + 60, yPosition + 15);
    }

    return doc;
}

/**
 * Generate local PDF fallback using jsPDF when backend is unavailable.
 */
export async function generateInvoicePDFLocal(invoiceData: InvoiceData): Promise<Blob> {
    const {jsPDF: JsPDF} = await import('jspdf');
    const doc = generatePDFCore(JsPDF, invoiceData);
    const pdfBlob = doc.output('blob');
    return Promise.resolve(pdfBlob);
}

/**
 * Sign invoice PDF with signature data (local generation with new format).
 */
export async function signInvoicePDFLocal(
    invoiceData: InvoiceData,
    signatureData: SignatureData
): Promise<Blob> {
    const {jsPDF: JsPDF} = await import('jspdf');
    const doc = generatePDFCore(JsPDF, invoiceData, signatureData);
    const pdfBlob = doc.output('blob');
    return Promise.resolve(pdfBlob);
}

// Signature management endpoints

/**
 * Upload new signature image.
 */
export async function uploadSignature(
    signatureFile: File
): Promise<UploadSignatureResponse> {
    const formData = new FormData();
    formData.append('signature', signatureFile);

    const options = withRequestId('api/freelance/signatures/upload', withCacheCleared());
    const response = await queueRequest(() =>
        axios.post('freelance/signatures', formData, {
            ...options,
            headers: {
                'Content-Type': 'multipart/form-data',
            },
        })
    );
    // ak-ds0q: the BE wraps the record ({signature: {...}}, no image data).
    return (response.data?.signature ?? response.data) as UploadSignatureResponse;
}

/**
 * Fetch all user signatures.
 */
export async function fetchUserSignatures(): Promise<Signature[]> {
    const options = withRequestId('api/freelance/signatures', withCacheCleared());
    const response = await queueRequest(() =>
        axios.get('freelance/signatures', options)
    );
    return response.data;
}

/**
 * Fetch the default signature (is_default=true, or first available).
 */
export async function fetchDefaultSignature(): Promise<Signature | null> {
    try {
        const signatures = await fetchUserSignatures();
        if (signatures.length === 0) return null;
        const defaultSig = signatures.find(s => s.is_default);
        return defaultSig || signatures[0];
    } catch {
        return null;
    }
}

/**
 * Set a signature as default.
 */
export async function setDefaultSignature(signatureId: string): Promise<void> {
    const options = withRequestId(`api/freelance/signatures/${signatureId}/default`, withCacheCleared());
    await queueRequest(() =>
        axios.put(`freelance/signatures/${signatureId}/default`, {}, options)
    );
}

/**
 * Delete a signature.
 */
export async function deleteSignature(signatureId: string): Promise<DeleteSignatureResponse> {
    const options = withRequestId(`api/freelance/signatures/${signatureId}/delete`, withCacheCleared());
    const response = await queueRequest(() =>
        axios.delete(`freelance/signatures/${signatureId}`, options)
    );
    return response.data;
}


/**
 * Sign invoice PDF with signature data (backend API call - legacy).
 */
export async function signInvoicePDF(
    invoiceId: string,
    signatureData: SignatureData
): Promise<Blob> {
    const options = withRequestId(`api/freelance/invoices/${invoiceId}/sign`, {
        responseType: 'blob'
    });
    const response = await queueRequest(() =>
        axios.post(`freelance/invoices/${invoiceId}/sign`, signatureData, options)
    );
    return response.data;
}

// Customer management endpoints

/**
 * Fetch all customers for the authenticated user.
 */
export async function fetchCustomers(
    page = 1,
    limit = 10,
    search = ''
): Promise<FetchCustomersResponse> {
    const params: Record<string, string | number> = {page, limit};
    if (search) {
        params.search = search;
    }

    const options = withRequestId('api/freelance/customers', withCacheCleared({
        params
    }));
    const response = await queueRequest(() =>
        axios.get('freelance/customers', options)
    );
    return response.data;
}

/**
 * Fetch a single customer by ID.
 */
export async function fetchCustomerById(customerId: string): Promise<Customer> {
    const options = withRequestId(`api/freelance/customers/${customerId}`, withCacheCleared());
    const response = await queueRequest(() =>
        axios.get(`freelance/customers/${customerId}`, options)
    );
    return response.data.customer;
}

/**
 * Create a new customer.
 */
export async function createCustomer(customerData: CreateCustomerRequest): Promise<CreateCustomerResponse> {
    const options = withRequestId('api/freelance/customers/create', withCacheCleared());
    const response = await queueRequest(() =>
        axios.post('freelance/customers', customerData, options)
    );
    return response.data;
}

/**
 * ak-mv9b (BE ak-oeb5): the stored seller profile, or null when none is
 * saved yet. Not cached: it decides what every invoice is stamped with.
 */
export async function fetchSellerProfile(): Promise<SellerProfile | null> {
    const response = await queueRequest(() => axios.get('freelance/seller-profile', {cache: false}));
    return readProfile(response.data);
}

/**
 * ak-mv9b: save a partial profile (only the changed keys; null clears).
 * 400 {error} carries a client-safe sentence (never the submitted value).
 */
export async function saveSellerProfile(patch: Partial<Record<ProfileKey, string | null>>): Promise<SellerProfile | null> {
    const response = await queueRequest(() => axios.put('freelance/seller-profile', patch, {cache: false}));
    return readProfile(response.data);
}

/**
 * Update existing customer.
 */
export async function updateCustomer(
    customerId: string,
    customerData: UpdateCustomerRequest
): Promise<UpdateCustomerResponse> {
    const options = withRequestId(`api/freelance/customers/${customerId}`, withCacheCleared());
    const response = await queueRequest(() =>
        axios.put(`freelance/customers/${customerId}`, customerData, options)
    );
    return response.data;
}

/**
 * Delete customer.
 */
export async function deleteCustomer(customerId: string): Promise<DeleteCustomerResponse> {
    const options = withRequestId(`api/freelance/customers/${customerId}/delete`, withCacheCleared());
    const response = await queueRequest(() =>
        axios.delete(`freelance/customers/${customerId}`, options)
    );
    return response.data;
}

/**
 * Update customer's default invoice template.
 */
export async function updateCustomerTemplate(
    customerId: string,
    template: Partial<InvoiceData>
): Promise<UpdateCustomerTemplateResponse> {
    const options = withRequestId(`api/freelance/customers/${customerId}/template`, withCacheCleared());
    const response = await queueRequest(() =>
        axios.put(`freelance/customers/${customerId}/template`, {template}, options)
    );
    return response.data;
}

// Template management endpoints

/**
 * Fetch all invoice templates for the authenticated user.
 */
export async function fetchInvoiceTemplates(): Promise<InvoiceTemplate[]> {
    const options = withRequestId('api/freelance/templates', withCacheCleared());
    const response = await queueRequest(() =>
        axios.get('freelance/templates', options)
    );
    return response.data.templates;
}

/**
 * Save new invoice template.
 */
export async function saveInvoiceTemplate(
    templateName: string,
    invoiceData: InvoiceData,
    customerId?: string,
    isCustomerDefault?: boolean
): Promise<CreateTemplateResponse> {
    const options = withRequestId('api/freelance/templates/create', withCacheCleared());
    const response = await queueRequest(() =>
        axios.post('freelance/templates', {
            name: templateName,
            templateData: invoiceData,
            customerId,
            isCustomerDefault
        }, options)
    );
    return response.data;
}

/**
 * Update existing invoice template.
 */
export async function updateInvoiceTemplate(
    templateId: string,
    templateData: Partial<InvoiceTemplate>
): Promise<UpdateTemplateResponse> {
    const options = withRequestId(`api/freelance/templates/${templateId}`, withCacheCleared());
    const response = await queueRequest(() =>
        axios.put(`freelance/templates/${templateId}`, templateData, options)
    );
    return response.data;
}

/**
 * Delete invoice template.
 */
export async function deleteInvoiceTemplate(templateId: string): Promise<DeleteTemplateResponse> {
    const options = withRequestId(`api/freelance/templates/${templateId}/delete`, withCacheCleared());
    const response = await queueRequest(() =>
        axios.delete(`freelance/templates/${templateId}`, options)
    );
    return response.data;
}

// Customer email linking endpoints

/**
 * Fetch emails linked to a customer.
 */
export async function fetchCustomerEmails(customerId: string): Promise<CustomerEmailLink[]> {
    const options = withRequestId(`api/freelance/customers/${customerId}/emails`, withCacheCleared());
    const response = await queueRequest(() =>
        axios.get(`freelance/customers/${customerId}/emails`, options)
    );
    return response.data.emails;
}

/**
 * Link an email to a customer.
 */
export async function linkEmailToCustomer(customerId: string, emailId: number): Promise<CustomerEmailLink> {
    const options = withRequestId(`api/freelance/customers/${customerId}/emails/link`, withCacheCleared());
    const response = await queueRequest(() =>
        axios.post(`freelance/customers/${customerId}/emails`, { email_id: emailId }, options)
    );
    return response.data.link;
}

/**
 * Unlink an email from a customer.
 */
export async function unlinkEmailFromCustomer(customerId: string, emailId: number): Promise<void> {
    const options = withRequestId(`api/freelance/customers/${customerId}/emails/${emailId}/unlink`, withCacheCleared());
    await queueRequest(() =>
        axios.delete(`freelance/customers/${customerId}/emails/${emailId}`, options)
    );
}

/**
 * Search processed emails by query string (for manual linking).
 */
export async function searchProcessedEmails(query: string): Promise<ProcessedEmail[]> {
    const options = withRequestId('api/freelance/emails/search', withCacheCleared({
        params: { q: query }
    }));
    const response = await queueRequest(() =>
        axios.get('freelance/emails/search', options)
    );
    return response.data.emails;
}

/**
 * Batch re-link all processed emails to matching customers.
 */
export async function batchRelinkEmails(): Promise<{ message: string; linked: number }> {
    const options = withRequestId('api/freelance/emails/batch-relink', withCacheCleared());
    const response = await queueRequest(() =>
        axios.post('freelance/emails/batch-relink', {}, options)
    );
    return response.data;
}
/**
 * ak-0und F35 (contract BE ak-dxh0): record ONE payment against an invoice.
 * Appends (never replaces); the server converts to INR and recomputes the
 * status. `nonce` makes retries idempotent. Resolves with status + body for
 * every HTTP answer (incl. 4xx/5xx) so the dialog can map error_code;
 * rejects only without a response.
 */
export async function recordInvoicePayment(
    invoiceId: string,
    body: PaymentRequest,
): Promise<{status: number; data: unknown}> {
    return queueRequest(() =>
        axios
            .post(`freelance/invoices/${encodeURIComponent(invoiceId)}/payments`, body,
                withRequestId(`api/freelance/invoices/${invoiceId}/payments`, withCacheCleared()))
            .then((res) => ({status: res.status, data: res.data}))
            .catch((err) => {
                if (err?.response) return {status: err.response.status, data: err.response.data};
                throw err;
            })
    );
}

// ── ak-eke8 (BE ak-metr): payments ledger + receivables ageing ─────────────
// Raw {status, data} like recordInvoicePayment: callers read the error_code
// (STALE_BALANCE carries the current summary) via utils/invoiceLedger.

/** GET the invoice's payments ledger (invoice id or number). */
export async function fetchInvoicePayments(invoiceRef: string): Promise<{status: number; data: unknown}> {
    return queueRequest(() =>
        axios
            .get(`freelance/invoices/${encodeURIComponent(invoiceRef)}/payments`,
                withRequestId(`api/freelance/invoices/${invoiceRef}/payments/list`, withCacheCleared()))
            .then((res) => ({status: res.status, data: res.data}))
            .catch((err) => {
                if (err?.response) return {status: err.response.status, data: err.response.data};
                throw err;
            })
    );
}

/** DELETE one payment; send what the user saw paid (409 STALE_BALANCE when it moved). */
export async function undoInvoicePayment(
    invoiceId: string,
    paymentId: string,
    body: {expectedPaid: number; expectedPaymentCount?: number; expectedOutstanding?: number},
): Promise<{status: number; data: unknown}> {
    return queueRequest(() =>
        axios
            .delete(`freelance/invoices/${encodeURIComponent(invoiceId)}/payments/${encodeURIComponent(paymentId)}`, {
                ...withCacheCleared(),
                data: body,
            })
            .then((res) => ({status: res.status, data: res.data}))
            .catch((err) => {
                if (err?.response) return {status: err.response.status, data: err.response.data};
                throw err;
            })
    );
}

// ── ak-ehv8 (BE ak-elax): shared bank reference + split suggestion ─────────
// Raw {status, data} like the calls above; utils/bankReference reads them.

const rawAnswer = (p: Promise<{status: number; data: unknown}>) =>
    p.catch((err) => {
        if (err?.response) return {status: err.response.status as number, data: err.response.data as unknown};
        throw err;
    });

/** PUT a payment's bank reference (null clears) → the invoice payments summary. */
export async function setPaymentBankReference(
    invoiceId: string,
    paymentId: string,
    bankReference: string | null,
): Promise<{status: number; data: unknown}> {
    return queueRequest(() => rawAnswer(
        axios
            .put(`freelance/invoices/${encodeURIComponent(invoiceId)}/payments/${encodeURIComponent(paymentId)}/bank-reference`,
                {bankReference}, withCacheCleared())
            .then((res) => ({status: res.status, data: res.data as unknown})),
    ));
}

/** GET every payment carrying this reference (case- and space-folded match). */
export async function fetchPaymentsByReference(ref: string): Promise<{status: number; data: unknown}> {
    return queueRequest(() => rawAnswer(
        axios
            // # / : are legal in a reference: always encode the query value.
            .get(`freelance/payments/by-reference?ref=${encodeURIComponent(ref)}`, withCacheCleared())
            .then((res) => ({status: res.status, data: res.data as unknown})),
    ));
}

/** GET the read-only oldest-due-first split of one credit across a customer's open invoices. */
export async function fetchSplitSuggestion(
    customerId: string,
    amount: number,
    currency: string,
    tdsRate?: string,
): Promise<{status: number; data: unknown}> {
    // ak-kb2h (q2f6): tdsRate only when given (INR); the server never applies a default to the split.
    const q = `customerId=${encodeURIComponent(customerId)}&amount=${encodeURIComponent(String(amount))}&currency=${encodeURIComponent(currency)}`
        + (tdsRate ? `&tdsRate=${encodeURIComponent(tdsRate)}` : "");
    return queueRequest(() => rawAnswer(
        axios
            .get(`freelance/payments/split-suggestion?${q}`, withCacheCleared())
            .then((res) => ({status: res.status, data: res.data as unknown})),
    ));
}

/** GET receivables ageing (as of today IST unless given). */
export async function fetchReceivablesAgeing(asOf?: string, currency?: string): Promise<unknown> {
    const params: Record<string, string> = {};
    if (asOf) params.as_of = asOf;
    if (currency) params.currency = currency;
    const response = await queueRequest(() =>
        axios.get('freelance/receivables/ageing', withRequestId('api/freelance/receivables/ageing', withCacheCleared({params})))
    );
    return response.data;
}

// ── ak-8bt3 (BE ak-71dv 12a): the "signed" seal ────────────────────────────
// Signing is browser-side, so after a REAL signed download (never a preview)
// the FE records it: POST /freelance/invoices/<id>/signed, no body,
// idempotent; 200 {invoice} | 404 INVOICE_NOT_FOUND | 409 AMBIGUOUS_INVOICE.
// Best-effort: the PDF already exists, so a failure is a soft warning.
export async function markInvoiceSigned(
    invoice: Pick<InvoiceData, "id" | "invoiceNumber">,
): Promise<{invoice?: InvoiceData; warning?: string}> {
    const path = signedMarkPath(invoice);
    if (!path) return {warning: signedMarkErrorCopy(undefined)};
    try {
        const res = await queueRequest(() =>
            axios.post(path, undefined, withRequestId("api/freelance/invoices/signed", withCacheCleared()))
        );
        const updated = (res.data as {invoice?: InvoiceData} | null)?.invoice;
        return updated ? {invoice: updated} : {};
    } catch (err) {
        const code = (err as {response?: {data?: {error_code?: unknown}}})?.response?.data?.error_code;
        return {warning: signedMarkErrorCopy(code)};
    }
}

/** ak-kb2h (BE ak-q2f6 + ak-dbm3): one Indian FY's income summary, JSON (GET /freelance/reports/fy-summary). */
export async function fetchFySummary(fy?: number): Promise<unknown> {
    const params: Record<string, string> = {format: 'json'};
    if (fy !== undefined) params.fy = String(fy);
    const response = await queueRequest(() =>
        axios.get('freelance/reports/fy-summary', withRequestId('api/freelance/reports/fy-summary', withCacheCleared({params})))
    );
    return response.data;
}

/** ak-kb2h (BE ak-q2f6 per-client TDS base): suggested TDS for a bank credit on an invoice (read-only pre-fill). */
export async function fetchTdsSuggestion(invoiceId: string, query: {bankCredit: string; tdsRate?: string}): Promise<unknown> {
    const params: Record<string, string> = {bankCredit: query.bankCredit};
    if (query.tdsRate !== undefined) params.tdsRate = query.tdsRate;
    const response = await queueRequest(() =>
        axios.get(`freelance/invoices/${encodeURIComponent(invoiceId)}/tds-suggestion`,
            withRequestId(`api/freelance/invoices/${invoiceId}/tds-suggestion`, withCacheCleared({params})))
    );
    return response.data;
}
