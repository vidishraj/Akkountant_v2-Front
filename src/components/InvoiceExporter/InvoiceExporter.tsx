import {useState} from "react";
// ak-7am7: xlsx (~560 KB) loads on Download, not with the Freelance chunk.
import type {WorkSheet} from "xlsx";
import {fetchAllInvoices} from "../../services/freelanceService";
import {InvoiceData} from "../../utils/interfaces";
import {useMessage} from "../../contexts/MessageContext";
import {invoicesInRange, rangeForPreset, type RangePreset} from "../../utils/freelanceDashboardView";
import ownStyles from "./InvoiceExporter.module.scss";
import {paymentRows as recordedPaymentRows, receiptColumns} from "../../utils/invoiceExport";

/**
 * ak-mm8r (design: Freelance.dc.html › Export): one card — subtitle, This FY /
 * Prev FY / This month quick ranges, From/To, and a single "Download .xlsx"
 * that fetches and writes the workbook in one step. The workbook itself
 * (Invoices / Line Items / Payment Breakdown sheets) is unchanged.
 */
const QUICK: {key: RangePreset; label: string}[] = [
    {key: "currentFY", label: "This FY"},
    {key: "previousFY", label: "Prev FY"},
    {key: "thisMonth", label: "This month"},
];

const InvoiceExporter = () => {
    const initial = rangeForPreset("currentFY", new Date());
    const [dateFrom, setDateFrom] = useState(initial?.start ?? "");
    const [dateTo, setDateTo] = useState(initial?.end ?? "");
    const [loading, setLoading] = useState(false);
    const {setPayload} = useMessage();

    const rangeOk = !!dateFrom && !!dateTo && dateFrom <= dateTo;

    const applyQuick = (key: RangePreset) => {
        const r = rangeForPreset(key, new Date());
        if (!r) return;
        setDateFrom(r.start);
        setDateTo(r.end);
    };

    const handleDownload = async () => {
        if (!rangeOk) {
            setPayload({type: "error", message: "Pick a From date on or before the To date"});
            return;
        }
        try {
            setLoading(true);
            // Fetch all invoices (paginate since backend caps at 100)
            let allInvoices: InvoiceData[] = [];
            let page = 1;
            let hasMore = true;
            while (hasMore) {
                const resp = await fetchAllInvoices(page, 100, undefined, 'issue_date', 'asc');
                allInvoices = allInvoices.concat(resp.invoices);
                hasMore = resp.invoices.length > 0 && allInvoices.length < resp.total_count;
                page++;
            }
            const filtered = invoicesInRange(allInvoices, dateFrom, dateTo);
            if (filtered.length === 0) {
                setPayload({type: "info", message: "No invoices found in this date range"});
                return;
            }
            await writeWorkbook(filtered, dateFrom, dateTo);
            setPayload({type: "success", message: `Exported ${filtered.length} invoice${filtered.length === 1 ? "" : "s"}`});
        } catch {
            setPayload({type: "error", message: "Failed to export invoices"});
        } finally {
            setLoading(false);
        }
    };

    return (
        <section className={ownStyles.card} data-screen-label="Export">
            <div className={ownStyles.head}>
                <i className={`ph ph-microsoft-excel-logo ${ownStyles.icon}`} aria-hidden="true"/>
                <span className={ownStyles.title}>Export Invoices to Excel</span>
            </div>
            <span className={ownStyles.sub}>
                Every invoice issued in the range, one row each, amounts in their original currency.
            </span>
            <div className={ownStyles.quick}>
                {QUICK.map((q) => (
                    <button key={q.key} type="button" className={ownStyles.chip} onClick={() => applyQuick(q.key)}>
                        {q.label}
                    </button>
                ))}
            </div>
            <div className={ownStyles.dates}>
                <div className="field">
                    <label htmlFor="exp-from">From Date</label>
                    <input id="exp-from" className="input" type="date" value={dateFrom} max={dateTo || undefined}
                           onChange={(e) => setDateFrom(e.target.value)}/>
                </div>
                <div className="field">
                    <label htmlFor="exp-to">To Date</label>
                    <input id="exp-to" className="input" type="date" value={dateTo} min={dateFrom || undefined}
                           onChange={(e) => setDateTo(e.target.value)}/>
                </div>
            </div>
            <button
                type="button"
                className={`btn btn-primary ${ownStyles.download}`}
                onClick={handleDownload}
                disabled={loading || !rangeOk}
            >
                <i className={`ph ${loading ? "ph-circle-notch" : "ph-download-simple"}`} aria-hidden="true"/>
                {loading ? "Preparing…" : "Download .xlsx"}
            </button>
        </section>
    );
};

