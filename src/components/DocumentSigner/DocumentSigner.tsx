import React, {useCallback, useEffect, useRef, useState} from "react";
import {PDFDocument, rgb, StandardFonts} from "pdf-lib";
import {fetchUserSignatures, uploadSignature, deleteSignature, setDefaultSignature} from "../../services/freelanceService";
import {Signature} from "../../utils/interfaces";
import {useMessage} from "../../contexts/MessageContext";
import useModalA11y from "../../hooks/useModalA11y";
import {A4_MM, clampSignaturePos, clampTextPos, fieldText, parseTyped, POS_MIN, SIG_MIN_H, SIG_MIN_W, type PageMm} from "../../utils/signPlacement";
import ownStyles from "../InvoiceSigner/InvoiceSigner.module.scss";
import {SignatureLibraryPanel, SignLegalPanel} from "../SignatureLibrary/SignatureLibrary";
import {signatureDataUrl, uploadedSignatureUrl} from "../../utils/signatureUrl";
// ak-phfs: destructive-gate classes land in a local SCSS file (not
// InvoiceSigner.module.scss) so this bead stays independent of ak-17w0
// per the ak-zyli N3/N4 parallel-development spec.
import gateStyles from "./DocumentSigner.module.scss";
import SignaturePlacer, {TextBox} from "../InvoiceSigner/SignaturePlacer";

