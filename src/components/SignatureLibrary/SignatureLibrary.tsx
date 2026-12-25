import React, {useCallback, useEffect, useRef, useState} from "react";
import {Signature} from "../../utils/interfaces";
import {signatureDataUrl} from "../../utils/signatureUrl";
import styles from "./SignatureLibrary.module.scss";

/**
 * ak-0und F27/F28 (design: Freelance.dc.html › Sign invoice / Sign doc aside).
 * Shared by InvoiceSigner and DocumentSigner, which used to duplicate it.
 * - Signature Library: count N/max, pick, DEFAULT chip, make default, delete,
 *   empty state.
 * - New signature: Upload (image file) or Draw (canvas → PNG File). Both go
 *   through the caller's existing upload path (uploadSignature), so the
 *   same validation and the same signature limit apply.
 */

interface LibraryProps {
    signatures: Signature[];
    max: number;
    selectedUrl: string;
    onSelect: (url: string) => void;
    onMakeDefault: (id: string) => void;
    onDelete: (signature: Signature) => void;
    onUpload: (file: File) => void;
    uploading: boolean;
    deletingId: string | null;
}

export const SignatureLibraryPanel: React.FC<LibraryProps> = ({
    signatures, max, selectedUrl, onSelect, onMakeDefault, onDelete, onUpload, uploading, deletingId,
}) => {
    const [mode, setMode] = useState<"upload" | "draw">("upload");
    const fileRef = useRef<HTMLInputElement>(null);
    const full = signatures.length >= max;

    return (
        <aside className={styles.aside}>
            <div className={styles.card}>
                <div className={styles.head}>
                    <span className={styles.title}>Signature Library</span>
                    <span className={full ? styles.countFull : styles.count}>{signatures.length}/{max}</span>
                </div>
                {signatures.length === 0 ? (
                    <span className={styles.muted}>No signatures uploaded yet. Upload your first signature to get started.</span>
                ) : signatures.map((sig) => {
                    const url = signatureDataUrl(sig);
                    const picked = selectedUrl === url;
                    return (
                        // ak-adlq (5pas): the row is no longer a button holding buttons;
                        // picking is its own button beside Make default / Delete.
                        <div
                            key={sig.id}
                            className={`${styles.sig} ${picked ? styles.sigPicked : ""}`}
                        >
                            <button
                                type="button"
                                className={styles.sigPick}
                                aria-pressed={picked}
                                aria-label={`Use ${sig.name}${sig.is_default ? " (default)" : ""}`}
                                onClick={() => onSelect(url)}
                            >
                                <span className={styles.thumb}>
                                    <img src={url} alt="" className={styles.thumbImg}/>
                                </span>
                                <span className={styles.sigInfo}>
                                    <span className={styles.sigName} title={sig.name}>{sig.name}</span>
                                    {sig.is_default && <span className={styles.defaultChip}>Default</span>}
                                </span>
                            </button>
                            {!sig.is_default && (
                                <button
                                    type="button"
                                    className={`btn btn-icon ${styles.iconBtn}`}
                                    title="Make default"
                                    aria-label={`Make ${sig.name} the default`}
                                    onClick={() => onMakeDefault(sig.id)}
                                >
                                    <i className="ph ph-star" aria-hidden/>
                                </button>
                            )}
                            <button
                                type="button"
                                className={`btn btn-icon ${styles.iconBtn}`}
                                title="Delete signature"
                                aria-label={`Delete ${sig.name}`}
                                disabled={deletingId === sig.id}
                                onClick={() => onDelete(sig)}
                            >
                                <i className={`ph ${deletingId === sig.id ? "ph-circle-notch" : "ph-trash"}`} aria-hidden/>
                            </button>
                        </div>
                    );
                })}
            </div>

            <div className={styles.newCard}>
                <div className={styles.head}>
                    <span className={styles.title}>New signature</span>
                    <div className={styles.modes} role="tablist" aria-label="New signature mode">
                        {(["upload", "draw"] as const).map((m) => (
                            <button
                                key={m}
                                type="button"
                                role="tab"
                                aria-selected={mode === m}
                                className={`${styles.mode} ${mode === m ? styles.modeActive : ""}`}
                                onClick={() => setMode(m)}
                            >
                                {m === "upload" ? "Upload" : "Draw"}
                            </button>
                        ))}
                    </div>
                </div>
                {mode === "upload" ? (
                    <>
                        <input
                            ref={fileRef}
                            type="file"
                            accept="image/*"
                            hidden
                            onChange={(e) => {
                                const f = e.target.files?.[0];
                                if (f) onUpload(f);
                                e.target.value = "";
                            }}
                        />
                        <button
                            type="button"
                            className={styles.drop}
                            onClick={() => fileRef.current?.click()}
                            disabled={full || uploading}
                        >
                            <i className={`ph ${uploading ? "ph-circle-notch" : "ph-upload-simple"} ${styles.dropIcon}`} aria-hidden/>
                            <span className={styles.dropTitle}>{uploading ? "Uploading…" : "Upload your signature or initial image"}</span>
                            <span className={styles.muted}>PNG, JPG, GIF (Max 5MB)</span>
                        </button>
                    </>
                ) : (
                    <DrawPad disabled={full || uploading} onSave={onUpload}/>
                )}
                {full && <span className={styles.limit}>Limit reached — delete one to add another.</span>}
            </div>
        </aside>
    );
};

