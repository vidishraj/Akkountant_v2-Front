import React, {DragEvent, useEffect, useRef, useState} from "react";
import useModalA11y from "../../hooks/useModalA11y.ts";
import {useMessage} from "../../contexts/MessageContext.tsx";
import {useMSNContext} from "../../contexts/MSNContext.tsx";
import axios from "../../services/AxiosConfig.tsx";
import {uploadFile} from "../../services/investmentService.ts";
import {requestCacheId} from "../../utils/requestCacheId.ts";
import {uploadRefusalMessage} from "../../utils/uploadRefusal.ts";
import styles from "./FileUpload.module.scss";

/**
 * ak-qjdw: "Upload <asset> statement" dialog per Akkountant Redesign.dc.html
 * (dlg "upload"; design_dlg_upload). Nocturne-native (was an unmounted MUI
 * dialog). Behaviour preserved from the pre-cleanup MSNCard caller:
 * POST /uploadSecuritiesFile {file, serviceType: Stocks|NPS|EPF}, then
 * refresh the summary (+ realized P&L and F&O for Stocks; the complete-EPG
 * payload for EPF).
 *
 * Fixed vs the old caller: a failed upload no longer reports success (the
 * old onUpload swallowed the error and resolved with it), and dropped files
 * are type-checked like picked ones.
 */

export type UploadAsset = "stocks" | "nps" | "epf";

const SERVICE: Record<UploadAsset, "Stocks" | "NPS" | "EPF"> = {stocks: "Stocks", nps: "NPS", epf: "EPF"};
const TITLE: Record<UploadAsset, string> = {stocks: "Stocks", nps: "NPS", epf: "EPF"};
const HINT: Record<UploadAsset, string> = {
    stocks: "Equity or F&O tradebook — detected automatically · PDF, CSV, TXT, XLSX",
    nps: "NPS statement · PDF, CSV, TXT, XLSX",
    epf: "EPF passbook · PDF, CSV, TXT, XLSX",
};

const ACCEPT_TYPES = new Set([
    "application/pdf",
    "text/csv",
    "text/plain",
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
]);
const ACCEPT_EXT = /\.(pdf|csv|txt|xlsx)$/i;
const isAccepted = (f: File): boolean => ACCEPT_TYPES.has(f.type) || ACCEPT_EXT.test(f.name);

/** `Details` of the /uploadSecuritiesFile response (equity vs F&O tradebook). */
interface UploadDetails {
    inserted?: number | {buy?: number; sold?: number};
    total_rows?: number;
    duplicates?: number;
    skipped?: number;
}

/** Same result wording the old dialog produced from response.data.Details. */
function resultMessage(details: UploadDetails | undefined): string {
    if (details?.inserted && typeof details.inserted === "object") {
        return `File read successfully. Bought ${details.inserted.buy ?? 0} Sold ${details.inserted.sold ?? 0}`;
    }
    if (details?.total_rows !== undefined) {
        return `File read successfully. Inserted ${details.inserted ?? 0}, Duplicates ${details.duplicates ?? 0}, Skipped ${details.skipped ?? 0}`;
    }
    return "File uploaded successfully.";
}

type Phase = "idle" | "busy" | "done" | "error";

interface FileUploadProps {
    open: boolean;
    onClose: () => void;
    asset: UploadAsset;
}