async function writeWorkbook(filteredInvoices: InvoiceData[], dateFrom: string, dateTo: string): Promise<void> {
    const XLSX = await import("xlsx");
    // Build summary rows — one row per invoice
    const summaryRows = filteredInvoices.map(inv => ({
        "Invoice #": inv.invoiceNumber,
        "Project": inv.projectName,
        "Status": inv.status || "draft",
        "Issue Date": inv.issueDate,
        "Due Date": inv.dueDate,
        "Currency": inv.currency,
        "From Name": inv.from.name,
        "From Email": inv.from.email,
        "From Address": inv.from.address,
        "From Phone": inv.from.phone || "",
        "To Name": inv.to.name,
        "To Email": inv.to.email,
        "To Company": inv.to.company || "",
        "To Address": inv.to.address,
        "Subtotal": inv.subtotal,
        "Tax Rate (%)": inv.tax?.rate || 0,
        "Tax Amount": inv.tax?.amount || 0,
        "Total": inv.total,
        // ak-texp: every recorded payment (server totals), not just the first.
        ...receiptColumns(inv),
        // Legacy single-payment fields: the server fills these from the
        // FIRST payment only, so they are labelled as such.
        "First Payment Method": inv.payment?.paymentMethod || "",
        "First Payment Amount": inv.payment?.amountReceived || "",
        "First Payment Date": inv.payment?.paymentDate || "",
        "First Payment Notes": inv.payment?.notes || "",
        "Notes": inv.notes || "",
        "Terms": inv.terms || "",
    }));

    // Build line items — one row per item
    const itemRows: Record<string, string | number>[] = [];
    filteredInvoices.forEach(inv => {
        inv.items.forEach((item, idx) => {
            itemRows.push({
                "Invoice #": inv.invoiceNumber,
                "Project": inv.projectName,
                "Currency": inv.currency,
                "Item #": idx + 1,
                "Description": item.description,
                "Quantity": item.quantity,
                "Rate": item.rate,
                "Amount": item.amount,
            });
        });
    });

    // Build payment breakdown rows
    const paymentRows: Record<string, string | number>[] = [];
    filteredInvoices.forEach(inv => {
        if (inv.payment?.breakdown) {
            Object.entries(inv.payment.breakdown).forEach(([key, val]) => {
                paymentRows.push({
                    "Invoice #": inv.invoiceNumber,
                    "Payment Component": key,
                    "Amount": val,
                    "Currency": inv.currency,
                });
            });
        }
    });

    const receiptRows = filteredInvoices.flatMap(recordedPaymentRows);

    const wb = XLSX.utils.book_new();

    const wsSummary = XLSX.utils.json_to_sheet(summaryRows);
    autoFitColumns(wsSummary, summaryRows);
    XLSX.utils.book_append_sheet(wb, wsSummary, "Invoices");

    const wsItems = XLSX.utils.json_to_sheet(itemRows);
    autoFitColumns(wsItems, itemRows);
    XLSX.utils.book_append_sheet(wb, wsItems, "Line Items");

    if (receiptRows.length > 0) {
        const wsReceipts = XLSX.utils.json_to_sheet(receiptRows);
        autoFitColumns(wsReceipts, receiptRows);
        XLSX.utils.book_append_sheet(wb, wsReceipts, "Payments");
    }

    if (paymentRows.length > 0) {
        const wsPayments = XLSX.utils.json_to_sheet(paymentRows);
        autoFitColumns(wsPayments, paymentRows);
        XLSX.utils.book_append_sheet(wb, wsPayments, "Payment Breakdown");
    }

    const filename = `invoices_${dateFrom}_to_${dateTo}.xlsx`;
    XLSX.writeFile(wb, filename);
}

function autoFitColumns(ws: WorkSheet, data: Record<string, unknown>[]) {
    if (data.length === 0) return;
    const cols = Object.keys(data[0]);
    ws['!cols'] = cols.map(key => {
        const maxLen = Math.max(
            key.length,
            ...data.map(row => String(row[key] ?? "").length)
        );
        return {wch: Math.min(maxLen + 2, 50)};
    });
}

export default InvoiceExporter;