/** Freehand pad → transparent PNG File. */
const DrawPad: React.FC<{disabled: boolean; onSave: (file: File) => void}> = ({disabled, onSave}) => {
    const canvasRef = useRef<HTMLCanvasElement>(null);
    const drawing = useRef(false);
    const [empty, setEmpty] = useState(true);

    const ctx = () => {
        const c = canvasRef.current?.getContext("2d");
        if (c) {
            c.lineWidth = 2.5;
            c.lineCap = "round";
            c.lineJoin = "round";
            c.strokeStyle = "#1f2430"; // ink colour baked into the PNG (not UI chrome)
        }
        return c;
    };
    const point = (e: React.PointerEvent<HTMLCanvasElement>) => {
        const c = canvasRef.current!;
        const r = c.getBoundingClientRect();
        return {x: ((e.clientX - r.left) / r.width) * c.width, y: ((e.clientY - r.top) / r.height) * c.height};
    };
    const down = (e: React.PointerEvent<HTMLCanvasElement>) => {
        if (disabled) return;
        const c = ctx();
        if (!c) return;
        drawing.current = true;
        e.currentTarget.setPointerCapture(e.pointerId);
        const p = point(e);
        c.beginPath();
        c.moveTo(p.x, p.y);
    };
    const move = (e: React.PointerEvent<HTMLCanvasElement>) => {
        if (!drawing.current) return;
        const c = ctx();
        if (!c) return;
        const p = point(e);
        c.lineTo(p.x, p.y);
        c.stroke();
        setEmpty(false);
    };
    const up = () => {
        drawing.current = false;
    };
    const clear = useCallback(() => {
        const c = canvasRef.current;
        c?.getContext("2d")?.clearRect(0, 0, c.width, c.height);
        setEmpty(true);
    }, []);
    useEffect(() => () => { drawing.current = false; }, []);

    const save = () => {
        canvasRef.current?.toBlob((blob) => {
            if (!blob) return;
            onSave(new File([blob], "drawn-signature.png", {type: "image/png"}));
            clear();
        }, "image/png");
    };

    return (
        <>
            <div className={styles.pad}>
                <canvas
                    ref={canvasRef}
                    width={600}
                    height={160}
                    className={styles.padCanvas}
                    onPointerDown={down}
                    onPointerMove={move}
                    onPointerUp={up}
                    onPointerLeave={up}
                    aria-label="Signature drawing pad"
                />
                {empty && <span className={styles.padHint}>Sign here</span>}
            </div>
            <div className={styles.padBtns}>
                <button type="button" className={`btn btn-primary ${styles.btn12}`} onClick={save} disabled={empty || disabled}>Add to library</button>
                <button type="button" className={`btn btn-ghost ${styles.btn12}`} onClick={clear} disabled={empty}>Clear</button>
            </div>
        </>
    );
};

/** ak-0und F30: truthful legal note + required review checkbox (lead-approved copy). */
export const SignLegalPanel: React.FC<{agreed: boolean; onChange: (v: boolean) => void}> = ({agreed, onChange}) => (
    <div className={styles.legal}>
        <span className={styles.legalHead}>
            <i className={`ph-fill ph-seal-check ${styles.legalIcon}`} aria-hidden/>
            Review before you sign
        </span>
        <span className={styles.legalBody}>
            Your signature image is placed on this PDF and the signed copy is downloaded to this device.
            Only sign documents you've reviewed.
        </span>
        <label className={styles.check}>
            <input type="checkbox" checked={agreed} onChange={(e) => onChange(e.target.checked)}/>
            I have reviewed this document
        </label>
    </div>
);