const FileUploadDialog: React.FC<FileUploadProps> = ({open, onClose, asset}) => {
    const {fetchAndSetSummary, fetchAndSetUserSecurities, fetchAndSetRealizedPnL, fetchAndSetFOSummary, AllInfoForEpf} = useMSNContext();
    const {setPayload} = useMessage();
    const [file, setFile] = useState<File | undefined>();
    const [phase, setPhase] = useState<Phase>("idle");
    const [result, setResult] = useState("");
    const [typeError, setTypeError] = useState(false);
    const [refusal, setRefusal] = useState<string | null>(null);
    const [dragging, setDragging] = useState(false);
    const inputRef = useRef<HTMLInputElement | null>(null);
    const panelRef = useRef<HTMLDivElement | null>(null);
    useModalA11y({open, panelRef: panelRef as React.RefObject<HTMLElement>, onBack: () => { if (phase !== "busy") onClose(); }});

    useEffect(() => {
        if (!open) {
            setFile(undefined);
            setPhase("idle");
            setResult("");
            setRefusal(null);
            setTypeError(false);
            setDragging(false);
        }
    }, [open]);

    const close = () => {
        if (phase !== "busy") onClose();
    };

    useEffect(() => {
        if (!open) return;
        const onKey = (e: KeyboardEvent) => {
            if (e.key === "Escape" && phase !== "busy") onClose();
        };
        document.addEventListener("keydown", onKey);
        return () => document.removeEventListener("keydown", onKey);
    }, [open, phase, onClose]);

    if (!open) return null;

    const pick = (f: File | undefined) => {
        if (!f) return;
        if (!isAccepted(f)) {
            setFile(undefined);
            setTypeError(true);
            return;
        }
        setTypeError(false);
        setFile(f);
        setPhase("idle");
    };

    const onDrop = (e: DragEvent<HTMLButtonElement>) => {
        e.preventDefault();
        setDragging(false);
        pick(e.dataTransfer.files[0]);
    };

    const upload = async () => {
        if (!file || phase === "busy") return;
        const service = SERVICE[asset];
        setPhase("busy");
        try {
            // uploadFile resolves with the axios response (typed loosely in the service).
            const response = (await uploadFile(file, {serviceType: service})) as unknown as {
                data?: {Details?: UploadDetails};
            };
            const message = resultMessage(response?.data?.Details);
            setResult(message);
            setPhase("done");
            setPayload({type: "success", message});
            // ak-4wg4 review M1: the hand-built key had literal backslashes and
            // never matched; use the same id the service caches under.
            void axios.storage.remove(requestCacheId("fetchUserSecurities", {serviceType: service}));
            if (asset === "epf") {
                // The EPF page renders from the complete-EPG payload, not the
                // MSN summary, and EPF has no MSN list slot: a user-securities
                // fetch here would land in lists.nps (the context's fallback key).
                AllInfoForEpf(service, true);
            } else {
                fetchAndSetSummary(service, true);
                // The holdings list changed too ("Totals refresh automatically").
                void fetchAndSetUserSecurities(true);
                if (asset === "stocks") {
                    fetchAndSetRealizedPnL(true);
                    fetchAndSetFOSummary(true);
                }
            }
        } catch (err) {
            // ak-eymx: a deliberate refusal (e.g. NPS upload turned off, 409)
            // carries its own reason; show it instead of the generic text.
            const refusal = uploadRefusalMessage(err);
            setRefusal(refusal);
            setPhase("error");
            setPayload({type: "error", message: refusal ?? "Failed to read file"});
        }
    };

    return (
        <div className={styles.backdrop} onMouseDown={close} role="presentation">
            <div
                ref={panelRef}
                className={styles.panel}
                role="dialog"
                aria-modal="true"
                aria-label={`Upload ${TITLE[asset]} statement`}
                tabIndex={-1}
                onMouseDown={(e) => e.stopPropagation()}
            >
                <div className={styles.title}>Upload {TITLE[asset]} statement</div>

                <button
                    type="button"
                    className={`${styles.drop} ${dragging ? styles.dropActive : ""}`}
                    onClick={() => inputRef.current?.click()}
                    onDragEnter={(e) => { e.preventDefault(); setDragging(true); }}
                    onDragOver={(e) => e.preventDefault()}
                    onDragLeave={(e) => { e.preventDefault(); setDragging(false); }}
                    onDrop={onDrop}
                    disabled={phase === "busy"}
                >
                    <i className={`ph ph-upload-simple ${styles.dropIcon}`} aria-hidden="true"/>
                    <span className={styles.dropMain}>
                        <span className={styles.dropLink}>Select a PDF/CSV file</span> or drag it here
                    </span>
                    <span className={styles.dropHint}>{HINT[asset]}</span>
                    {file && (
                        <span className={`tag tag-neutral ${styles.fileTag}`}>
                            <i className="ph ph-file-text" aria-hidden="true"/>{file.name}
                        </span>
                    )}
                </button>
                <input
                    ref={inputRef}
                    type="file"
                    className={styles.hiddenInput}
                    accept=".pdf,.csv,.txt,.xlsx"
                    onChange={(e) => {
                        pick(e.target.files?.[0]);
                        e.target.value = "";
                    }}
                    tabIndex={-1}
                    aria-hidden="true"
                />

                {typeError && (
                    <span className={styles.error} role="alert">Unsupported file. Use a PDF, CSV, TXT or XLSX.</span>
                )}
                {phase === "busy" && (
                    <div className={styles.status} aria-live="polite">
                        <i className={`ph ph-circle-notch ${styles.spin}`} aria-hidden="true"/>Reading statement…
                    </div>
                )}
                {phase === "done" && (
                    <div className={styles.result} aria-live="polite">
                        <span className={styles.resultLine}>
                            <i className={`ph-fill ph-check-circle ${styles.ok}`} aria-hidden="true"/>{result}
                        </span>
                        <span className={styles.resultNote}>
                            Totals refresh automatically.
                            {asset === "stocks" && " Mismatches with Kite trades show up under Reconciliation."}
                        </span>
                    </div>
                )}
                {phase === "error" && (
                    <span className={styles.error} role="alert">{refusal ?? "Couldn't read that file. Check it and try again."}</span>
                )}

                <div className={styles.actions}>
                    <button type="button" className="btn btn-secondary" onClick={close} disabled={phase === "busy"}>
                        {phase === "done" ? "Close" : "Cancel"}
                    </button>
                    <button
                        type="button"
                        className="btn btn-primary"
                        onClick={() => void upload()}
                        disabled={!file || phase === "busy" || phase === "done"}
                    >
                        {phase === "busy" ? "Uploading…" : "Upload"}
                    </button>
                </div>
            </div>
        </div>
    );
};

export default FileUploadDialog;
