import React, {useEffect, useRef, useState} from "react";
import {moneyFixed} from "../WealthDigest/formatters.ts";
import {
    fetchAllInvoices,
    fetchUserSignatures,
    uploadSignature,
    deleteSignature,
    signInvoicePDFLocal,
    setDefaultSignature,
    markInvoiceSigned,
} from "../../services/freelanceService";
import {SignatureData, InvoiceData, Signature} from "../../utils/interfaces";
import {useMessage} from "../../contexts/MessageContext";
import useModalA11y from "../../hooks/useModalA11y";
import ownStyles from "./InvoiceSigner.module.scss";
import {SignatureLibraryPanel, SignLegalPanel} from "../SignatureLibrary/SignatureLibrary";
import {signatureDataUrl, uploadedSignatureUrl} from "../../utils/signatureUrl";
import {sameInvoice} from "../../utils/invoiceSigned";
import SignaturePlacer from "./SignaturePlacer";

const InvoiceSigner = () => {
    const [signatures, setSignatures] = useState<Signature[]>([]);
    const [selectedSignature, setSelectedSignature] = useState<string>("");
    const [invoices, setInvoices] = useState<InvoiceData[]>([]);
    const [selectedInvoice, setSelectedInvoice] = useState<string>("");
    const [signaturePosition, setSignaturePosition] = useState({x: 20, y: 250, width: 50, height: 20});
    const [loading, setLoading] = useState(false);
    const [uploading, setUploading] = useState(false);
    const [previewUrl, setPreviewUrl] = useState<string | null>(null);
    const [deletingSignature, setDeletingSignature] = useState<string | null>(null);
    // ak-0und F30: "I have reviewed this document" gates Apply.
    const [agreed, setAgreed] = useState(false);
    // ak-17w0: destructive-gate state for signature delete. Replaces
    // the pre-ak-17w0 window.confirm path. Shape matches ak-9aqn /
    // ak-c453 / FE-10 destructive gates (role="alertdialog" +
    // ph-warning kicker + useModalA11y focus-trap + .confirmYesDestructive).
    const [deleteConfirmSignature, setDeleteConfirmSignature] = useState<{id: string; signature: Signature} | null>(null);
    const deleteDialogRef = useRef<HTMLDivElement>(null);
    useModalA11y({
        open: deleteConfirmSignature !== null,
        panelRef: deleteDialogRef as React.RefObject<HTMLElement>,
        onBack: () => setDeleteConfirmSignature(null),
    });
    // Inline Esc per useModalA11y's caller-defined-policy.
    useEffect(() => {
        if (!deleteConfirmSignature) return;
        const onKey = (e: KeyboardEvent) => {
            if (e.key === "Escape") setDeleteConfirmSignature(null);
        };
        document.addEventListener("keydown", onKey);
        return () => document.removeEventListener("keydown", onKey);
    }, [deleteConfirmSignature]);
    const {setPayload} = useMessage();

    const MAX_SIGNATURES = 3;

    const getSignatureDataUrl = signatureDataUrl;

    useEffect(() => {
        loadSignatures();
        loadInvoices();
    }, []);

    useEffect(() => {
        if (previewUrl) {
            URL.revokeObjectURL(previewUrl);
            setPreviewUrl(null);
        }
        // A different invoice or signature needs a fresh review.
        setAgreed(false);
    }, [selectedInvoice, selectedSignature]);

    useEffect(() => {
        return () => {
            if (previewUrl) URL.revokeObjectURL(previewUrl);
        };
    }, [previewUrl]);

    // null = the list failed to load (an error toast is already showing).
    const loadSignatures = async (): Promise<Signature[] | null> => {
        try {
            const fetchedSignatures = await fetchUserSignatures();
            setSignatures(fetchedSignatures);
            if (fetchedSignatures.length > 0 && !selectedSignature) {
                // Prefer default signature
                const defaultSig = fetchedSignatures.find(s => s.is_default);
                setSelectedSignature(getSignatureDataUrl(defaultSig || fetchedSignatures[0]));
            }
            return fetchedSignatures;
        } catch (error) {
            console.error("Error loading signatures:", error);
            setPayload({type: "error", message: "Failed to load signatures from server"});
            return null;
        }
    };

    const loadInvoices = async () => {
        try {
            const {invoices: fetchedInvoices} = await fetchAllInvoices(1, 100);
            setInvoices(fetchedInvoices);
        } catch (error) {
            setPayload({type: "error", message: "Failed to load invoices. Backend connection required."});
            console.error("Invoice loading error:", error);
        }
    };

    // ak-0und: one upload path for both Upload and Draw (same checks + limit).
    const handleFileUpload = async (file: File) => {
        if (signatures.length >= MAX_SIGNATURES) {
            setPayload({type: "error", message: `You can only have up to ${MAX_SIGNATURES} signatures. Please delete one before uploading a new one.`});
            return;
        }
        if (!file.type.startsWith("image/")) {
            setPayload({type: "error", message: "Please upload an image file (PNG, JPG, etc.)"});
            return;
        }
        if (file.size > 5 * 1024 * 1024) {
            setPayload({type: "error", message: "File size must be less than 5MB"});
            return;
        }
        try {
            setUploading(true);
            const uploadResponse = await uploadSignature(file);
            // ak-ds0q: the upload response has no image; select it from the refreshed list.
            const list = await loadSignatures();
            if (list === null) {
                // Review minor: don't overwrite the load error with a plain success.
                setPayload({type: "error", message: "Signature uploaded, but the list couldn't be refreshed. Reload to see it."});
            } else {
                const url = uploadedSignatureUrl(list, uploadResponse);
                if (url) setSelectedSignature(url);
                setPayload({type: "success", message: "Signature uploaded"});
            }
        } catch (error) {
            setPayload({type: "error", message: "Failed to upload signature to server"});
            console.error("Signature upload error:", error);
        } finally {
            setUploading(false);
        }
    };

    // ak-17w0: two-phase delete — opens Nocturne destructive gate.
    const handleDeleteSignature = (signatureId: string, signature: Signature) => {
        setDeleteConfirmSignature({id: signatureId, signature});
    };

    const confirmDeleteSignature = async () => {
        const target = deleteConfirmSignature;
        setDeleteConfirmSignature(null);
        if (!target) return;
        const {id: signatureId, signature} = target;
        try {
            setDeletingSignature(signatureId);
            await deleteSignature(signatureId);
            const refreshed = await loadSignatures();
            const signatureDataUrl = getSignatureDataUrl(signature);
            if (selectedSignature === signatureDataUrl) {
                const remaining = signatures.filter(sig => sig.id !== signatureId);
                setSelectedSignature(remaining.length > 0 ? getSignatureDataUrl(remaining[0]) : "");
            }
            // Review minor: a refresh error stays visible.
            setPayload(refreshed === null
                ? {type: "error", message: "Signature deleted, but the list couldn't be refreshed. Reload to see it."}
                : {type: "success", message: "Signature deleted successfully"});
        } catch (error) {
            setPayload({type: "error", message: "Failed to delete signature from server"});
            console.error("Signature deletion error:", error);
        } finally {
            setDeletingSignature(null);
        }
    };

    const handleSetDefault = async (signatureId: string) => {
        try {
            await setDefaultSignature(signatureId);
            const refreshed = await loadSignatures();
            setPayload(refreshed === null
                ? {type: "error", message: "Default updated, but the list couldn't be refreshed. Reload to see it."}
                : {type: "success", message: "Default signature updated"});
        } catch (error) {
            setPayload({type: "error", message: "Failed to set default signature"});
            console.error("Set default error:", error);
        }
    };

    const handleSignInvoice = async () => {
        if (!selectedInvoice || !selectedSignature) {
            setPayload({type: "error", message: "Please select both an invoice and a signature"});
            return;
        }
        const invoice = invoices.find(inv => inv.invoiceNumber === selectedInvoice);
        if (!invoice) {
            setPayload({type: "error", message: "Selected invoice not found"});
            return;
        }
        try {
            setLoading(true);
            if (!selectedSignature.startsWith('data:image/')) {
                throw new Error('Invalid signature format: must be a data URL');
            }
            const signatureData: SignatureData = {
                signatureUrl: selectedSignature,
                x: signaturePosition.x,
                y: signaturePosition.y,
                width: signaturePosition.width,
                height: signaturePosition.height,
            };
            const signedPdfBlob = await signInvoicePDFLocal(invoice, signatureData);
            if (!signedPdfBlob || signedPdfBlob.size === 0) {
                throw new Error('Generated PDF is empty or invalid');
            }
            const url = URL.createObjectURL(signedPdfBlob);
            const link = document.createElement("a");
            link.href = url;
            link.download = `signed-${selectedInvoice}.pdf`;
            document.body.appendChild(link);
            link.click();
            document.body.removeChild(link);
            URL.revokeObjectURL(url);
            // ak-8bt3: a real signed download (not the preview) records the seal.
            const marked = await markInvoiceSigned(invoice);
            if (marked.invoice) {
                const updated = marked.invoice;
                setInvoices((prev) => prev.map((inv) => (sameInvoice(inv, invoice) ? {...inv, ...updated} : inv)));
            }
            setPayload(marked.warning
                ? {type: "warning", message: marked.warning}
                : {type: "success", message: "Invoice signed and downloaded successfully!"});
        } catch (error) {
            console.error("Invoice signing error:", error);
            let errorMessage = "Failed to sign invoice. Please try again.";
            if (error instanceof Error) errorMessage = `Signing failed: ${error.message}`;
            setPayload({type: "error", message: errorMessage});
        } finally {
            setLoading(false);
        }
    };

    const handlePreviewSignedInvoice = async () => {
        if (!selectedInvoice || !selectedSignature) {
            setPayload({type: "error", message: "Please select both an invoice and a signature"});
            return;
        }
        const invoice = invoices.find(inv => inv.invoiceNumber === selectedInvoice);
        if (!invoice) {
            setPayload({type: "error", message: "Selected invoice not found"});
            return;
        }
        try {
            setLoading(true);
            const signatureData: SignatureData = {
                signatureUrl: selectedSignature,
                x: signaturePosition.x,
                y: signaturePosition.y,
                width: signaturePosition.width,
                height: signaturePosition.height,
            };
            const previewPdfBlob = await signInvoicePDFLocal(invoice, signatureData);
            if (previewUrl) URL.revokeObjectURL(previewUrl);
            const url = URL.createObjectURL(previewPdfBlob);
            setPreviewUrl(url);
            setPayload({type: "success", message: "PDF preview generated! Review signature placement before downloading."});
        } catch (error) {
            setPayload({type: "error", message: "Failed to generate preview. Please try again."});
            console.error("Preview generation error:", error);
        } finally {
            setLoading(false);
        }
    };

    const selectedInvoiceData = invoices.find(inv => inv.invoiceNumber === selectedInvoice) || null;

    const pos = signaturePosition;
    const setPos = (k: keyof typeof pos, v: string) => {
        const n = parseFloat(v);
        if (Number.isFinite(n)) setSignaturePosition(prev => ({...prev, [k]: n}));
    };

    return (
        <div className={ownStyles.signLayout} data-screen-label="Sign invoice">
            <SignatureLibraryPanel
                signatures={signatures}
                max={MAX_SIGNATURES}
                selectedUrl={selectedSignature}
                onSelect={setSelectedSignature}
                onMakeDefault={(id) => void handleSetDefault(id)}
                onDelete={(sig) => handleDeleteSignature(sig.id, sig)}
                onUpload={(file) => void handleFileUpload(file)}
                uploading={uploading}
                deletingId={deletingSignature}
            />

            <section className={ownStyles.signMain}>
                {/* F29: Select Invoice to Sign + summary. */}
                <div className={ownStyles.card}>
                    <span className={ownStyles.cardTitle}>Select Invoice to Sign</span>
                    <select className="input" aria-label="Invoice to sign" value={selectedInvoice} onChange={(e) => setSelectedInvoice(e.target.value)}>
                        <option value="">Select an invoice to sign...</option>
                        {invoices.map((invoice) => (
                            <option key={invoice.invoiceNumber} value={invoice.invoiceNumber}>
                                {invoice.invoiceNumber} · {invoice.to.name} · {invoice.currency} {moneyFixed(invoice.total)}
                            </option>
                        ))}
                    </select>
                    {selectedInvoiceData && (
                        <div className={ownStyles.summary}>
                            <span><span className={ownStyles.k}>Project</span> {selectedInvoiceData.projectName || '—'}</span>
                            <span><span className={ownStyles.k}>Client</span> {selectedInvoiceData.to.name}</span>
                            <span><span className={ownStyles.k}>Total</span> {selectedInvoiceData.currency} {moneyFixed(selectedInvoiceData.total)}</span>
                            <span><span className={ownStyles.k}>Status</span> {selectedInvoiceData.status || 'draft'}</span>
                        </div>
                    )}
                </div>

                {selectedInvoice && selectedSignature ? (
                    <div className={ownStyles.placeRow}>
                        {/* F30: placement panel (mm) + legal note + Apply. */}
                        <div className={ownStyles.placeCard}>
                            <span className={ownStyles.cardTitle}>Signature placement</span>
                            <span className={ownStyles.hint}>Drag the signature on the page, or type exact values.</span>
                            <span className={ownStyles.sub}>Position (mm)</span>
                            <div className={ownStyles.two}>
                                <div className="field"><label htmlFor="sig-x">X</label><input id="sig-x" className="input" type="number" min={0} value={pos.x} onChange={(e) => setPos('x', e.target.value)}/></div>
                                <div className="field"><label htmlFor="sig-y">Y</label><input id="sig-y" className="input" type="number" min={0} value={pos.y} onChange={(e) => setPos('y', e.target.value)}/></div>
                            </div>
                            <span className={ownStyles.sub}>Size (mm)</span>
                            <div className={ownStyles.two}>
                                <div className="field"><label htmlFor="sig-w">Width</label><input id="sig-w" className="input" type="number" min={1} value={pos.width} onChange={(e) => setPos('width', e.target.value)}/></div>
                                <div className="field"><label htmlFor="sig-h">Height</label><input id="sig-h" className="input" type="number" min={1} value={pos.height} onChange={(e) => setPos('height', e.target.value)}/></div>
                            </div>
                            <SignLegalPanel agreed={agreed} onChange={setAgreed}/>
                            <button type="button" className={`btn btn-primary ${ownStyles.btn13}`} onClick={handleSignInvoice} disabled={loading || !agreed}>
                                <i className="ph ph-signature" aria-hidden/>
                                {loading ? 'Signing…' : 'Apply signature & download'}
                            </button>
                            <button type="button" className={`btn btn-ghost ${ownStyles.btn125}`} onClick={handlePreviewSignedInvoice} disabled={loading}>
                                <i className="ph ph-eye" aria-hidden/>
                                Preview signed PDF
                            </button>
                        </div>
                        {/* F31: draggable placement preview. */}
                        <div className={ownStyles.previewCol}>
                            <span className={ownStyles.hint}>PDF Preview · page 1</span>
                            <SignaturePlacer
                                invoiceData={selectedInvoiceData}
                                signatureUrl={selectedSignature}
                                onPositionChange={(p) => setSignaturePosition(p)}
                                initialPosition={signaturePosition}
                            />
                        </div>
                    </div>
                ) : (
                    <div className={ownStyles.cantPlace}>
                        {!selectedSignature
                            ? 'Pick or add a signature from the library first.'
                            : 'Select an invoice to place your signature.'}
                    </div>
                )}

                {previewUrl && (
                    <div className={ownStyles.card}>
                        <div className={ownStyles.previewHead}>
                            <span className={ownStyles.cardTitle}>Signed PDF preview</span>
                            <span className={ownStyles.hint}>X {pos.x} · Y {pos.y} · {pos.width}×{pos.height} mm</span>
                            <span className={ownStyles.spacer}/>
                            <button type="button" className={`btn btn-ghost ${ownStyles.btn12}`} onClick={() => { URL.revokeObjectURL(previewUrl); setPreviewUrl(null); }}>Close</button>
                        </div>
                        <div className={ownStyles.pdfPreviewContainer}>
                            <iframe src={previewUrl} title="Signed PDF preview"/>
                        </div>
                    </div>
                )}
            </section>

            {/* ak-17w0: Nocturne destructive gate for signature delete.
                Replaces pre-ak-17w0 window.confirm. Shape matches
                ak-9aqn / ak-c453 / FE-10 (role=alertdialog +
                ph-warning + useModalA11y + .confirmYesDestructive). */}
            {deleteConfirmSignature && (
                <>
                    <div
                        className={ownStyles.dialogBackdrop}
                        onMouseDown={() => setDeleteConfirmSignature(null)}
                        role="presentation"
                    />
                    <div
                        ref={deleteDialogRef}
                        className={ownStyles.confirmDialog}
                        role="alertdialog"
                        aria-modal="true"
                        aria-label="Confirm delete signature"
                        tabIndex={-1}
                    >
                        <div className={ownStyles.confirmKicker}>
                            <i className="ph ph-warning" aria-hidden/>
                            <span>Destructive action</span>
                        </div>
                        <div className={ownStyles.confirmTitle}>
                            Delete this signature?
                        </div>
                        <div className={ownStyles.confirmBody}>
                            Invoices already signed with this signature keep their
                            signed PDFs — only the stored signature image is
                            deleted. New signings will require uploading a fresh
                            signature. This cannot be undone.
                        </div>
                        <div className={ownStyles.confirmActions}>
                            <button
                                type="button"
                                className="btn btn-secondary"
                                onClick={() => setDeleteConfirmSignature(null)}
                            >
                                Cancel
                            </button>
                            <button
                                type="button"
                                className={ownStyles.confirmYesDestructive}
                                onClick={() => void confirmDeleteSignature()}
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

export default InvoiceSigner;