const DocumentSigner = () => {
    const [signatures, setSignatures] = useState<Signature[]>([]);
    const [selectedSignature, setSelectedSignature] = useState<string>("");
    const [signaturePosition, setSignaturePosition] = useState({x: 20, y: 250, width: 50, height: 20});
    // ak-38wg #10 m2: the previewed page's size (mm), reported by SignaturePlacer.
    const [pageMm, setPageMm] = useState<PageMm>(A4_MM);
    const [loading, setLoading] = useState(false);
    const [uploading, setUploading] = useState(false);
    const [deletingSignature, setDeletingSignature] = useState<string | null>(null);
    const [pdfFile, setPdfFile] = useState<File | null>(null);
    const [pdfBlobUrl, setPdfBlobUrl] = useState<string | null>(null);
    const [pdfBytes, setPdfBytes] = useState<Uint8Array | null>(null);
    const [pageCount, setPageCount] = useState(1);
    const [targetPage, setTargetPage] = useState(0);
    const [textBoxes, setTextBoxes] = useState<TextBox[]>([]);
    const pdfFileInputRef = useRef<HTMLInputElement>(null);
    // ak-0und F30: "I have reviewed this document" gates Apply.
    const [agreed, setAgreed] = useState(false);
    // ak-phfs: Nocturne destructive gate for signature delete.
    // Replaces pre-ak-phfs window.confirm. Shape mirrors ak-17w0
    // InvoiceSigner (same SCSS module via ownStyles, so the dialog
    // rules land once in InvoiceSigner.module.scss).
    const [deleteConfirmSignature, setDeleteConfirmSignature] = useState<{id: string; signature: Signature} | null>(null);
    const deleteDialogRef = useRef<HTMLDivElement>(null);
    useModalA11y({
        open: deleteConfirmSignature !== null,
        panelRef: deleteDialogRef as React.RefObject<HTMLElement>,
        onBack: () => setDeleteConfirmSignature(null),
    });
    useEffect(() => {
        if (!deleteConfirmSignature) return;
        const onKey = (e: KeyboardEvent) => {
            if (e.key === "Escape") setDeleteConfirmSignature(null);
        };
        document.addEventListener("keydown", onKey);
        return () => document.removeEventListener("keydown", onKey);
    }, [deleteConfirmSignature]);
    const {setPayload} = useMessage();

    const addTextBox = () => {
        const id = `tb_${Date.now()}`;
        setTextBoxes(prev => [...prev, {id, text: "", x: 20, y: 200, fontSize: 10}]);
    };

    const updateTextBox = (id: string, updates: Partial<TextBox>) => {
        setTextBoxes(prev => prev.map(b => b.id === id ? {...b, ...updates} : b));
    };

    const removeTextBox = (id: string) => {
        setTextBoxes(prev => prev.filter(b => b.id !== id));
    };

    const MAX_SIGNATURES = 3;

    const getSignatureDataUrl = signatureDataUrl;

    // A different document, page or signature needs a fresh review.
    useEffect(() => {
        setAgreed(false);
    }, [pdfBlobUrl, targetPage, selectedSignature]);

    useEffect(() => {
        loadSignatures();
    }, []);

    useEffect(() => {
        return () => {
            if (pdfBlobUrl) URL.revokeObjectURL(pdfBlobUrl);
        };
    }, [pdfBlobUrl]);

    // null = the list failed to load (an error toast is already showing).
    const loadSignatures = async (): Promise<Signature[] | null> => {
        try {
            const fetched = await fetchUserSignatures();
            setSignatures(fetched);
            if (fetched.length > 0 && !selectedSignature) {
                const defaultSig = fetched.find(s => s.is_default);
                setSelectedSignature(getSignatureDataUrl(defaultSig || fetched[0]));
            }
            return fetched;
        } catch {
            setPayload({type: "error", message: "Failed to load signatures"});
            return null;
        }
    };

    // ak-0und: one upload path for Upload and Draw (same checks + limit).
    const handleSigUpload = async (file: File) => {
        if (signatures.length >= MAX_SIGNATURES) {
            setPayload({type: "error", message: `Max ${MAX_SIGNATURES} signatures. Delete one first.`});
            return;
        }
        if (!file.type.startsWith("image/")) {
            setPayload({type: "error", message: "Upload an image file (PNG, JPG, etc.)"});
            return;
        }
        if (file.size > 5 * 1024 * 1024) {
            setPayload({type: "error", message: "File size must be less than 5MB"});
            return;
        }
        try {
            setUploading(true);
            const resp = await uploadSignature(file);
            // ak-ds0q: the upload response has no image; select it from the refreshed list.
            const list = await loadSignatures();
            if (list === null) {
                // Review minor: don't overwrite the load error with a plain success.
                setPayload({type: "error", message: "Signature uploaded, but the list couldn't be refreshed. Reload to see it."});
            } else {
                const url = uploadedSignatureUrl(list, resp);
                if (url) setSelectedSignature(url);
                setPayload({type: "success", message: "Signature uploaded"});
            }
        } catch {
            setPayload({type: "error", message: "Failed to upload signature"});
        } finally {
            setUploading(false);
        }
    };

    // ak-phfs: two-phase delete through Nocturne destructive gate.
    const handleDeleteSig = (id: string, sig: Signature) => {
        setDeleteConfirmSignature({id, signature: sig});
    };

    const confirmDeleteSig = async () => {
        const target = deleteConfirmSignature;
        setDeleteConfirmSignature(null);
        if (!target) return;
        const {id, signature: sig} = target;
        try {
            setDeletingSignature(id);
            await deleteSignature(id);
            const refreshed = await loadSignatures();
            if (selectedSignature === getSignatureDataUrl(sig)) {
                const remaining = signatures.filter(s => s.id !== id);
                setSelectedSignature(remaining.length > 0 ? getSignatureDataUrl(remaining[0]) : "");
            }
            // Review minor: a refresh error stays visible.
            setPayload(refreshed === null
                ? {type: "error", message: "Signature deleted, but the list couldn't be refreshed. Reload to see it."}
                : {type: "success", message: "Signature deleted"});
        } catch {
            setPayload({type: "error", message: "Failed to delete signature"});
        } finally {
            setDeletingSignature(null);
        }
    };

    const handleSetDefault = async (id: string) => {
        try {
            await setDefaultSignature(id);
            const refreshed = await loadSignatures();
            setPayload(refreshed === null
                ? {type: "error", message: "Default updated, but the list couldn't be refreshed. Reload to see it."}
                : {type: "success", message: "Default signature updated"});
        } catch {
            setPayload({type: "error", message: "Failed to set default"});
        }
    };

    const handlePdfUpload = useCallback(async (event: React.ChangeEvent<HTMLInputElement>) => {
        const file = event.target.files?.[0];
        if (!file) return;
        if (file.type !== "application/pdf") {
            setPayload({type: "error", message: "Please upload a PDF file"});
            return;
        }
        if (file.size > 50 * 1024 * 1024) {
            setPayload({type: "error", message: "File size must be less than 50MB"});
            return;
        }
        try {
            const bytes = new Uint8Array(await file.arrayBuffer());
            const pdfDoc = await PDFDocument.load(bytes);
            const pages = pdfDoc.getPageCount();

            if (pdfBlobUrl) URL.revokeObjectURL(pdfBlobUrl);
            const url = URL.createObjectURL(file);

            setPdfFile(file);
            setPdfBytes(bytes);
            setPdfBlobUrl(url);
            setPageCount(pages);
            setTargetPage(pages - 1); // Default to last page
            setPayload({type: "success", message: `PDF loaded: ${pages} page${pages > 1 ? 's' : ''}`});
        } catch {
            setPayload({type: "error", message: "Failed to read PDF file"});
        }
    }, [pdfBlobUrl, setPayload]);

    const handleSignAndDownload = async () => {
        if (!pdfBytes || !selectedSignature) {
            setPayload({type: "error", message: "Select a PDF and a signature"});
            return;
        }
        try {
            setLoading(true);

            // Load the PDF
            const pdfDoc = await PDFDocument.load(pdfBytes);
            const pages = pdfDoc.getPages();
            const page = pages[targetPage] || pages[pages.length - 1];
            const {width: pageWidth, height: pageHeight} = page.getSize();

            // Convert mm position to PDF points (1mm = 2.8346pt)
            const mmToPt = 2.8346;
            // ak-38wg #10 m2: a typed value not yet blurred is clamped here too,
            // against this page's real size, with the drag's bounds.
            const signPage = {width: pageWidth / mmToPt, height: pageHeight / mmToPt};
            const sig = clampSignaturePos(signaturePosition, signPage);
            const sigX = sig.x * mmToPt;
            // PDF y-axis is bottom-up, our position is top-down
            const sigY = pageHeight - (sig.y * mmToPt) - (sig.height * mmToPt);
            const sigW = sig.width * mmToPt;
            const sigH = sig.height * mmToPt;

            // Embed signature image
            const sigDataUrl = selectedSignature;
            const base64 = sigDataUrl.split(',')[1];
            const sigBytes = Uint8Array.from(atob(base64), c => c.charCodeAt(0));
            const isPng = sigDataUrl.includes('image/png');
            const sigImage = isPng
                ? await pdfDoc.embedPng(sigBytes)
                : await pdfDoc.embedJpg(sigBytes);

            page.drawImage(sigImage, {
                x: sigX,
                y: sigY,
                width: sigW,
                height: sigH,
            });

            // Embed text boxes on the same page
            if (textBoxes.length > 0) {
                const font = await pdfDoc.embedFont(StandardFonts.Helvetica);
                for (const box of textBoxes) {
                    if (!box.text.trim()) continue;
                    const at = clampTextPos(box.x, box.y, signPage);
                    const txX = at.x * mmToPt;
                    const txY = pageHeight - (at.y * mmToPt) - (box.fontSize);
                    page.drawText(box.text, {
                        x: txX,
                        y: txY,
                        size: box.fontSize,
                        font,
                        color: rgb(0, 0, 0),
                    });
                }
            }

            // Save and download
            const signedBytes = await pdfDoc.save();
            const blob = new Blob([signedBytes], {type: 'application/pdf'});
            const url = URL.createObjectURL(blob);
            const link = document.createElement("a");
            link.href = url;
            link.download = `signed-${pdfFile?.name || 'document.pdf'}`;
            document.body.appendChild(link);
            link.click();
            document.body.removeChild(link);
            URL.revokeObjectURL(url);
            setPayload({type: "success", message: "Document signed and downloaded!"});
        } catch (err) {
            console.error("Signing error:", err);
            setPayload({type: "error", message: "Failed to sign document"});
        } finally {
            setLoading(false);
        }
    };

    const pos = signaturePosition;
    // ak-38wg #10 m2/m3: typed values keep one decimal while typing and are
    // clamped to the drag's bounds when the field is left (and before signing),
    // so clamping never fights a half-typed number.
    // m3b: each field keeps its raw text while it is edited (keyed by input
    // id), so it can be emptied or hold "19" on the way to "190"; a number
    // still moves the preview live. Leaving the field drops the draft and
    // clamps; an empty / non-number draft falls back to the last value.
    const [drafts, setDrafts] = useState<Record<string, string>>({});
    const setDraft = (id: string, raw: string) => setDrafts(prev => ({...prev, [id]: raw}));
    const dropDraft = (id: string) => setDrafts(prev => {
        const next = {...prev};
        delete next[id];
        return next;
    });
    const setPos = (id: string, k: keyof typeof pos, v: string) => {
        setDraft(id, v);
        const n = parseTyped(v);
        if (n !== null) setSignaturePosition(prev => ({...prev, [k]: n}));
    };
    const clampPos = (id: string) => {
        dropDraft(id);
        setSignaturePosition(prev => clampSignaturePos(prev, pageMm));
    };
    // ak-38wg #10: same typed-mm rule as the signature, per text box.
    const setTextPos = (fieldId: string, id: string, k: 'x' | 'y', v: string) => {
        setDraft(fieldId, v);
        const n = parseTyped(v);
        if (n !== null) updateTextBox(id, {[k]: n});
    };
    const clampTextBox = (fieldId: string, id: string) => {
        dropDraft(fieldId);
        const box = textBoxes.find(b => b.id === id);
        if (box) updateTextBox(id, clampTextPos(box.x, box.y, pageMm));
    };
    const replaceDocument = () => {
        if (pdfBlobUrl) URL.revokeObjectURL(pdfBlobUrl);
        setPdfFile(null);
        setPdfBytes(null);
        setPdfBlobUrl(null);
        setPageCount(1);
        setTargetPage(0);
        setTextBoxes([]);
        pdfFileInputRef.current?.click();
    };

    return (
        <div className={ownStyles.signLayout} data-screen-label="Sign document">
            <SignatureLibraryPanel
                signatures={signatures}
                max={MAX_SIGNATURES}
                selectedUrl={selectedSignature}
                onSelect={setSelectedSignature}
                onMakeDefault={(id) => void handleSetDefault(id)}
                onDelete={(sig) => handleDeleteSig(sig.id, sig)}
                onUpload={(file) => void handleSigUpload(file)}
                uploading={uploading}
                deletingId={deletingSignature}
            />

            <section className={ownStyles.signMain}>
                {/* F29: Upload Document / page select / Replace. */}
                <div className={ownStyles.card}>
                    <span className={ownStyles.cardTitle}>Upload Document</span>
                    <input ref={pdfFileInputRef} type="file" accept=".pdf,application/pdf" onChange={handlePdfUpload} hidden/>
                    {!pdfFile ? (
                        <button type="button" className={ownStyles.docDrop} onClick={() => pdfFileInputRef.current?.click()}>
                            <i className={`ph ph-file-pdf ${ownStyles.docIcon}`} aria-hidden/>
                            <span className={ownStyles.docLabel}>Choose a PDF to sign</span>
                            <span className={ownStyles.hint}>PDF · max 50MB</span>
                        </button>
                    ) : (
                        <div className={ownStyles.docRow}>
                            <i className={`ph ph-file-pdf ${ownStyles.docIcon}`} aria-hidden/>
                            <span className={ownStyles.docLabel}>
                                {pdfFile.name}
                                <span className={ownStyles.hint}> · {pageCount} page{pageCount > 1 ? 's' : ''}, {(pdfFile.size / 1024 / 1024).toFixed(1)}MB</span>
                            </span>
                            {pageCount > 1 && (
                                <>
                                    <label htmlFor="doc-page" className={ownStyles.sub}>Place signature on page:</label>
                                    <select id="doc-page" className={`input ${ownStyles.pageSelect}`} value={targetPage} onChange={(e) => setTargetPage(Number(e.target.value))}>
                                        {Array.from({length: pageCount}, (_, i) => (
                                            <option key={i} value={i}>{i + 1}{i === pageCount - 1 ? ' (last)' : ''}</option>
                                        ))}
                                    </select>
                                </>
                            )}
                            <button type="button" className={`btn btn-ghost ${ownStyles.btn12}`} onClick={replaceDocument}>Replace</button>
                        </div>
                    )}
                </div>

                {pdfBlobUrl && selectedSignature ? (
                    <div className={ownStyles.placeRow}>
                        {/* F30: placement (mm) + text on page + legal + Apply. */}
                        <div className={ownStyles.placeCard}>
                            <span className={ownStyles.cardTitle}>Place signature &amp; text</span>
                            <span className={ownStyles.hint}>Drag the signature or text on the page, or type exact values.</span>
                            <span className={ownStyles.sub}>Position (mm)</span>
                            <div className={ownStyles.two}>
                                <div className="field"><label htmlFor="dsig-x">X</label><input id="dsig-x" className="input" type="number" min={POS_MIN} step={0.1} value={fieldText(drafts["dsig-x"], pos.x)} onChange={(e) => setPos("dsig-x", 'x', e.target.value)} onBlur={() => clampPos("dsig-x")}/></div>
                                <div className="field"><label htmlFor="dsig-y">Y</label><input id="dsig-y" className="input" type="number" min={POS_MIN} step={0.1} value={fieldText(drafts["dsig-y"], pos.y)} onChange={(e) => setPos("dsig-y", 'y', e.target.value)} onBlur={() => clampPos("dsig-y")}/></div>
                            </div>
                            <span className={ownStyles.sub}>Size (mm)</span>
                            <div className={ownStyles.two}>
                                <div className="field"><label htmlFor="dsig-w">Width</label><input id="dsig-w" className="input" type="number" min={SIG_MIN_W} step={0.1} value={fieldText(drafts["dsig-w"], pos.width)} onChange={(e) => setPos("dsig-w", 'width', e.target.value)} onBlur={() => clampPos("dsig-w")}/></div>
                                <div className="field"><label htmlFor="dsig-h">Height</label><input id="dsig-h" className="input" type="number" min={SIG_MIN_H} step={0.1} value={fieldText(drafts["dsig-h"], pos.height)} onChange={(e) => setPos("dsig-h", 'height', e.target.value)} onBlur={() => clampPos("dsig-h")}/></div>
                            </div>
                            <span className={ownStyles.sub}>Text on page</span>
                            {textBoxes.map((box, i) => (
                                <React.Fragment key={box.id}>
                                <div className={ownStyles.textRow}>
                                    <input
                                        className="input"
                                        aria-label={`Text ${i + 1} on page`}
                                        value={box.text}
                                        onChange={(e) => updateTextBox(box.id, {text: e.target.value})}
                                        placeholder="Enter text (e.g. date, address)"
                                    />
                                    <select
                                        className={`input ${ownStyles.sizeSelect}`}
                                        aria-label="Font size"
                                        value={box.fontSize}
                                        onChange={(e) => updateTextBox(box.id, {fontSize: Number(e.target.value)})}
                                    >
                                        {[7, 8, 9, 10, 11, 12, 14, 16, 18, 20, 24].map(sz => (
                                            <option key={sz} value={sz}>{sz}pt</option>
                                        ))}
                                    </select>
                                    <button type="button" className={`btn btn-icon ${ownStyles.iconBtn}`} onClick={() => removeTextBox(box.id)} aria-label="Remove text">
                                        <i className="ph ph-x" aria-hidden/>
                                    </button>
                                </div>
                                {/* ak-38wg #10: typed position, so text can be placed without a pointer drag. */}
                                <div className={ownStyles.two}>
                                    <div className="field"><label htmlFor={`dtext-${box.id}-x`}>Text {i + 1} X (mm)</label><input id={`dtext-${box.id}-x`} className="input" type="number" min={POS_MIN} step={0.1} value={fieldText(drafts[`dtext-${box.id}-x`], box.x)} onChange={(e) => setTextPos(`dtext-${box.id}-x`, box.id, 'x', e.target.value)} onBlur={() => clampTextBox(`dtext-${box.id}-x`, box.id)}/></div>
                                    <div className="field"><label htmlFor={`dtext-${box.id}-y`}>Text {i + 1} Y (mm)</label><input id={`dtext-${box.id}-y`} className="input" type="number" min={POS_MIN} step={0.1} value={fieldText(drafts[`dtext-${box.id}-y`], box.y)} onChange={(e) => setTextPos(`dtext-${box.id}-y`, box.id, 'y', e.target.value)} onBlur={() => clampTextBox(`dtext-${box.id}-y`, box.id)}/></div>
                                </div>
                                </React.Fragment>
                            ))}
                            <button type="button" className={`btn btn-ghost ${ownStyles.btn12} ${ownStyles.addText}`} onClick={addTextBox}>
                                <i className="ph ph-plus" aria-hidden/>
                                Add text
                            </button>
                            <SignLegalPanel agreed={agreed} onChange={setAgreed}/>
                            <button type="button" className={`btn btn-primary ${ownStyles.btn13}`} onClick={handleSignAndDownload} disabled={loading || !agreed}>
                                <i className="ph ph-signature" aria-hidden/>
                                {loading ? 'Signing…' : 'Apply signature & download'}
                            </button>
                        </div>
                        {/* F31: draggable placement preview. */}
                        <div className={ownStyles.previewCol}>
                            <span className={ownStyles.hint}>PDF Preview · page {targetPage + 1}</span>
                            <SignaturePlacer
                                pdfBlobUrl={pdfBlobUrl}
                                signatureUrl={selectedSignature}
                                onPositionChange={(p) => setSignaturePosition(p)}
                                initialPosition={signaturePosition}
                                currentPage={targetPage}
                                textBoxes={textBoxes}
                                onTextBoxChange={updateTextBox}
                                onPageDims={setPageMm}
                            />
                        </div>
                    </div>
                ) : (
                    <div className={ownStyles.cantPlace}>
                        {!selectedSignature
                            ? 'Pick or add a signature from the library first.'
                            : 'Upload a PDF to place your signature.'}
                    </div>
                )}
            </section>

            {/* ak-phfs: Nocturne destructive gate for signature delete.
                Replaces pre-ak-phfs window.confirm. Shape matches
                ak-9aqn / ak-c453 / FE-10 / ak-73nc / ak-17w0. Classes
                live in the local DocumentSigner.module.scss (not
                InvoiceSigner's) so this bead stays independent of
                ak-17w0 per the N3/N4 parallel-development spec. */}
            {deleteConfirmSignature && (
                <>
                    <div
                        className={gateStyles.dialogBackdrop}
                        onMouseDown={() => setDeleteConfirmSignature(null)}
                        role="presentation"
                    />
                    <div
                        ref={deleteDialogRef}
                        className={gateStyles.confirmDialog}
                        role="alertdialog"
                        aria-modal="true"
                        aria-label="Confirm delete signature"
                        tabIndex={-1}
                    >
                        <div className={gateStyles.confirmKicker}>
                            <i className="ph ph-warning" aria-hidden/>
                            <span>Destructive action</span>
                        </div>
                        <div className={gateStyles.confirmTitle}>
                            Delete this signature?
                        </div>
                        <div className={gateStyles.confirmBody}>
                            Documents already signed with this signature keep
                            their signed PDFs — only the stored signature image
                            is deleted. New signings will require uploading a
                            fresh signature. This cannot be undone.
                        </div>
                        <div className={gateStyles.confirmActions}>
                            <button
                                type="button"
                                className="btn btn-secondary"
                                onClick={() => setDeleteConfirmSignature(null)}
                            >
                                Cancel
                            </button>
                            <button
                                type="button"
                                className={gateStyles.confirmYesDestructive}
                                onClick={() => void confirmDeleteSig()}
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

export default DocumentSigner;
