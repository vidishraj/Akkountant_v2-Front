import {labelSuggestion, vaultCardTitle, vaultDocType} from "../../utils/vaultDocType.ts";
import {watermarkStamp, WATERMARK_PURPOSE_MAX} from "../../utils/vaultWatermark.ts";
import {useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState} from 'react';
import style from './Files.module.scss';
import {TrashedFileData, UserFileData, UserFolderData} from '../../utils/interfaces';
import {
    uploadVaultFile,
    listAllFolders,
    listVaultFiles,
    downloadVaultFile,
    viewVaultFile,
    deleteVaultFile,
    updateFileLabel,
    moveFile,
    createFolder,
    renameFolder,
    deleteFolder,
    listTrash,
    restoreTrashedFile,
    hardDeleteTrashedFile,
    listRenewals,
    setFileRenewal,
} from '../../services/fileStorageService';
import {
    isRenewalKind,
    localIsoDate,
    parseRenewals,
    RENEWAL_KINDS,
    renewalCards,
    renewalInputError,
    RenewalItem,
    RenewalKind,
} from '../../utils/renewals';
import {useMessage} from '../../contexts/MessageContext';
import useModalA11y from '../../hooks/useModalA11y';
import useMenuKeyboard from '../../hooks/useMenuKeyboard';
import {
    clampMenuPosition,
    loadFolderOptions,
    FolderOption,
    HARD_DELETE_WORD,
    hardDeleteConfirmed,
    partitionUploads,
    SkippedUpload,
    skippedSummary,
    uploadErrorText,
    VAULT_ALLOWED_EXTENSIONS,
    VAULT_MAX_BYTES,
    vaultPreviewType,
} from '../../utils/vaultFiles';

// ak-5tbv (mobile S-C4): touch devices get tap-friendly behaviour (no
// accidental rename on a title tap). Read at event time, not render time.
const isCoarsePointer = (): boolean =>
    typeof window !== 'undefined' && window.matchMedia?.('(pointer: coarse)').matches === true;
const isPhoneWidth = (): boolean =>
    typeof window !== 'undefined' && window.matchMedia?.('(max-width: 600px)').matches === true;
import {activityDate} from '../../utils/displayFormat';
import {onReconnect} from '../../utils/connectivity';
import {ENCRYPTED_PDF_WATERMARK_NOTE, isEncryptedPdfError, isLatestRequest, withoutPending} from '../../utils/vaultPending';
import {watermarkColor} from '../../utils/watermarkColor';

// ──────────────────────────────── FE-10 (ak-2o3x) PII containment ─────────
// Document-type classification from filename + label + extension. This is
// the §4 critical path: thumbnails MUST default to type icons, NEVER raw
// file contents (brief 07 §7). The classifier has deliberately-broad
// patterns because mislabeling as "Identity" fails *closed* (icon shown
// instead of content) — the only failure mode worth optimizing for.
type FileCategory = 'identity' | 'insurance' | 'tax' | 'travel' | 'property' | 'other';

interface CategoryMeta {
    key: FileCategory;
    label: string;
    icon: string;     // phosphor ph-* name
    isIdentity: boolean; // governs the lock-affordance shown on the card
}

const CATEGORY_META: Record<FileCategory, CategoryMeta> = {
    // ak-71dv: group icons as in the design (Files.dc.html G list).
    identity: {key: 'identity', label: 'Identity', icon: 'ph-identification-card', isIdentity: true},
    insurance: {key: 'insurance', label: 'Insurance', icon: 'ph-umbrella', isIdentity: false},
    tax: {key: 'tax', label: 'Tax', icon: 'ph-calculator', isIdentity: false},
    travel: {key: 'travel', label: 'Travel', icon: 'ph-airplane-tilt', isIdentity: true},
    property: {key: 'property', label: 'Property', icon: 'ph-house-line', isIdentity: false},
    other: {key: 'other', label: 'Other', icon: 'ph-file', isIdentity: false},
};

/**
 * Classify a file into a vault category from filename + label + extension.
 * Case-insensitive substring match; first-hit wins. Identity patterns (DL /
 * Aadhaar / PAN / Passport) take precedence because misclassifying an
 * identity doc as "Other" would surface a generic icon instead of flagging
 * it for the lock affordance.
 */
function classifyFile(f: UserFileData): FileCategory {
    const needle = (
        (f.original_filename || '') +
        ' ' +
        (f.label || '') +
        ' ' +
        (f.file_type || '')
    ).toLowerCase();

    if (/\b(aadhaar|aadhar|pan|voter)\b|pan[\s_-]?card/.test(needle)) return 'identity';
    if (/driving|licen[sc]e|\bdl\b|dl[\s_-]?no/.test(needle)) return 'identity';
    // ak-71dv: the design files a passport under Identity (it was its own
    // Travel group; both are isIdentity, so the protections are unchanged).
    if (/passport/.test(needle)) return 'identity';
    if (/visa|ticket|boarding|itinerary/.test(needle)) return 'travel';
    if (/insur|policy|mediclaim|health|motor|bike|car[\s_-]?insur/.test(needle)) return 'insurance';
    if (/tax|itr|form\s?16|26as|tds|gst/.test(needle)) return 'tax';
    if (/rent|lease|property|deed|sale[\s_-]?agreement|khata/.test(needle)) return 'property';
    return 'other';
}

/**
 * File-extension → Phosphor icon fallback for the `other` category.
 */
function iconForExtension(ext: string): string {
    const e = (ext || '').toLowerCase();
    if (e === 'pdf') return 'ph-file-pdf';
    if (e === 'zip') return 'ph-file-zip';
    if (['jpg', 'jpeg', 'png', 'gif', 'bmp', 'webp'].includes(e)) return 'ph-image';
    return 'ph-file';
}

const ALLOWED_EXTENSIONS = VAULT_ALLOWED_EXTENSIONS;

/** Group heading count, as in the design: "1 item" / "3 items". */
function itemCount(n: number): string {
    return `${n} ${n === 1 ? 'item' : 'items'}`;
}

function formatFileSize(bytes: number): string {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

interface BreadcrumbItem {
    id: string | null;
    name: string;
}

const Files = () => {
    const {setPayload} = useMessage();
    const [files, setFiles] = useState<UserFileData[]>([]);
    const [folders, setFolders] = useState<UserFolderData[]>([]);
    const [loading, setLoading] = useState(true);
    // ak-eivx (cgxj b3 P1-3): a failed load is NOT "No files uploaded yet".
    const [loadError, setLoadError] = useState(false);

    // Folder navigation
    const [currentFolderId, setCurrentFolderId] = useState<string | null>(null);
    // ak-5tbv (audit ak-5pas): the folder on screen NOW, for async work that
    // finishes later (the 5 s delete timers reloaded the folder they were
    // started in into whatever folder was open by then).
    const currentFolderIdRef = useRef<string | null>(null);
    currentFolderIdRef.current = currentFolderId;
    const [breadcrumbs, setBreadcrumbs] = useState<BreadcrumbItem[]>([{id: null, name: 'Root'}]);

    // Upload dialog
    const [showUpload, setShowUpload] = useState(false);
    const [selectedFile, setSelectedFile] = useState<File | null>(null);
    const [selectedFiles, setSelectedFiles] = useState<File[]>([]);
    const [uploadMode, setUploadMode] = useState<'file' | 'folder'>('file');
    const [label, setLabel] = useState('');
    const [uploading, setUploading] = useState(false);
    const [uploadProgress, setUploadProgress] = useState('');
    // ak-5tbv (audit ak-5pas): files a folder pick left out, and per-file
    // upload failures with the BE's reason (both used to vanish silently).
    const [skippedUploads, setSkippedUploads] = useState<SkippedUpload[]>([]);
    const [uploadErrors, setUploadErrors] = useState<{name: string; message: string}[]>([]);
    const [dragging, setDragging] = useState(false);
    const fileInputRef = useRef<HTMLInputElement>(null);
    const folderInputRef = useRef<HTMLInputElement>(null);

    // Preview modal
    const [previewFile, setPreviewFile] = useState<UserFileData | null>(null);
    const [previewUrl, setPreviewUrl] = useState<string | null>(null);
    const [previewLoading, setPreviewLoading] = useState(false);

    // Editing label
    const [editingLabelId, setEditingLabelId] = useState<string | null>(null);
    const [editLabelValue, setEditLabelValue] = useState('');

    // Folder dialogs
    const [showCreateFolder, setShowCreateFolder] = useState(false);
    const [newFolderName, setNewFolderName] = useState('');
    const [renamingFolderId, setRenamingFolderId] = useState<string | null>(null);
    const [renameFolderValue, setRenameFolderValue] = useState('');

    // Move file dialog
    const [movingFile, setMovingFile] = useState<UserFileData | null>(null);
    // ak-71dv: undefined = no target picked yet (Move stays disabled); null = All documents.
    const [moveTargetFolderId, setMoveTargetFolderId] = useState<string | null | undefined>(undefined);
    // ak-5tbv: every folder (nested too), not only the top level.
    const [allFolders, setAllFolders] = useState<FolderOption[]>([]);
    const [allFoldersLoading, setAllFoldersLoading] = useState(false);

    // Context menu
    const [contextMenu, setContextMenu] = useState<{x: number; y: number; file?: UserFileData; folder?: UserFolderData} | null>(null);
    // ak-5tbv (mobile S-C4): measured, viewport-clamped position (null until
    // measured, so the menu never flashes off-screen). Phones use a sheet.
    const [menuPos, setMenuPos] = useState<{left: number; top: number} | null>(null);
    const menuRef = useRef<HTMLDivElement>(null);
    const menuTriggerRef = useRef<HTMLElement | null>(null);

    // ─── FE-22 (ak-015p) polish-bundle state ─────────────────────────────
    // (1) Scan-from-phone dialog: stub UX surface that explains the
    //     planned email-to-vault OTP+QR flow. Button in header; no BE wire
    //     until a dedicated endpoint lands.
    const [showScanFromPhone, setShowScanFromPhone] = useState(false);

    // (2) View-mode toggle: 'grid' (current default) vs 'list'. Persists
    //     only for the session; no localStorage yet (overseer may want
    //     different defaults per device later).
    const [viewMode, setViewMode] = useState<'grid' | 'list'>('grid');

    // (3) Covers on/off: SECOND gate on identity-document reveal. When
    //     ON (the default), identity thumbnails stay hidden until the
    //     per-card eye reveal fires. When OFF ("covers off"), ALL
    //     identity thumbnails render by default — effectively a
    //     session-scoped "I'm alone, show everything" affordance.
    const [coversOff, setCoversOff] = useState(false);
    // ak-71dv (design Files.dc.html "Names hidden / Names shown"): the same
    // toggle also covers NAMES. Hidden (the default): an unlabelled file reads
    // as its document type ("PAN card", "PDF document") everywhere it is named:
    // cards, trash, dialogs, toasts, preview. Shown: the real filename. A label
    // the Overseer typed always wins. Downloads and search still use the real
    // filename (search placeholder: "Search filename or label…").
    const namesHidden = !coversOff;
    const nameOf = useCallback(
        (f: {original_filename?: string | null; label?: string | null; file_extension?: string | null}) =>
            vaultCardTitle(f, namesHidden),
        [namesHidden],
    );

    // ak-cw3d (FE-20): watermark-on-download modal for identity docs.
    // When the overseer clicks Download on an identity-category file
    // (passport / aadhaar / pan / DL / travel-identity), intercept the
    // normal downloadVaultFile path and open a modal that offers:
    //   - "Download with watermark" (FE-only pdf-lib / canvas overlay)
    //   - "Download original without watermark" (opt-out)
    // Non-identity files download unchanged (no modal).
    const [downloadWatermarkFile, setDownloadWatermarkFile] = useState<UserFileData | null>(null);
    const [watermarking, setWatermarking] = useState<boolean>(false);
    // ak-71dv (design dlg 'download'): what the copy is for, and the opt-out.
    const [watermarkPurpose, setWatermarkPurpose] = useState<string>('');
    const [watermarkSkip, setWatermarkSkip] = useState<boolean>(false);

    // ak-iqa6 (ak-kxdr companion FE): Trash surface state.
    // ak-71dv: the trashed files show in an inline panel (showTrash);
    // the list is a sibling of the active one (not a nested folder) — it has its own
    // fetch path, its own card shape, and its own action set
    // (Restore + Hard-delete). No overlap with the active-view
    // upload / folder / reveal flows.
// ak-71dv: Recently deleted is an inline panel above the documents (design),
    // not a separate view.
    const [showTrash, setShowTrash] = useState<boolean>(false);
    const [trashedFiles, setTrashedFiles] = useState<TrashedFileData[]>([]);
    const [trashLoading, setTrashLoading] = useState<boolean>(false);
    const [trashCount, setTrashCount] = useState<number>(0);
    // Hard-delete confirmation modal — EXACT-match required on the
    // file id (destructive-gate pattern; precedent GitHub's "type
    // the repo name"). BE additionally enforces the match server-
    // side, but UX gate stops the call from firing at all unless
    // the overseer has typed the full id.
    const [hardDeleteFile, setHardDeleteFile] = useState<TrashedFileData | null>(null);
    const [hardDeleteConfirmInput, setHardDeleteConfirmInput] = useState<string>("");
    const [hardDeleting, setHardDeleting] = useState<boolean>(false);

    // (4) Peek dialog: lightweight "glance" at a file's first-page
    //     thumbnail. Opened by clicking the card body (not an action
    //     icon). Never cached across modal closes — state resets on
    //     close. This is DIFFERENT from the full Preview below, which
    //     fetches the full file bytes via `viewVaultFile`.
    const [peekFile, setPeekFile] = useState<UserFileData | null>(null);

    // ─── FE-10 (ak-2o3x) PII state ────────────────────────────────────────
    // Search over filename/label — brief 07 critical for 100+ item vaults.
    const [searchTerm, setSearchTerm] = useState('');

    // Revealed set: file IDs where the user has EXPLICITLY clicked the eye
    // icon to show the real thumbnail. `undefined` or absent → show the
    // type-icon (default-hidden state). Design choice per bead: a one-shot
    // auto-hide after 5s keeps the surface safe for ambient screenshotting
    // while still allowing a quick glance.
    const [revealedIds, setRevealedIds] = useState<Set<string>>(new Set());
    const revealTimersRef = useRef<Map<string, number>>(new Map());

    const toggleReveal = useCallback((fileId: string) => {
        setRevealedIds((prev) => {
            const next = new Set(prev);
            if (next.has(fileId)) {
                // Explicit hide.
                next.delete(fileId);
                const t = revealTimersRef.current.get(fileId);
                if (t) {
                    window.clearTimeout(t);
                    revealTimersRef.current.delete(fileId);
                }
            } else {
                next.add(fileId);
                // Auto-hide after 5s — single-shot preview per bead.
                const timerId = window.setTimeout(() => {
                    setRevealedIds((p) => {
                        const n = new Set(p);
                        n.delete(fileId);
                        return n;
                    });
                    revealTimersRef.current.delete(fileId);
                }, 5000);
                revealTimersRef.current.set(fileId, timerId);
            }
            return next;
        });
    }, []);

    // Cleanup timers on unmount so a stale reveal doesn't fire after the
    // page navigates away.
    useEffect(() => {
        return () => {
            revealTimersRef.current.forEach((t) => window.clearTimeout(t));
            revealTimersRef.current.clear();
        };
    }, []);

    // Soft-delete + undo window (5s). The BE has no soft-delete endpoint,
    // so FE emulates one: on confirm, hide the card + fire an undo toast;
    // if the user doesn't click undo within 5s, call the real delete API.
    // Dialog state for the Nocturne confirm-gate (replaces window.confirm).
    const [deleteConfirmFile, setDeleteConfirmFile] = useState<UserFileData | null>(null);
    // ─── ak-zl3o MINOR 1: pendingDeletes is a Map keyed by file.id so
    // concurrent soft-deletes each keep their own undo window. Mirrors the
    // existing `revealTimersRef: Map<string, number>` pattern. The prior
    // single-slot shape silently dropped the first file's undo affordance
    // whenever a second delete was confirmed inside the 5s window.
    const [pendingDeletes, setPendingDeletes] = useState<Map<string, {
        file: UserFileData;
        timerId: number;
    }>>(new Map());
    const deleteDialogRef = useRef<HTMLDivElement>(null);
    useModalA11y({
        open: deleteConfirmFile !== null,
        panelRef: deleteDialogRef as React.RefObject<HTMLElement>,
        onBack: () => setDeleteConfirmFile(null),
    });

    // ─── ak-zl3o MINOR 2: folder delete now routes through the same
    // Nocturne destructive-variant gate as file delete (replaces the
    // native window.confirm path). Soft-delete semantics mirror file
    // delete: 5s undo window before the BE call fires. Files inside the
    // folder are relocated to the parent by the BE on `deleteFolder`;
    // the undo window gives the user a chance to abort before that.
    const [deleteConfirmFolder, setDeleteConfirmFolder] = useState<UserFolderData | null>(null);
    const [pendingFolderDeletes, setPendingFolderDeletes] = useState<Map<string, {
        folder: UserFolderData;
        timerId: number;
    }>>(new Map());
    const deleteFolderDialogRef = useRef<HTMLDivElement>(null);
    // fkqi F21: the ids in an undo window, readable from loadFiles.
    const pendingFileIdsRef = useRef<ReadonlySet<string>>(new Set());
    const pendingFolderIdsRef = useRef<ReadonlySet<string>>(new Set());
    useEffect(() => { pendingFileIdsRef.current = new Set(pendingDeletes.keys()); }, [pendingDeletes]);
    useEffect(() => { pendingFolderIdsRef.current = new Set(pendingFolderDeletes.keys()); }, [pendingFolderDeletes]);
    useModalA11y({
        open: deleteConfirmFolder !== null,
        panelRef: deleteFolderDialogRef as React.RefObject<HTMLElement>,
        onBack: () => setDeleteConfirmFolder(null),
    });

    // ak-ncfr MINOR 1 (ak-iqa6 follow-up): wire useModalA11y + panel
    // ref for the HARD-delete dialog so Tab stays trapped inside the
    // modal and focus restores to the trigger on close — the two
    // sibling destructive dialogs on this page already do this, and
    // §5's destructive-gate precedent (ak-9aqn / ak-c453 / ak-17w0 /
    // ak-phfs) always traps focus. Esc / autoFocus-on-input / the
    // guarded Cancel already worked; this closes the a11y
    // consistency gap.
    const hardDeleteDialogRef = useRef<HTMLDivElement>(null);
    useModalA11y({
        open: hardDeleteFile !== null,
        panelRef: hardDeleteDialogRef as React.RefObject<HTMLElement>,
        onBack: () => { if (!hardDeleting) { setHardDeleteFile(null); setHardDeleteConfirmInput(""); } },
    });

    // ak-3s07: Renewals. undefined = loading, null = this BE has no
    // GET /files/renewals yet (the row stays the old disabled stub).
    const [renewals, setRenewals] = useState<RenewalItem[] | null | undefined>(undefined);
    const [renewalEdit, setRenewalEdit] = useState<{fileId: string | null; kind: RenewalKind | null; date: string; existing: boolean; pick: boolean} | null>(null);
    const [renewalSaving, setRenewalSaving] = useState(false);
    const [renewalError, setRenewalError] = useState<string | null>(null);
    const refreshRenewals = useCallback(async () => {
        try {
            const data = await listRenewals();
            setRenewals(data === null ? null : (parseRenewals(data) ?? []));
        } catch {
            // Keep what is shown; the next vault reload tries again.
            setRenewals((prev) => (prev === undefined ? [] : prev));
        }
    }, []);

    const loadFiles = useCallback(async (folderId: string | null = currentFolderId, clearCache = false) => {
        try {
            const data = await listVaultFiles(folderId, clearCache);
            // ak-5tbv: drop a response for a folder that's no longer open.
            if (folderId !== currentFolderIdRef.current) return;
            // fkqi F21: keep items in their undo window out of a reload.
            setFiles(withoutPending(data.files, pendingFileIdsRef.current));
            setFolders(withoutPending(data.folders, pendingFolderIdsRef.current));
            setLoadError(false);
            void refreshRenewals();
        } catch {
            if (folderId !== currentFolderIdRef.current) return;
            setLoadError(true);
            setPayload({type: 'error', message: 'Failed to load files'});
        } finally {
            if (folderId === currentFolderIdRef.current) setLoading(false);
        }
    }, [setPayload, currentFolderId, refreshRenewals]);

    useEffect(() => {
        loadFiles(currentFolderId);
    }, [currentFolderId]); // eslint-disable-line react-hooks/exhaustive-deps

    // ak-eivx: a load that failed while offline re-runs when the server is back.
    useEffect(() => {
        if (!loadError) return;
        return onReconnect(() => loadFiles(currentFolderIdRef.current));
    }, [loadError, loadFiles]);

    // ak-iqa6: load trashed files. Called on vaultView=='trash'
    // transition + after any restore / hard-delete so the counts +
    // list stay in sync. `clearCache=true` on refresh paths so the
    // axios-cache-interceptor doesn't serve a stale list.
    //
    // ak-ncfr MINOR 2 (ak-iqa6 follow-up): `isActive` optional
    // predicate lets the auto-fire useEffect gate the setState
    // calls on an unmount / vaultView-flip cancelled flag. Same
    // cancelled-flag pattern as ak-oc5s / ak-2k93. Missing predicate
    // = always apply, which keeps future callers (manual refresh
    // button etc) working unchanged.
    const loadTrash = useCallback(
        async (clearCache = false, isActive?: () => boolean) => {
            setTrashLoading(true);
            try {
                const data = await listTrash(clearCache);
                if (isActive && !isActive()) return;
                setTrashedFiles(data.files);
                setTrashCount(data.count);
            } catch {
                if (isActive && !isActive()) return;
                setPayload({type: 'error', message: 'Failed to load trash'});
            } finally {
                if (!isActive || isActive()) {
                    setTrashLoading(false);
                }
            }
        },
        [setPayload],
    );

    // ak-71dv (F6): load the trash once with the page so the toolbar's
    // "Recently deleted · N" count is right before the panel is opened.
    // Cancelled-flag guard as before (ak-ncfr MINOR 2).
    useEffect(() => {
        let cancelled = false;
        void loadTrash(false, () => !cancelled);
        return () => {
            cancelled = true;
        };
    }, [loadTrash]);

    // ak-iqa6: restore a trashed file. On success, remove from the
    // local trash list optimistically + refresh the active list so
    // the restored file re-appears in the grid. Toast the result.
    const handleRestore = useCallback(async (file: TrashedFileData) => {
        try {
            await restoreTrashedFile(file.id);
            setTrashedFiles((prev) => prev.filter((f) => f.id !== file.id));
            setTrashCount((n) => Math.max(0, n - 1));
            // Refresh the active-grid list behind the trash view
            // so the restored card is there when the overseer
            // flips back.
            await loadFiles(currentFolderId, true);
            setPayload({type: 'success', message: `Restored ${nameOf(file)}`});
        } catch {
            setPayload({type: 'error', message: `Failed to restore ${nameOf(file)}`});
        }
    }, [setPayload, loadFiles, currentFolderId, nameOf]);

    // ak-iqa6: hard-delete from trash — EXACT-match confirm_id
    // required BY BE AND enforced in the modal below. Modal's
    // "Delete permanently" button only fires this when the typed
    // input === file.id (so a mis-type can never reach the wire).
    const handleHardDelete = useCallback(async () => {
        if (!hardDeleteFile) return;
        // ak-5tbv: the gate is typing "delete" (a UUID can't be typed on a
        // phone). The BE still gets the exact file id as confirm_id.
        if (!hardDeleteConfirmed(hardDeleteConfirmInput)) return; // UX gate
        setHardDeleting(true);
        try {
            await hardDeleteTrashedFile(hardDeleteFile.id, hardDeleteFile.id);
            setTrashedFiles((prev) => prev.filter((f) => f.id !== hardDeleteFile.id));
            setTrashCount((n) => Math.max(0, n - 1));
            setPayload({
                type: 'success',
                message: `Permanently deleted ${nameOf(hardDeleteFile)}`,
            });
            setHardDeleteFile(null);
            setHardDeleteConfirmInput("");
        } catch {
            setPayload({
                type: 'error',
                message: `Failed to hard-delete ${nameOf(hardDeleteFile)}`,
            });
        } finally {
            setHardDeleting(false);
        }
    }, [hardDeleteFile, hardDeleteConfirmInput, setPayload, nameOf]);

    // Esc-to-cancel on the hard-delete modal. Blocked mid-flight so
    // the user doesn't accidentally drop a half-sent DELETE.
    useEffect(() => {
        if (!hardDeleteFile) return;
        const onKey = (e: KeyboardEvent) => {
            if (e.key === 'Escape' && !hardDeleting) {
                setHardDeleteFile(null);
                setHardDeleteConfirmInput("");
            }
        };
        document.addEventListener('keydown', onKey);
        return () => document.removeEventListener('keydown', onKey);
    }, [hardDeleteFile, hardDeleting]);

    // Navigate into folder
    const navigateToFolder = (folder: UserFolderData) => {
        setCurrentFolderId(folder.id);
        setBreadcrumbs(prev => [...prev, {id: folder.id, name: folder.name}]);
        setLoading(true);
    };

    // Navigate via breadcrumb
    const navigateToBreadcrumb = (index: number) => {
        const target = breadcrumbs[index];
        setCurrentFolderId(target.id);
        setBreadcrumbs(breadcrumbs.slice(0, index + 1));
        setLoading(true);
    };

    const resetUploadState = () => {
        setSelectedFile(null);
        setSelectedFiles([]);
        setLabel('');
        setUploadProgress('');
        setSkippedUploads([]);
        setUploadErrors([]);
    };

    const closeUpload = () => {
        if (uploading) return;
        setShowUpload(false);
        resetUploadState();
    };

    // Upload single file or folder of files
    const handleUpload = async () => {
        const filesToUpload = uploadMode === 'folder' ? selectedFiles : selectedFile ? [selectedFile] : [];
        if (filesToUpload.length === 0) return;

        // Validate all files
        for (const file of filesToUpload) {
            const ext = file.name.split('.').pop()?.toLowerCase() || '';
            if (!ALLOWED_EXTENSIONS.includes(ext)) {
                setPayload({type: 'error', message: `File type .${ext} is not allowed (${file.name})`});
                return;
            }
            if (file.size > VAULT_MAX_BYTES) {
                setPayload({type: 'error', message: `${file.name} exceeds 10 MB limit`});
                return;
            }
        }

        // ak-5tbv: upload into the folder that was open when Upload was pressed.
        const targetFolderId = currentFolderId;
        setUploading(true);
        setUploadErrors([]);
        let uploaded = 0;
        const failedFiles: File[] = [];
        const errors: {name: string; message: string}[] = [];
        try {
            for (const file of filesToUpload) {
                try {
                    setUploadProgress(`Uploading ${uploaded + failedFiles.length + 1}/${filesToUpload.length}: ${file.name}`);
                    await uploadVaultFile(file, uploadMode === 'file' ? (label || undefined) : undefined, targetFolderId);
                    uploaded++;
                } catch (err) {
                    // ak-5tbv (audit ak-5pas): keep the BE's reason and the file.
                    failedFiles.push(file);
                    errors.push({name: file.name, message: uploadErrorText(err)});
                }
            }
            if (failedFiles.length === 0) {
                setPayload({type: 'success', message: `${uploaded} file${uploaded > 1 ? 's' : ''} uploaded`});
                setShowUpload(false);
                resetUploadState();
            } else {
                // Keep the dialog open with ONLY the failed files still
                // selected, so a retry doesn't re-upload the successes.
                setPayload({
                    type: 'error',
                    message: errors.length === 1 && uploaded === 0
                        ? errors[0].message
                        : `${uploaded} uploaded, ${failedFiles.length} failed`,
                });
                setUploadErrors(errors);
                if (uploadMode === 'folder') setSelectedFiles(failedFiles);
                setUploadProgress('');
            }
            if (uploaded > 0) await loadFiles(currentFolderIdRef.current, true);
        } finally {
            setUploading(false);
            setUploadProgress('');
        }
    };

    // ak-cw3d: push an arbitrary blob into the browser's download chute.
    // Factored out so the watermark + opt-out + non-identity paths all
    // share the same anchor-click trick without duplicating it.
    const triggerBlobDownload = (blob: Blob, filename: string) => {
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = filename;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);
    };

    // ak-cw3d: raw / "opt-out" download — the pre-ak-cw3d behavior.
    // Fetches the vault blob and pushes it to the browser unchanged.
    const downloadOriginal = async (file: UserFileData) => {
        try {
            const blob = await downloadVaultFile(file.id);
            triggerBlobDownload(blob, file.original_filename);
        } catch {
            setPayload({type: 'error', message: 'Download failed'});
        }
    };

    // ak-cw3d (MINOR-1 fix): the watermark date is the overseer's local
    // (IST) calendar date, not UTC. Pre-fix used `new Date().toISOString().
    // slice(0, 10)` which is UTC-formatted — any download between 00:00
    // and 05:30 IST would stamp yesterday's date, weakening the
    // provenance claim the watermark exists to assert. 'en-CA' locale
    // emits ISO-shape YYYY-MM-DD; Asia/Kolkata timezone follows the
    // established convention from PortfolioTrendChart / Home /
    // InvestmentsLanding / WealthDigest.
    const watermarkDateIst = (): string =>
        new Intl.DateTimeFormat('en-CA', {timeZone: 'Asia/Kolkata'}).format(new Date());

    // ak-cw3d: watermark a PDF via pdf-lib. Draws a diagonal translucent
    // banner across every page carrying:
    //   watermarkStamp(): "{purpose or the default} · {IST date} · not for re-share"
    // Returns a Uint8Array of the new PDF bytes. The source PDF is never
    // mutated (pdf-lib clones page content streams on draw).
    const buildWatermarkedPdf = async (bytes: ArrayBuffer, stamp: string): Promise<Uint8Array> => {
        const {PDFDocument, rgb, StandardFonts, degrees} = await import('pdf-lib');
        const doc = await PDFDocument.load(bytes);
        const font = await doc.embedFont(StandardFonts.HelveticaBold);
        const accent = watermarkColor();
        for (const page of doc.getPages()) {
            const {width, height} = page.getSize();
            page.drawText(stamp, {
                x: width * 0.08,
                y: height * 0.5,
                size: Math.max(16, width / 28),
                font,
                color: rgb(accent.r, accent.g, accent.b), // ak-d4id: --color-accent; low-opacity
                opacity: 0.22,
                rotate: degrees(-28),
            });
        }
        return doc.save();
    };

    // ak-cw3d: watermark a raster image via canvas. Draws the original
    // bitmap to a canvas, overlays the same diagonal banner translucent
    // text, and re-encodes via canvas.toBlob. Preserves source dimensions.
    const buildWatermarkedImage = (blob: Blob, mime: string, stamp: string): Promise<Blob> => {
        return new Promise((resolve, reject) => {
            const img = new Image();
            const url = URL.createObjectURL(blob);
            img.onload = () => {
                try {
                    const canvas = document.createElement('canvas');
                    canvas.width = img.naturalWidth;
                    canvas.height = img.naturalHeight;
                    const ctx = canvas.getContext('2d');
                    if (!ctx) throw new Error('No 2D context');
                    ctx.drawImage(img, 0, 0);
                    ctx.save();
                    ctx.globalAlpha = 0.22;
                    ctx.fillStyle = watermarkColor().css; // ak-d4id: --color-accent
                    ctx.translate(canvas.width * 0.5, canvas.height * 0.5);
                    ctx.rotate(-0.49); // ~ -28deg
                    const fontSize = Math.max(16, canvas.width / 24);
                    ctx.font = `bold ${fontSize}px Inter, system-ui, sans-serif`;
                    ctx.textAlign = 'center';
                    ctx.textBaseline = 'middle';
                    ctx.fillText(stamp, 0, 0);
                    ctx.restore();
                    URL.revokeObjectURL(url);
                    canvas.toBlob(
                        (out) => (out ? resolve(out) : reject(new Error('toBlob returned null'))),
                        mime || 'image/png',
                        0.95,
                    );
                } catch (err) {
                    URL.revokeObjectURL(url);
                    reject(err);
                }
            };
            img.onerror = () => {
                URL.revokeObjectURL(url);
                reject(new Error('Image load failed'));
            };
            img.src = url;
        });
    };

    // ak-cw3d: watermarked download. Fetches the vault blob, dispatches
    // by file type to the PDF or image watermark pipeline, then triggers
    // the browser download. Unsupported types (e.g. docx) fall back to
    // the original download with an info toast — watermark can't be
    // reliably applied client-side to those formats.
    const downloadWithWatermark = async (file: UserFileData) => {
        setWatermarking(true);
        let keepDialog = false;
        const stamp = watermarkStamp(watermarkPurpose, watermarkDateIst());
        try {
            const blob = await downloadVaultFile(file.id);
            const ext = (file.file_extension || '').toLowerCase();
            const mime = file.file_type || '';
            if (ext === 'pdf' || mime === 'application/pdf') {
                const bytes = await blob.arrayBuffer();
                const out = await buildWatermarkedPdf(bytes, stamp);
                // Wrap in a fresh ArrayBuffer so the Blob constructor sees
                // a plain BlobPart (avoids SharedArrayBuffer issues).
                const copy = new Uint8Array(out).buffer;
                triggerBlobDownload(
                    new Blob([copy], {type: 'application/pdf'}),
                    file.original_filename,
                );
            } else if (isImage(mime)) {
                const out = await buildWatermarkedImage(blob, mime, stamp);
                triggerBlobDownload(out, file.original_filename);
            } else {
                // Unsupported for client-side watermark — fall back and
                // tell the overseer so they can decide whether to pick
                // "original" or re-think the share.
                triggerBlobDownload(blob, file.original_filename);
                setPayload({
                    type: 'info',
                    message: `Watermark not supported for .${ext} — downloaded original.`,
                });
            }
        } catch (e) {
            // fkqi F25: an encrypted PDF can't be stamped; keep the dialog
            // open on its "original" option instead of a generic failure.
            if (isEncryptedPdfError(e)) {
                keepDialog = true;
                setPayload({type: 'warning', message: ENCRYPTED_PDF_WATERMARK_NOTE});
            } else {
                setPayload({type: 'error', message: 'Watermarked download failed'});
            }
        } finally {
            setWatermarking(false);
            if (!keepDialog) setDownloadWatermarkFile(null);
        }
    };

    // ak-cw3d: entry point. Identity-category files (passport / aadhaar /
    // PAN / driving license / travel-identity) open the watermark modal;
    // everything else downloads directly as before. CATEGORY_META owns
    // the isIdentity flag used by both this gate and the per-card lock
    // affordance.
    const handleDownload = async (file: UserFileData) => {
        const cat = CATEGORY_META[classifyFile(file)];
        if (cat.isIdentity) {
            setWatermarkPurpose('');
            setWatermarkSkip(false);
            setDownloadWatermarkFile(file);
            return;
        }
        return downloadOriginal(file);
    };

    // Delete file (FE-10): NEVER call deleteVaultFile directly. Open the
    // Nocturne confirm-gate modal first. On confirm, enter soft-delete:
    // hide the card locally + schedule the real BE delete after 5s. The
    // undo toast lets the user cancel the pending delete within that
    // window. Preserves the pre-FE-10 success/failure semantics.
    const handleDelete = (file: UserFileData) => {
        setDeleteConfirmFile(file);
    };

    const confirmDelete = () => {
        const file = deleteConfirmFile;
        setDeleteConfirmFile(null);
        if (!file) return;

        // Local soft-hide: filter the card out of the visible list
        // optimistically. We re-insert if the user clicks undo; otherwise
        // the real BE call fires + loadFiles refreshes.
        setFiles((prev) => prev.filter((f) => f.id !== file.id));

        const timerId = window.setTimeout(async () => {
            // Clear this file's entry from the Map so its undo toast
            // disappears; other in-flight deletes are unaffected.
            setPendingDeletes((prev) => {
                if (!prev.has(file.id)) return prev;
                const next = new Map(prev);
                next.delete(file.id);
                return next;
            });
            try {
                await deleteVaultFile(file.id);
                // ak-71dv: the undo toast already said "moved to Recently
                // deleted"; refresh the list and the trash count.
                await loadFiles(currentFolderIdRef.current, true);
                void loadTrash(true);
            } catch {
                setPayload({type: 'error', message: 'Delete failed'});
                // Restore the card — the BE never actually deleted it.
                await loadFiles(currentFolderIdRef.current, true);
            }
        }, 5000);

        setPendingDeletes((prev) => {
            const next = new Map(prev);
            next.set(file.id, {file, timerId});
            return next;
        });
    };

    const undoDelete = (fileId: string) => {
        const entry = pendingDeletes.get(fileId);
        if (!entry) return;
        window.clearTimeout(entry.timerId);
        // Restore the file into the local list; its position may shift
        // but the user's mental model is "the card came back" — accurate.
        // ak-5tbv: only if its folder is still the one on screen.
        if ((entry.file.folder_id ?? null) === currentFolderIdRef.current) {
            setFiles((prev) => [entry.file, ...prev]);
        }
        setPendingDeletes((prev) => {
            const next = new Map(prev);
            next.delete(fileId);
            return next;
        });
        setPayload({type: 'success', message: 'Delete undone'});
    };

    // Preview
    // fkqi F20: only the latest preview request may show; a replaced or
    // late blob URL is revoked, never leaked.
    const previewSeqRef = useRef(0);
    const handlePreview = async (file: UserFileData) => {
        // ak-gowv X2: render with a type pinned from the extension (PDF or a
        // raster image), never the served type, so an HTML file can't run.
        const previewType = vaultPreviewType(file);
        if (!previewType) {
            setPayload({type: 'info', message: 'No preview for this file type. Download it instead.'});
            return;
        }
        const token = ++previewSeqRef.current;
        setPreviewUrl((prev) => { if (prev) URL.revokeObjectURL(prev); return null; });
        setPreviewFile(file);
        setPreviewLoading(true);
        try {
            const blob = await viewVaultFile(file.id);
            if (!isLatestRequest(token, previewSeqRef.current)) return;
            setPreviewUrl(URL.createObjectURL(new Blob([blob], {type: previewType})));
        } catch {
            if (!isLatestRequest(token, previewSeqRef.current)) return;
            setPayload({type: 'error', message: 'Failed to load preview'});
            setPreviewFile(null);
        } finally {
            if (isLatestRequest(token, previewSeqRef.current)) setPreviewLoading(false);
        }
    };

    const closePreview = () => {
        previewSeqRef.current += 1;
        if (previewUrl) URL.revokeObjectURL(previewUrl);
        setPreviewUrl(null);
        setPreviewFile(null);
        setPreviewLoading(false);
    };

    // Label editing
    const handleLabelSave = async (fileId: string) => {
        try {
            await updateFileLabel(fileId, editLabelValue);
            setEditingLabelId(null);
            await loadFiles(currentFolderId, true);
        } catch {
            setPayload({type: 'error', message: 'Failed to update label'});
        }
    };

    // ak-aukp: one-click "Label as X?" (design) — same endpoint as the
    // inline label edit; refreshes the list so the title updates.
    const applyLabelSuggestion = async (fileId: string, label: string) => {
        try {
            await updateFileLabel(fileId, label);
            await loadFiles(currentFolderId, true);
        } catch {
            setPayload({type: 'error', message: 'Failed to update label'});
        }
    };

    // Create folder
    const handleCreateFolder = async () => {
        if (!newFolderName.trim()) return;
        try {
            await createFolder(newFolderName.trim(), currentFolderId);
            setPayload({type: 'success', message: 'Folder created'});
            setShowCreateFolder(false);
            setNewFolderName('');
            await loadFiles(currentFolderId, true);
        } catch {
            setPayload({type: 'error', message: 'Failed to create folder'});
        }
    };

    // Rename folder
    // ak-71dv: opened from the folder card menu and the in-folder bar; the
    // same dialog as Create Folder, titled "Rename Folder" (design).
    const startRenameFolder = (folder: {id: string | null; name: string}) => {
        if (!folder.id) return;
        setRenamingFolderId(folder.id);
        setRenameFolderValue(folder.name);
    };

    const handleRenameFolder = async (folderId: string) => {
        if (!renameFolderValue.trim()) return;
        try {
            await renameFolder(folderId, renameFolderValue.trim());
            setRenamingFolderId(null);
            setRenameFolderValue('');
            await loadFiles(currentFolderId, true);
            // Update breadcrumb if renamed folder is in the path
            setBreadcrumbs(prev => prev.map(b => b.id === folderId ? {...b, name: renameFolderValue.trim()} : b));
        } catch {
            setPayload({type: 'error', message: 'Failed to rename folder'});
        }
    };

    // Delete folder (ak-zl3o MINOR 2): replaces the native window.confirm
    // path with the Nocturne destructive-variant gate (role="alertdialog"
    // + ph-warning + useModalA11y focus-trap + 5s soft-delete undo window).
    // Mirrors the file-delete pattern exactly — see handleDelete /
    // confirmDelete / undoDelete above.
    const handleDeleteFolder = (folder: UserFolderData) => {
        setDeleteConfirmFolder(folder);
    };

    const confirmDeleteFolder = () => {
        const folder = deleteConfirmFolder;
        setDeleteConfirmFolder(null);
        if (!folder) return;

        // Local soft-hide: remove the folder from the visible list
        // optimistically. On undo we re-insert; otherwise the BE call
        // fires at timer-expiry and loadFiles refreshes.
        setFolders((prev) => prev.filter((f) => f.id !== folder.id));

        const timerId = window.setTimeout(async () => {
            setPendingFolderDeletes((prev) => {
                if (!prev.has(folder.id)) return prev;
                const next = new Map(prev);
                next.delete(folder.id);
                return next;
            });
            try {
                await deleteFolder(folder.id);
                setPayload({type: 'success', message: 'Folder deleted'});
                await loadFiles(currentFolderIdRef.current, true);
            } catch {
                setPayload({type: 'error', message: 'Failed to delete folder'});
                // Restore — the BE never actually deleted it.
                await loadFiles(currentFolderIdRef.current, true);
            }
        }, 5000);

        setPendingFolderDeletes((prev) => {
            const next = new Map(prev);
            next.set(folder.id, {folder, timerId});
            return next;
        });
    };

    const undoDeleteFolder = (folderId: string) => {
        const entry = pendingFolderDeletes.get(folderId);
        if (!entry) return;
        window.clearTimeout(entry.timerId);
        if ((entry.folder.parent_folder_id ?? null) === currentFolderIdRef.current) {
            setFolders((prev) => [entry.folder, ...prev]);
        }
        setPendingFolderDeletes((prev) => {
            const next = new Map(prev);
            next.delete(folderId);
            return next;
        });
        setPayload({type: 'success', message: 'Delete undone'});
    };

    // Move file
    const handleMoveFile = async () => {
        if (!movingFile || moveTargetFolderId === undefined) return;
        const target = moveTargetFolderId;
        const targetName = target === null
            ? 'All documents'
            : (allFolders.find((f) => f.id === target)?.path.split(' / ').pop() ?? 'the folder');
        try {
            await moveFile(movingFile.id, target);
            setPayload({type: 'success', message: `Moved to ${targetName}`});
            setMovingFile(null);
            await loadFiles(currentFolderId, true);
        } catch {
            setPayload({type: 'error', message: 'Failed to move file'});
        }
    };

    const openMoveDialog = async (file: UserFileData) => {
        setMovingFile(file);
        setMoveTargetFolderId(undefined);
        // ak-5tbv (audit ak-5pas): list every folder, nested ones included
        // (it listed only the top level). ak-75br: one GET /folders; an
        // older BE without it falls back to the one-call-per-folder walk.
        setAllFolders([]);
        setAllFoldersLoading(true);
        try {
            setAllFolders(await loadFolderOptions(listAllFolders, async (parentId) => (await listVaultFiles(parentId)).folders));
        } catch {
            setAllFolders([]);
        } finally {
            setAllFoldersLoading(false);
        }
    };

    // Context menu
    const handleContextMenu = (e: React.MouseEvent, file?: UserFileData, folder?: UserFolderData) => {
        e.preventDefault();
        e.stopPropagation();
        // ak-5tbv (mobile S-C4): anchor to the ⋯ button when it was the
        // trigger (a keyboard "click" reports 0,0); otherwise the tap point.
        const trigger = e.currentTarget as HTMLElement;
        menuTriggerRef.current = trigger;
        let x = e.clientX;
        let y = e.clientY;
        if (trigger.tagName === 'BUTTON') {
            const r = trigger.getBoundingClientRect();
            x = r.right;
            y = r.bottom + 4;
        }
        setMenuPos(null);
        setContextMenu({x, y, file, folder});
    };

    const closeContextMenu = useCallback(() => setContextMenu(null), []);

    // ak-5tbv (mobile S-C4): the menu opened at the raw tap point, so near
    // the right or bottom edge Preview/Move/Rename/Delete were off-screen.
    // Measure it, then flip/clamp into the viewport. Phones get a bottom
    // sheet from CSS instead, so no position is applied there.
    useLayoutEffect(() => {
        if (!contextMenu || !menuRef.current) return;
        if (isPhoneWidth()) {
            setMenuPos({left: 0, top: 0});
            return;
        }
        const r = menuRef.current.getBoundingClientRect();
        // A ⋯ trigger anchors the menu's right edge to the button's right.
        const fromButton = menuTriggerRef.current?.tagName === 'BUTTON';
        const x = fromButton ? contextMenu.x - r.width : contextMenu.x;
        setMenuPos(clampMenuPosition(x, contextMenu.y, r.width, r.height, window.innerWidth, window.innerHeight));
    }, [contextMenu]);

    useMenuKeyboard(contextMenu !== null && menuPos !== null, menuRef, menuTriggerRef, closeContextMenu);

    useEffect(() => {
        const handler = () => closeContextMenu();
        window.addEventListener('click', handler);
        return () => window.removeEventListener('click', handler);
    }, [closeContextMenu]);

    // ak-cw3d: Esc-to-cancel on the watermark modal. Blocked while a
    // watermark render is in flight so the user doesn't accidentally
    // drop a half-rendered PDF to the floor.
    useEffect(() => {
        if (!downloadWatermarkFile) return;
        const onKey = (e: KeyboardEvent) => {
            if (e.key === 'Escape' && !watermarking) {
                setDownloadWatermarkFile(null);
            }
        };
        document.addEventListener('keydown', onKey);
        return () => document.removeEventListener('keydown', onKey);
    }, [downloadWatermarkFile, watermarking]);

    // ak-5tbv (audit ak-5pas): the create-folder, move, upload, peek,
    // preview, watermark and scan overlays had no dialog role, no Esc and no
    // focus trap. Each panel gets useModalA11y; one Esc handler closes the
    // topmost. (Watermark and hard-delete keep their own Esc handlers,
    // which also guard an in-flight action, so this one stands aside.)
    const createFolderPanelRef = useRef<HTMLDivElement>(null);
    const movePanelRef = useRef<HTMLDivElement>(null);
    const uploadPanelRef = useRef<HTMLDivElement>(null);
    const peekPanelRef = useRef<HTMLDivElement>(null);
    const previewPanelRef = useRef<HTMLDivElement>(null);
    const watermarkPanelRef = useRef<HTMLDivElement>(null);
    const scanPanelRef = useRef<HTMLDivElement>(null);
    const renewalPanelRef = useRef<HTMLDivElement>(null);
    useModalA11y({open: showCreateFolder || renamingFolderId !== null, panelRef: createFolderPanelRef as React.RefObject<HTMLElement>});
    useModalA11y({open: movingFile !== null, panelRef: movePanelRef as React.RefObject<HTMLElement>});
    useModalA11y({
        open: renewalEdit !== null,
        panelRef: renewalPanelRef as React.RefObject<HTMLElement>,
        onBack: () => { if (!renewalSaving) setRenewalEdit(null); },
    });

    const openRenewal = (fileId: string | null, kind: RenewalKind | null, date: string | null | undefined) => {
        setRenewalError(null);
        setRenewalEdit({fileId, kind, date: date ?? '', existing: !!fileId && (renewals ?? []).some((r) => r.file_id === fileId), pick: !fileId});
    };
    const openRenewalForFile = (file: UserFileData) => {
        const known = (renewals ?? []).find((r) => r.file_id === file.id);
        const kind = known?.renewal_kind ?? (isRenewalKind(file.renewal_kind) ? file.renewal_kind : null);
        openRenewal(file.id, kind, known ? known.expiry_date : file.expiry_date);
    };
    const saveRenewal = async (clear = false) => {
        if (!renewalEdit || renewalSaving) return;
        const {fileId, kind, date} = renewalEdit;
        if (!fileId) { setRenewalError('Pick the document.'); return; }
        const err = clear ? null : renewalInputError(kind, date);
        if (err) { setRenewalError(err); return; }
        setRenewalSaving(true);
        try {
            await setFileRenewal(fileId, clear ? null : kind, clear ? null : (date.trim() || null));
            setPayload({type: 'success', message: clear ? 'Expiry date removed' : 'Expiry date saved'});
            setRenewalEdit(null);
            await loadFiles(currentFolderIdRef.current, true);
        } catch {
            setRenewalError(clear ? "Couldn't remove the expiry date. Try again." : "Couldn't save the expiry date. Try again.");
        } finally {
            setRenewalSaving(false);
        }
    };
    useModalA11y({open: showUpload, panelRef: uploadPanelRef as React.RefObject<HTMLElement>});
    useModalA11y({open: peekFile !== null, panelRef: peekPanelRef as React.RefObject<HTMLElement>});
    useModalA11y({open: previewFile !== null, panelRef: previewPanelRef as React.RefObject<HTMLElement>});
    useModalA11y({open: downloadWatermarkFile !== null, panelRef: watermarkPanelRef as React.RefObject<HTMLElement>});
    useModalA11y({open: showScanFromPhone, panelRef: scanPanelRef as React.RefObject<HTMLElement>});

    const closeTopOverlayRef = useRef<() => boolean>(() => false);
    closeTopOverlayRef.current = () => {
        if (downloadWatermarkFile || hardDeleteFile) return false;
        if (previewFile) { closePreview(); return true; }
        if (peekFile) { setPeekFile(null); return true; }
        if (deleteConfirmFile) { setDeleteConfirmFile(null); return true; }
        if (deleteConfirmFolder) { setDeleteConfirmFolder(null); return true; }
        if (showScanFromPhone) { setShowScanFromPhone(false); return true; }
        if (showUpload) { if (!uploading) closeUpload(); return true; }
        if (movingFile) { setMovingFile(null); return true; }
        if (showCreateFolder) { setShowCreateFolder(false); setNewFolderName(''); return true; }
        return false;
    };
    useEffect(() => {
        const onKey = (e: KeyboardEvent) => {
            if (e.key !== 'Escape' || e.defaultPrevented) return;
            // An inline rename/label input handles its own Esc.
            if ((e.target as HTMLElement | null)?.closest?.('input') && !(e.target as HTMLElement).closest('[role="dialog"], [role="alertdialog"]')) return;
            if (closeTopOverlayRef.current()) e.preventDefault();
        };
        document.addEventListener('keydown', onKey);
        return () => document.removeEventListener('keydown', onKey);
    }, []);

    // Drag and drop
    const handleDragOver = (e: React.DragEvent) => {
        e.preventDefault();
        setDragging(true);
    };
    const handleDragLeave = () => setDragging(false);
    const handleDrop = (e: React.DragEvent) => {
        e.preventDefault();
        setDragging(false);
        const droppedFiles = Array.from(e.dataTransfer.files);
        setUploadErrors([]);
        if (droppedFiles.length > 1) {
            // ak-5tbv: same skipped-file reporting as a folder pick.
            const {accepted, skipped} = partitionUploads(droppedFiles);
            setUploadMode('folder');
            setSelectedFiles(accepted);
            setSkippedUploads(skipped);
            setSelectedFile(null);
        } else if (droppedFiles.length === 1) {
            setUploadMode('file');
            setSelectedFile(droppedFiles[0]);
            setSelectedFiles([]);
        }
    };

    const isImage = (fileType: string) => fileType.startsWith('image/');

    // FE-10: filter + classify + group. Search matches filename + label
    // (case-insensitive), then classify remaining files by category. The
    // `fileGroups` memo drives the rendered Category section lineup so the
    // user sees Identity / Insurance / Tax grouped together instead of
    // chronological upload order.
    const filteredFiles = useMemo(() => {
        const q = searchTerm.trim().toLowerCase();
        if (!q) return files;
        return files.filter((f) => {
            const needle = (
                (f.original_filename || '') + ' ' + (f.label || '')
            ).toLowerCase();
            return needle.includes(q);
        });
    }, [files, searchTerm]);

    const fileGroups = useMemo(() => {
        const groups: Record<FileCategory, UserFileData[]> = {
            identity: [], insurance: [], tax: [], travel: [], property: [], other: [],
        };
        filteredFiles.forEach((f) => groups[classifyFile(f)].push(f));
        // Only emit categories that actually have files; keep ordering stable
        // so the user's mental map survives filter toggles.
        const order: FileCategory[] = ['identity', 'insurance', 'tax', 'travel', 'property', 'other'];
        return order
            .filter((k) => groups[k].length > 0)
            .map((k) => ({...CATEGORY_META[k], files: groups[k]}));
    }, [filteredFiles]);

    // ak-71dv: the search matches folder names too (design), so a folder
    // group can show alongside matching files.
    const visibleFolders = useMemo(() => {
        const q = searchTerm.trim().toLowerCase();
        return q ? folders.filter((f) => f.name.toLowerCase().includes(q)) : folders;
    }, [folders, searchTerm]);

    const isEmpty = files.length === 0 && folders.length === 0;
    const isFilteredEmpty = !isEmpty && filteredFiles.length === 0 && visibleFolders.length === 0;

    return (
        <div className={style.filesPage} onClick={closeContextMenu}>
            {/* ak-aukp (2026-11-24 design): eyebrow + "Your documents" title
                with the Folder / Scan / Upload actions, then a tools row:
                search, Grid/List, Names hidden/shown, Recently deleted. The
                old Active/Trash segmented toggle (labels overflowed its fixed
                30px cells and overlapped the icons) is replaced by the
                design's single "Recently deleted" toggle. */}
            <div className={style.header}>
                <section className={style.heroRow}>
                    <div className={style.headerLeft}>
                        <span className={style.eyebrow}>
                            <i className="ph-fill ph-lock-simple" aria-hidden/>
                            Document vault · only you
                        </span>
                        <h2 className={style.pageTitle}>
                            Your documents
                        </h2>
                    </div>
                    {(
                        <div className={style.headerActions}>
                            <button
                                type="button"
                                className="btn btn-secondary"
                                onClick={() => setShowCreateFolder(true)}
                            >
                                <i className="ph ph-folder-plus" aria-hidden/>
                                <span>Folder</span>
                            </button>
                            {/* ak-015p (1): Scan from phone — opens the dialog
                                explaining the planned email-to-vault flow. */}
                            <button
                                type="button"
                                onClick={() => setShowScanFromPhone(true)}
                                className={`btn btn-secondary ${style.phoneHidden}`}
                            >
                                <i className="ph ph-device-mobile-camera" aria-hidden/>
                                <span>Scan from phone</span>
                            </button>
                            {/* Upload is the PRIMARY action per brief 07 §7 */}
                            <button
                                type="button"
                                className={`btn btn-primary ${style.uploadBtn}`}
                                onClick={() => setShowUpload(true)}
                            >
                                <i className="ph ph-upload-simple" aria-hidden/>
                                <span>Upload</span>
                            </button>
                        </div>
                    )}
                </section>
                <section className={style.toolsRow}>
                    {/* FE-10 search bar (brief 07 — critical for 100+ item vaults) */}
                    <label className={style.searchHost}>
                        <i className="ph ph-magnifying-glass" aria-hidden/>
                        <input
                            type="text"
                            value={searchTerm}
                            onChange={(e) => setSearchTerm(e.target.value)}
                            placeholder="Search filename or label…"
                            className={style.searchInput}
                            aria-label="Search files"
                        />
                        {searchTerm && (
                            <button
                                type="button"
                                onClick={() => setSearchTerm('')}
                                className={style.searchClear}
                                aria-label="Clear search"
                            >
                                <i className="ph ph-x"/>
                            </button>
                        )}
                    </label>
                    {(<>
                        {/* ak-015p (2): Grid / List segment (design: labelled). */}
                        <div className={style.segment} role="tablist" aria-label="View mode">
                            <button
                                type="button"
                                role="tab"
                                aria-selected={viewMode === 'grid'}
                                onClick={() => setViewMode('grid')}
                                className={`${style.segmentBtn} ${viewMode === 'grid' ? style.segmentBtnActive : ''}`}
                            >
                                <i className="ph ph-squares-four" aria-hidden/>
                                <span>Grid</span>
                            </button>
                            <button
                                type="button"
                                role="tab"
                                aria-selected={viewMode === 'list'}
                                onClick={() => setViewMode('list')}
                                className={`${style.segmentBtn} ${viewMode === 'list' ? style.segmentBtnActive : ''}`}
                            >
                                <i className="ph ph-rows" aria-hidden/>
                                <span>List</span>
                            </button>
                        </div>
                        {/* ak-015p (3) + ak-71dv: one privacy toggle, as in the
                            design ("Names hidden" / "Names shown"). Hidden (the
                            default) covers identity previews AND names unlabelled
                            files by their document type; shown reveals both for
                            this session. */}
                        <button
                            type="button"
                            onClick={() => setCoversOff((v) => !v)}
                            className={`btn btn-secondary ${style.coversToggleBtn}`}
                            aria-pressed={coversOff}
                            title={coversOff
                                ? 'Names shown: filenames and identity previews are visible for this session'
                                : 'Names hidden: unlabelled documents show their type, identity previews stay covered'}
                        >
                            <i className={`ph ${coversOff ? 'ph-eye' : 'ph-eye-slash'}`} aria-hidden/>
                            <span>{coversOff ? 'Names shown' : 'Names hidden'}</span>
                        </button>
                    </>)}
                    {/* ak-iqa6 / ak-aukp / ak-71dv: opens the inline Recently deleted
                        panel (design); the count loads with the page. */}
                    <button
                        type="button"
                        className={`btn btn-ghost ${style.trashToggle}`}
                        aria-expanded={showTrash}
                        aria-controls="vault-recently-deleted"
                        onClick={() => setShowTrash((v) => !v)}
                    >
                        <i className="ph ph-trash" aria-hidden/>
                        <span>{`Recently deleted${trashCount > 0 ? ` · ${trashCount}` : ''}`}</span>
                    </button>
                </section>
            </div>

            {/* ak-aukp / ak-3s07: Renewals (design). One card per kind with the
                soonest expiry recorded on a vault file. An older BE without
                GET /files/renewals keeps the old stub (disabled CTA). Names
                hidden or not, cards name only the kind, never the file. */}
            {breadcrumbs.length <= 1 && !searchTerm && (
                <section className={`${style.renewals} ${Array.isArray(renewals) ? '' : style.phoneHidden}`} aria-label="Renewals">
                    <div className={style.renewalsHead}>
                        <h4 className={style.renewalsTitle}>Renewals</h4>
                        <span className={style.renewalsSub}>Documents that expire — add dates once and get nudged ahead of time</span>
                    </div>
                    <div className={style.renewalsGrid}>
                        {renewalCards(renewals ?? [], new Date()).map((c) => (
                            <div key={c.kind} className={style.renewalCard} data-renewal={c.kind} data-tone={c.status.tone}>
                                <span className={style.renewalIcon}><i className={`ph ${c.icon}`} aria-hidden/></span>
                                <span className={style.renewalBody}>
                                    <span className={style.renewalName}>
                                        {c.name}
                                        {c.more > 0 && <span className={style.renewalMore}> · +{c.more} more</span>}
                                    </span>
                                    <span className={`${style.renewalSub} ${c.status.tone === 'soon' ? style.renewalSoon : c.status.tone === 'expired' ? style.renewalExpired : ''}`}>
                                        {c.status.text}
                                    </span>
                                </span>
                                {Array.isArray(renewals) ? (
                                    <button
                                        type="button"
                                        className="btn btn-ghost"
                                        aria-label={`${c.item?.expiry_date ? 'Edit' : 'Add'} ${c.name.toLowerCase()} expiry date`}
                                        onClick={() => (c.item
                                            ? openRenewal(c.item.file_id, c.kind, c.item.expiry_date)
                                            : openRenewal(null, c.kind, null))}
                                    >
                                        {c.item?.expiry_date ? 'Edit' : 'Add date'}
                                    </button>
                                ) : (
                                    <button
                                        type="button"
                                        className="btn btn-ghost"
                                        disabled
                                        title={renewals === undefined ? 'Loading…' : "Expiry dates need a server update that isn't live yet"}
                                    >
                                        Add date
                                    </button>
                                )}
                            </div>
                        ))}
                    </div>
                </section>
            )}

            {/* ak-aukp (G9): in-folder bar (design) — "← All documents / folder",
                Upload here, Rename, and a drop line that really accepts drops
                (stages the files and opens the upload dialog for this folder). */}
            {breadcrumbs.length > 1 && (
                <section className={style.folderBar} aria-label="Current folder">
                    <div className={style.folderBarRow}>
                        <button
                            type="button"
                            className={`btn btn-ghost ${style.folderBack}`}
                            onClick={() => navigateToBreadcrumb(0)}
                        >
                            <i className="ph ph-arrow-left" aria-hidden/>
                            All documents
                        </button>
                        {breadcrumbs.slice(1).map((crumb, i) => {
                            const idx = i + 1;
                            const isCurrent = idx === breadcrumbs.length - 1;
                            return (
                                <span key={crumb.id ?? `crumb-${idx}`} className={style.folderCrumb}>
                                    <span className={style.breadcrumbSep}>/</span>
                                    {isCurrent ? (
                                        <>
                                            <i className={`ph ph-folder-simple ${style.folderCrumbIcon}`} aria-hidden/>
                                            <span className={style.folderCrumbName}>{crumb.name}</span>
                                        </>
                                    ) : (
                                        <button
                                            type="button"
                                            className={style.breadcrumbBtn}
                                            onClick={() => navigateToBreadcrumb(idx)}
                                        >
                                            {crumb.name}
                                        </button>
                                    )}
                                </span>
                            );
                        })}
                        <span className={style.spacer}/>
                        <button
                            type="button"
                            className="btn btn-secondary"
                            onClick={() => setShowUpload(true)}
                        >
                            <i className="ph ph-upload-simple" aria-hidden/>
                            Upload here
                        </button>
                        <button
                            type="button"
                            className={`btn btn-ghost ${style.folderRename}`}
                            onClick={() => startRenameFolder(breadcrumbs[breadcrumbs.length - 1])}
                        >
                            Rename
                        </button>
                    </div>
                    <div
                        className={`${style.folderDrop} ${style.touchHidden} ${dragging ? style.folderDropActive : ''}`}
                        onDragOver={handleDragOver}
                        onDragLeave={handleDragLeave}
                        onDrop={(e) => {
                            handleDrop(e);
                            setShowUpload(true);
                        }}
                    >
                        <i className="ph ph-folder-open" aria-hidden/>
                        <span>Drop files here to add them to {breadcrumbs[breadcrumbs.length - 1].name}</span>
                    </div>
                </section>
            )}

            {/* ak-iqa6 + ak-71dv (F8): Recently deleted, an inline panel above
                the documents as in the design ("· restorable for 30 days",
                Restore per row, "Nothing here."). Names follow the Names
                hidden toggle. "Delete permanently" stays (BE confirm_id gate);
                the days left are in each row's tooltip. */}
            {showTrash && (
                <section id="vault-recently-deleted" className={style.trashPanel} aria-label="Recently deleted">
                    <span className={style.trashPanelTitle}>
                        Recently deleted <span className={style.trashPanelSub}>· restorable for 30 days</span>
                    </span>
                    {trashLoading && trashedFiles.length === 0 ? (
                        <span className={style.trashPanelEmpty}>Loading…</span>
                    ) : trashedFiles.length === 0 ? (
                        <span className={style.trashPanelEmpty}>Nothing here.</span>
                    ) : (
                        <ul className={style.trashRows}>
                            {trashedFiles.map((file) => {
                                const dr = typeof file.days_remaining === 'number' ? file.days_remaining : null;
                                const left = dr === null
                                    ? 'Retention unknown'
                                    : dr === 0
                                        ? 'Awaiting purge'
                                        : `${dr} day${dr === 1 ? '' : 's'} left`;
                                return (
                                    <li key={file.id} className={style.trashRow} title={left}>
                                        <i className={`ph ${vaultDocType(file).glyph || iconForExtension(file.file_extension)} ${style.trashRowIcon}`} aria-hidden/>
                                        <span className={style.trashRowName}>{nameOf(file)}</span>
                                        <button
                                            type="button"
                                            className={`btn btn-ghost ${style.trashRowBtn}`}
                                            onClick={() => handleRestore(file)}
                                        >
                                            Restore
                                        </button>
                                        <button
                                            type="button"
                                            className={`btn btn-ghost ${style.trashRowBtn} ${style.trashRowDanger}`}
                                            onClick={() => {
                                                setHardDeleteFile(file);
                                                setHardDeleteConfirmInput("");
                                            }}
                                        >
                                            Delete permanently
                                        </button>
                                    </li>
                                );
                            })}
                        </ul>
                    )}
                </section>
            )}

            {loading ? (
                <div className={style.loadingState}>Loading files...</div>
            ) : loadError && isEmpty ? (
                <div className={style.emptyState} role="alert">
                    <span>Couldn't load your files. Check your connection and try again.</span>
                    <button
                        className={`btn btn-secondary ${style.folderBtn}`}
                        onClick={() => {
                            setLoading(true);
                            loadFiles(currentFolderIdRef.current, true);
                        }}
                    >
                        <i className="ph ph-arrow-clockwise" aria-hidden="true"/>
                        <span>Retry</span>
                    </button>
                </div>
            ) : isEmpty ? (
                <div className={style.emptyState}>
                    <span>{currentFolderId ? 'This folder is empty' : 'No files uploaded yet'}</span>
                    <button className={`btn btn-primary ${style.uploadBtn}`} onClick={() => setShowUpload(true)}>
                        <i className="ph ph-upload-simple"/>
                        <span>Upload your first file</span>
                    </button>
                </div>
            ) : isFilteredEmpty ? (
                <div className={style.emptyState}>
                    <span>No files match "{searchTerm}"</span>
                    <button className={`btn btn-secondary ${style.folderBtn}`} onClick={() => setSearchTerm('')}>
                        Clear search
                    </button>
                </div>
            ) : (
                <>
                    {/* FE-10: files grouped by category with Phosphor type icons. */}
                    {fileGroups.map((group) => (
                        <section key={group.key} className={style.categorySection}>
                            <h3 className={style.categoryHeading}>
                                <i className={`ph ${group.icon}`} aria-hidden/>
                                <span>{group.label}</span>
                                <span className={style.categoryCount}>{itemCount(group.files.length)}</span>
                            </h3>
                            {viewMode === 'list' ? (
                                <div className={style.listTableWrap}>
                                    <table className={`table ${style.listTable}`}>
                                        <thead>
                                            <tr><th>Document</th><th>Size</th><th>Uploaded</th><th>Last opened</th><th aria-label="Actions"/></tr>
                                        </thead>
                                        <tbody>
                                            {group.files.map((file) => {
                                                const docType = vaultDocType(file);
                                                const cat = CATEGORY_META[classifyFile(file)];
                                                const label = (file.label || '').trim();
                                                // Design listSub: the type when names are hidden,
                                                // else the filename under a label / "No label".
                                                const sub = namesHidden ? docType.name : (label ? file.original_filename : 'No label');
                                                return (
                                                    <tr key={file.id} onContextMenu={(e) => handleContextMenu(e, file)}>
                                                        <td>
                                                            <span className={style.listDoc}>
                                                                <i className={`ph ${docType.glyph || iconForExtension(file.file_extension)} ${cat.isIdentity ? style.listGlyphId : style.listGlyph}`} aria-hidden/>
                                                                <span className={style.listDocText}>
                                                                    <span>{nameOf(file)}</span>
                                                                    <span className={style.listSub}>{sub}</span>
                                                                </span>
                                                            </span>
                                                        </td>
                                                        <td className={style.listMuted}>{formatFileSize(file.file_size)}</td>
                                                        <td className={style.listFaint}>{activityDate(file.created_at) || '—'}</td>
                                                        {/* No "last opened" is recorded yet: "—" as in the design. */}
                                                        <td className={style.listFaint}>—</td>
                                                        <td className={style.listActions}>
                                                            <button type="button" className={`btn btn-ghost ${style.listBtn}`} onClick={() => handleDownload(file)}>Download</button>
                                                            <button type="button" className={`btn btn-ghost ${style.listBtn} ${style.listBtnMuted}`} onClick={() => handleDelete(file)}>Delete</button>
                                                        </td>
                                                    </tr>
                                                );
                                            })}
                                        </tbody>
                                    </table>
                                </div>
                            ) : (
                            <div className={style.fileGrid}>
                                {group.files.map((file) => {
                                    const cat = CATEGORY_META[classifyFile(file)];
                                    // ak-015p (3): `coversOff` is a SECOND gate — when the
                                    // overseer flips the header toggle, ALL identity
                                    // thumbnails read as revealed. Still OR-ed with the
                                    // per-card `revealedIds` set so the eye-click path is
                                    // untouched (one-shot 5s reveal still works even when
                                    // covers-off is false).
                                    const revealed = revealedIds.has(file.id) || (cat.isIdentity && coversOff);
                                    const iconClass = cat.key === 'other'
                                        ? iconForExtension(file.file_extension)
                                        : cat.icon;
                                    const docType = vaultDocType(file);
                                    const suggestion = labelSuggestion(file);
                                    return (
                                        <div
                                            key={file.id}
                                            className={`${style.fileCard} ${cat.isIdentity ? style.fileCardIdentity : ''}`}
                                            onContextMenu={(e) => handleContextMenu(e, file)}
                                            onClick={(e) => {
                                                // ak-015p (4): clicking the card body opens the Peek
                                                // dialog with the file's first-page thumbnail (never
                                                // cached). Ignore clicks that originated from an
                                                // action button / label-edit — those have their own
                                                // handlers and shouldn't double-fire Peek.
                                                //
                                                // ak-015p fix (MINOR, reviewer-flagged):
                                                // broaden the suppression selector so a future
                                                // <a>, [role="button"], or [tabindex] card action
                                                // doesn't bypass this guard.
                                                const target = e.target as HTMLElement;
                                                if (target.closest('button, input, a, [role="button"], [tabindex]')) return;
                                                setPeekFile(file);
                                            }}
                                        >
                                            {/* ak-aukp card (design): cover = per-type glyph +
                                                "Preview hidden · click to view" (§4: never the raw
                                                thumbnail by default; click opens Peek), identity
                                                badge; body = label as title (Names hidden → never
                                                the filename), "type · size", "Label as X?"
                                                suggestion; actions = Download + Delete + More. */}
                                            {/* ak-5tbv (audit ak-5pas): the cover is the
                                                keyboard/tap target for Peek (card bodies
                                                weren't focusable). */}
                                            <div
                                                className={style.thumbnailContainer}
                                                role="button"
                                                tabIndex={0}
                                                aria-label={`Peek at ${nameOf(file)}`}
                                                onClick={() => setPeekFile(file)}
                                                onKeyDown={(e) => {
                                                    if (e.key === 'Enter' || e.key === ' ') {
                                                        e.preventDefault();
                                                        setPeekFile(file);
                                                    }
                                                }}
                                            >
                                                {revealed && file.thumbnail ? (
                                                    <img
                                                        src={`data:image/png;base64,${file.thumbnail}`}
                                                        alt=""  /* no filename in alt — PII-safe */
                                                        className={style.revealedThumb}
                                                    />
                                                ) : (
                                                    <>
                                                        <i className={`ph ${docType.glyph || iconClass} ${style.typeIcon}`} aria-hidden/>
                                                        <span className={style.coverNote}>
                                                            {revealed ? 'Click to preview' : 'Preview hidden · click to view'}
                                                        </span>
                                                    </>
                                                )}
                                                {cat.isIdentity && (
                                                    <span className={style.identityBadge} title="Identity document — contents hidden">
                                                        <i className="ph-fill ph-shield-check" aria-hidden/>
                                                        Identity
                                                    </span>
                                                )}
                                            </div>
                                            <div className={style.fileInfo}>
                                                {editingLabelId === file.id ? (
                                                    <input
                                                        autoFocus
                                                        value={editLabelValue}
                                                        onChange={(e) => setEditLabelValue(e.target.value)}
                                                        onBlur={() => handleLabelSave(file.id)}
                                                        onKeyDown={(e) => {
                                                            if (e.key === 'Enter') handleLabelSave(file.id);
                                                            if (e.key === 'Escape') setEditingLabelId(null);
                                                        }}
                                                        className={`input ${style.labelEditInput}`}
                                                        placeholder="Label"
                                                        aria-label="Label"
                                                    />
                                                ) : (
                                                    <button
                                                        type="button"
                                                        className={style.fileTitle}
                                                        onClick={() => {
                                                            // ak-5tbv: on touch a title tap opened
                                                            // rename by accident; it peeks instead
                                                            // (rename is "Edit label" in ⋯).
                                                            if (isCoarsePointer()) {
                                                                setPeekFile(file);
                                                                return;
                                                            }
                                                            setEditingLabelId(file.id);
                                                            setEditLabelValue(file.label || '');
                                                        }}
                                                        title={file.label ? 'Click to rename' : 'Click to add a label'}
                                                    >
                                                        {nameOf(file)}
                                                    </button>
                                                )}
                                                <div className={style.fileMeta}>
                                                    {docType.name} · {formatFileSize(file.file_size)}
                                                </div>
                                                {suggestion && editingLabelId !== file.id && (
                                                    <button
                                                        type="button"
                                                        className={style.suggestChip}
                                                        onClick={() => void applyLabelSuggestion(file.id, suggestion)}
                                                    >
                                                        <i className="ph ph-sparkle" aria-hidden/>
                                                        Label as {suggestion}?
                                                    </button>
                                                )}
                                            </div>
                                            <div className={style.fileActions}>
                                                <button
                                                    type="button"
                                                    className={`btn btn-secondary ${style.downloadBtn}`}
                                                    onClick={() => handleDownload(file)}
                                                >
                                                    <i className="ph ph-download-simple" aria-hidden/>
                                                    Download
                                                </button>
                                                <button
                                                    type="button"
                                                    className={`btn btn-icon ${style.iconActionBtn} ${style.deleteBtn}`}
                                                    onClick={() => handleDelete(file)}
                                                    title="Delete"
                                                    aria-label="Delete"
                                                >
                                                    <i className="ph ph-trash"/>
                                                </button>
                                                <button
                                                    type="button"
                                                    className={`btn btn-icon ${style.iconActionBtn}`}
                                                    onClick={(e) => handleContextMenu(e, file)}
                                                    title="More"
                                                    aria-label="More actions"
                                                    aria-haspopup="menu"
                                                >
                                                    <i className="ph ph-dots-three"/>
                                                </button>
                                            </div>
                                        </div>
                                    );
                                })}
                            </div>
                            )}
                        </section>
                    ))}

                    {/* ak-71dv (F11): folders are their own "Folders" group of
                        cards at the end, as in the design (cover "Open folder",
                        meta "Folder", Open / Delete / More). In list view they
                        are table rows. Rename goes through the Rename Folder
                        dialog (folder ··· menu or the in-folder bar). */}
                    {visibleFolders.length > 0 && (
                        <section className={style.categorySection}>
                            <h3 className={style.categoryHeading}>
                                <i className="ph ph-folders" aria-hidden/>
                                <span>Folders</span>
                                <span className={style.categoryCount}>{itemCount(visibleFolders.length)}</span>
                            </h3>
                            {viewMode === 'list' ? (
                                <div className={style.listTableWrap}>
                                    <table className={`table ${style.listTable}`}>
                                        <thead>
                                            <tr><th>Document</th><th>Size</th><th>Uploaded</th><th>Last opened</th><th aria-label="Actions"/></tr>
                                        </thead>
                                        <tbody>
                                            {visibleFolders.map((folder) => (
                                                <tr key={folder.id} onContextMenu={(e) => handleContextMenu(e, undefined, folder)}>
                                                    <td>
                                                        <span className={style.listDoc}>
                                                            <i className={`ph ph-folder-simple ${style.listGlyphFolder}`} aria-hidden/>
                                                            <span className={style.listDocText}>
                                                                <span>{folder.name}</span>
                                                                <span className={style.listSub}>Folder</span>
                                                            </span>
                                                        </span>
                                                    </td>
                                                    <td className={style.listMuted}/>
                                                    <td className={style.listFaint}>{activityDate(folder.created_at) || '—'}</td>
                                                    <td className={style.listFaint}>—</td>
                                                    <td className={style.listActions}>
                                                        <button type="button" className={`btn btn-ghost ${style.listBtn}`} onClick={() => navigateToFolder(folder)}>Open</button>
                                                        <button type="button" className={`btn btn-ghost ${style.listBtn} ${style.listBtnMuted}`} onClick={() => handleDeleteFolder(folder)}>Delete</button>
                                                    </td>
                                                </tr>
                                            ))}
                                        </tbody>
                                    </table>
                                </div>
                            ) : (
                                <div className={style.fileGrid}>
                                    {visibleFolders.map((folder) => (
                                        <div
                                            key={folder.id}
                                            className={`${style.fileCard} ${style.folderCardV2}`}
                                            onContextMenu={(e) => handleContextMenu(e, undefined, folder)}
                                        >
                                            <button
                                                type="button"
                                                className={`${style.thumbnailContainer} ${style.folderCover}`}
                                                onClick={() => navigateToFolder(folder)}
                                                title="Open"
                                            >
                                                <i className={`ph ph-folder-simple ${style.typeIcon} ${style.folderGlyph}`} aria-hidden/>
                                                <span className={style.coverNote}>Open folder</span>
                                            </button>
                                            <div className={style.fileInfo}>
                                                <button
                                                    type="button"
                                                    className={style.fileTitle}
                                                    onClick={() => navigateToFolder(folder)}
                                                    title="Open"
                                                >
                                                    {folder.name}
                                                </button>
                                                <div className={style.fileMeta}>Folder</div>
                                            </div>
                                            <div className={style.fileActions}>
                                                <button
                                                    type="button"
                                                    className={`btn btn-secondary ${style.downloadBtn}`}
                                                    onClick={() => navigateToFolder(folder)}
                                                >
                                                    <i className="ph ph-folder-open" aria-hidden/>
                                                    Open
                                                </button>
                                                <button
                                                    type="button"
                                                    className={`btn btn-icon ${style.iconActionBtn} ${style.deleteBtn}`}
                                                    onClick={() => handleDeleteFolder(folder)}
                                                    title="Delete"
                                                    aria-label={`Delete folder ${folder.name}`}
                                                >
                                                    <i className="ph ph-trash"/>
                                                </button>
                                                <button
                                                    type="button"
                                                    className={`btn btn-icon ${style.iconActionBtn}`}
                                                    onClick={(e) => handleContextMenu(e, undefined, folder)}
                                                    title="More"
                                                    aria-label="More actions"
                                                    aria-haspopup="menu"
                                                >
                                                    <i className="ph ph-dots-three"/>
                                                </button>
                                            </div>
                                        </div>
                                    ))}
                                </div>
                            )}
                        </section>
                    )}

                    {/* ak-015p (5): Access-log sample section. Static mock
                        rows per bead ("Sample for future audit surface").
                        Flagged with the shared `.sampleChip` convention so
                        the overseer can distinguish mock from live at a
                        glance; swap the array for a BE-fed list when the
                        audit endpoint lands. */}
                    <section className={`${style.accessLogSection} ${style.phoneHidden}`}>
                        <h3 className={style.accessLogHeading}>
                            <i className="ph ph-clock-counter-clockwise" aria-hidden/>
                            <span>Access log</span>
                            <span className={style.sampleChip}>Sample</span>
                        </h3>
                        <ul className={style.accessLogList}>
                            {[
                                {at: 'Today · 10:12', actor: 'You', action: 'downloaded', target: 'passport.pdf'},
                                {at: 'Today · 09:48', actor: 'You', action: 'peeked at', target: 'aadhaar.pdf'},
                                {at: 'Yesterday · 17:30', actor: 'You', action: 'uploaded', target: 'pan-card.pdf'},
                                {at: 'Yesterday · 14:05', actor: 'You', action: 'previewed', target: 'rental-agreement.pdf'},
                            ].map((e, i) => (
                                <li key={`sample-log-${i}`} className={style.accessLogItem}>
                                    <span className={style.accessLogAt}>{e.at}</span>
                                    <span className={style.accessLogText}>
                                        <strong>{e.actor}</strong> {e.action} <code>{e.target}</code>
                                    </span>
                                </li>
                            ))}
                        </ul>
                        <span className={style.accessLogHint}>
                            Live audit log pending BE wire · entries here are illustrative
                        </span>
                    </section>
                </>
            )}

            {/* FE-10 (ak-2o3x) destructive confirm-gate, ak-71dv design skin:
                "Delete {title}?", Keep it / Move to Recently deleted. */}
            {deleteConfirmFile && (
                <div className={`dialog-backdrop ${style.vDlgBackdrop}`} onClick={() => setDeleteConfirmFile(null)} role="presentation">
                    <div
                        ref={deleteDialogRef}
                        className={`dialog ${style.vDlg}`}
                        role="alertdialog"
                        aria-modal="true"
                        aria-labelledby="vault-del-title"
                        tabIndex={-1}
                        onClick={(e) => e.stopPropagation()}
                    >
                        <div id="vault-del-title" className={`dialog-title ${style.vDlgTitle}`}>
                            <i className={`ph ph-trash ${style.vDangerIcon}`} aria-hidden/>
                            Delete {nameOf(deleteConfirmFile)}?
                        </div>
                        {/* ak-aukp: copy matches the BE — delete is a SOFT delete
                            (fileStorageService.delete_file sets deleted_at); the
                            file is restorable from Recently deleted for
                            VAULT_RETENTION_DAYS = 30, then purged. */}
                        <div className="dialog-body">
                            It moves to Recently deleted and can be restored for 30 days.
                            After that it's gone for good.
                        </div>
                        <div className="dialog-actions">
                            <button type="button" className="btn btn-secondary" onClick={() => setDeleteConfirmFile(null)}>
                                Keep it
                            </button>
                            <button type="button" className={`btn btn-secondary ${style.vDangerBtn}`} onClick={confirmDelete}>
                                Move to Recently deleted
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {/* ak-zl3o MINOR 2 folder-delete gate, ak-71dv design skin
                ("Destructive action", "Delete folder X?", Keep it / Delete
                folder). The body stays as the BE behaves (re-parent). */}
            {deleteConfirmFolder && (
                <div className={`dialog-backdrop ${style.vDlgBackdrop}`} onClick={() => setDeleteConfirmFolder(null)} role="presentation">
                    <div
                        ref={deleteFolderDialogRef}
                        className={`dialog ${style.vDlg}`}
                        role="alertdialog"
                        aria-modal="true"
                        aria-labelledby="vault-delfolder-title"
                        tabIndex={-1}
                        onClick={(e) => e.stopPropagation()}
                    >
                        <span className={style.vKicker}>
                            <i className="ph ph-warning" aria-hidden/>
                            Destructive action
                        </span>
                        <div id="vault-delfolder-title" className="dialog-title">
                            Delete folder {deleteConfirmFolder.name}?
                        </div>
                        {/* ak-aukp: copy matches the BE — delete_folder re-parents
                            the folder's files AND subfolders to its parent, then
                            removes the folder. Nothing goes to Recently deleted. */}
                        <div className="dialog-body">
                            The folder is removed. Everything inside it — files and
                            subfolders — moves up to{' '}
                            {breadcrumbs.length > 1 ? `“${breadcrumbs[breadcrumbs.length - 1].name}”` : 'All documents'}.
                            No files are deleted. You'll have a few seconds to undo.
                        </div>
                        <div className="dialog-actions">
                            <button type="button" className="btn btn-secondary" onClick={() => setDeleteConfirmFolder(null)}>
                                Keep it
                            </button>
                            <button type="button" className={`btn btn-secondary ${style.vDangerBtn}`} onClick={confirmDeleteFolder}>
                                Delete folder
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {/* ak-zl3o MINOR 1+2: soft-delete undo stack — one toast per
                in-flight file / folder delete, each with its own 5s Undo.
                ak-71dv: design toast (surface, check icon, ghost Undo). */}
            {(pendingDeletes.size > 0 || pendingFolderDeletes.size > 0) && (
                <div className={style.undoToastStack} role="status" aria-live="polite">
                    {Array.from(pendingDeletes.values()).map(({file}) => (
                        <div key={`file:${file.id}`} className={style.undoToast}>
                            <i className={`ph-fill ph-check-circle ${style.undoToastIcon}`} aria-hidden/>
                            <span className={style.undoToastText}>
                                {nameOf(file)} moved to Recently deleted
                            </span>
                            <button type="button" onClick={() => undoDelete(file.id)} className={`btn btn-ghost ${style.undoToastBtn}`}>
                                Undo
                            </button>
                        </div>
                    ))}
                    {Array.from(pendingFolderDeletes.values()).map(({folder}) => (
                        <div key={`folder:${folder.id}`} className={style.undoToast}>
                            <i className={`ph-fill ph-check-circle ${style.undoToastIcon}`} aria-hidden/>
                            <span className={style.undoToastText}>
                                Folder {folder.name} removed
                            </span>
                            <button type="button" onClick={() => undoDeleteFolder(folder.id)} className={`btn btn-ghost ${style.undoToastBtn}`}>
                                Undo
                            </button>
                        </div>
                    ))}
                </div>
            )}

            {/* Context menu — ak-71dv design: icon + label rows, Delete in red.
                Preview opens the peek; Edit label stays (also on the title). */}
            {/* ak-5tbv (mobile S-C4): clamped to the viewport on desktop; a
                bottom sheet with a backdrop on phones; arrow keys / Esc. */}
            {contextMenu && (<>
                <div className={style.contextMenuBackdrop} aria-hidden="true"/>
                <div
                    ref={menuRef}
                    className={style.contextMenu}
                    role="menu"
                    aria-label={contextMenu.file ? 'File actions' : 'Folder actions'}
                    style={menuPos
                        ? {top: menuPos.top, left: menuPos.left}
                        : {top: 0, left: 0, visibility: 'hidden'}}
                    onClick={(e) => e.stopPropagation()}
                >
                    <div className={style.contextMenuTitle}>
                        {contextMenu.file ? nameOf(contextMenu.file) : contextMenu.folder?.name}
                    </div>
                    {contextMenu.file && (
                        <>
                            <button type="button" role="menuitem" onClick={() => { setPeekFile(contextMenu.file!); closeContextMenu(); }}>
                                <i className="ph ph-eye" aria-hidden/>Preview
                            </button>
                            <button type="button" role="menuitem" onClick={() => { handleDownload(contextMenu.file!); closeContextMenu(); }}>
                                <i className="ph ph-download-simple" aria-hidden/>Download
                            </button>
                            <button type="button" role="menuitem" onClick={() => { openMoveDialog(contextMenu.file!); closeContextMenu(); }}>
                                <i className="ph ph-folder-simple-dashed" aria-hidden/>Move to...
                            </button>
                            <button type="button" role="menuitem" onClick={() => {
                                setEditingLabelId(contextMenu.file!.id);
                                setEditLabelValue(contextMenu.file!.label || '');
                                closeContextMenu();
                            }}>
                                <i className="ph ph-pencil-simple" aria-hidden/>Edit label
                            </button>
                            {Array.isArray(renewals) && (
                                <button type="button" role="menuitem" onClick={() => { openRenewalForFile(contextMenu.file!); closeContextMenu(); }}>
                                    <i className="ph ph-calendar-check" aria-hidden/>Set expiry date…
                                </button>
                            )}
                            <button type="button" role="menuitem" className={style.menuDanger} onClick={() => { handleDelete(contextMenu.file!); closeContextMenu(); }}>
                                <i className="ph ph-trash" aria-hidden/>Delete
                            </button>
                        </>
                    )}
                    {contextMenu.folder && (
                        <>
                            <button type="button" role="menuitem" onClick={() => { navigateToFolder(contextMenu.folder!); closeContextMenu(); }}>
                                <i className="ph ph-folder-open" aria-hidden/>Open
                            </button>
                            <button type="button" role="menuitem" onClick={() => { startRenameFolder(contextMenu.folder!); closeContextMenu(); }}>
                                <i className="ph ph-pencil-simple" aria-hidden/>Rename
                            </button>
                            <button type="button" role="menuitem" className={style.menuDanger} onClick={() => { handleDeleteFolder(contextMenu.folder!); closeContextMenu(); }}>
                                <i className="ph ph-trash" aria-hidden/>Delete
                            </button>
                        </>
                    )}
                </div>
            </>)}

            {/* Create / Rename Folder — ak-71dv: one design dialog for both. */}
            {(showCreateFolder || renamingFolderId) && (() => {
                const renaming = renamingFolderId !== null;
                const value = renaming ? renameFolderValue : newFolderName;
                const close = () => {
                    setShowCreateFolder(false);
                    setNewFolderName('');
                    setRenamingFolderId(null);
                    setRenameFolderValue('');
                };
                const save = () => {
                    if (!value.trim()) return;
                    if (renaming && renamingFolderId) void handleRenameFolder(renamingFolderId);
                    else void handleCreateFolder();
                };
                return (
                    <div className={`dialog-backdrop ${style.vDlgBackdrop}`} onClick={close} role="presentation">
                        <div ref={createFolderPanelRef} className={`dialog ${style.vDlg}`} role="dialog" aria-modal="true" aria-labelledby="vault-folder-title" onClick={(e) => e.stopPropagation()}>
                            <div id="vault-folder-title" className="dialog-title">{renaming ? 'Rename folder' : 'Create folder'}</div>
                            <div className="field">
                                <label htmlFor="vault-folder-name">Folder name</label>
                                <input
                                    id="vault-folder-name"
                                    autoFocus
                                    className="input"
                                    value={value}
                                    onChange={(e) => (renaming ? setRenameFolderValue(e.target.value) : setNewFolderName(e.target.value))}
                                    placeholder="e.g. Tax Documents"
                                    onKeyDown={(e) => {
                                        if (e.key === 'Enter') save();
                                        if (e.key === 'Escape') close();
                                    }}
                                />
                            </div>
                            <div className="dialog-actions">
                                <button type="button" className="btn btn-secondary" onClick={close}>Cancel</button>
                                <button type="button" className="btn btn-primary" disabled={!value.trim()} onClick={save}>
                                    {renaming ? 'Rename' : 'Create'}
                                </button>
                            </div>
                        </div>
                    </div>
                );
            })()}

            {/* ak-3s07: expiry date for a vault document (Renewals). */}
            {renewalEdit && (() => {
                const editFile = renewalEdit.fileId ? files.find((f) => f.id === renewalEdit.fileId) : undefined;
                const editItem = renewalEdit.fileId ? (renewals ?? []).find((r) => r.file_id === renewalEdit.fileId) : undefined;
                const docName = editFile ? nameOf(editFile) : editItem ? nameOf(editItem) : null;
                const pickable = files.filter((f) => !f.renewal_kind || f.id === renewalEdit.fileId);
                return (
                    <div className={`dialog-backdrop ${style.vDlgBackdrop}`} onClick={() => { if (!renewalSaving) setRenewalEdit(null); }} role="presentation">
                        <div ref={renewalPanelRef} className={`dialog ${style.vDlg}`} role="dialog" aria-modal="true" aria-labelledby="vault-renewal-title" onClick={(e) => e.stopPropagation()}>
                            <div id="vault-renewal-title" className="dialog-title">
                                {docName && !renewalEdit.pick ? `Expiry date · ${docName}` : 'Add an expiry date'}
                            </div>
                            {renewalEdit.pick && (
                                <div className="field">
                                    <label htmlFor="vault-renewal-file">Document</label>
                                    {pickable.length > 0 ? (
                                        <select
                                            id="vault-renewal-file"
                                            className="input"
                                            value={renewalEdit.fileId ?? ''}
                                            onChange={(e) => setRenewalEdit((r) => (r ? {...r, fileId: e.target.value || null} : r))}
                                        >
                                            <option value="">Choose a document…</option>
                                            {pickable.map((f) => <option key={f.id} value={f.id}>{nameOf(f)}</option>)}
                                        </select>
                                    ) : (
                                        <span className={style.renewalHint}>Upload the document first, then add its date.</span>
                                    )}
                                    <span className={style.renewalHint}>In a folder? Use “Set expiry date…” from the document’s ⋯ menu.</span>
                                </div>
                            )}
                            <div className="field">
                                <span id="vault-renewal-kind-label" className={style.renewalFieldLabel}>Type</span>
                                <div className={style.moveTargets} role="radiogroup" aria-labelledby="vault-renewal-kind-label">
                                    {RENEWAL_KINDS.map((k) => (
                                        <button
                                            key={k.kind}
                                            type="button"
                                            role="radio"
                                            aria-checked={renewalEdit.kind === k.kind}
                                            className={`${style.moveTarget} ${renewalEdit.kind === k.kind ? style.moveTargetOn : ''}`}
                                            onClick={() => setRenewalEdit((r) => (r ? {...r, kind: k.kind} : r))}
                                        >
                                            <i className={`ph ${k.icon}`} aria-hidden/>{k.name}
                                        </button>
                                    ))}
                                </div>
                            </div>
                            <div className="field">
                                <label htmlFor="vault-renewal-date">Expiry date</label>
                                <input
                                    id="vault-renewal-date"
                                    className="input"
                                    type="date"
                                    min="2000-01-01"
                                    max="2100-12-31"
                                    value={renewalEdit.date}
                                    placeholder={localIsoDate(new Date())}
                                    onChange={(e) => setRenewalEdit((r) => (r ? {...r, date: e.target.value} : r))}
                                />
                            </div>
                            {renewalError && <div className={style.uploadErrorBox} role="alert">{renewalError}</div>}
                            <div className="dialog-actions">
                                {renewalEdit.existing && (
                                    <button type="button" className="btn btn-ghost" disabled={renewalSaving} onClick={() => saveRenewal(true)}>Remove</button>
                                )}
                                <button type="button" className="btn btn-secondary" disabled={renewalSaving} onClick={() => setRenewalEdit(null)}>Cancel</button>
                                <button type="button" className="btn btn-primary" disabled={renewalSaving || !renewalEdit.fileId} onClick={() => saveRenewal(false)}>
                                    {renewalSaving ? 'Saving…' : 'Save'}
                                </button>
                            </div>
                        </div>
                    </div>
                );
            })()}

            {/* Move — ak-71dv design: "Move {title}", All documents + folders
                with icons, Move disabled until a target is picked. */}
            {movingFile && (
                <div className={`dialog-backdrop ${style.vDlgBackdrop}`} onClick={() => setMovingFile(null)} role="presentation">
                    <div ref={movePanelRef} className={`dialog ${style.vDlg}`} role="dialog" aria-modal="true" aria-labelledby="vault-move-title" onClick={(e) => e.stopPropagation()}>
                        <div id="vault-move-title" className="dialog-title">Move {nameOf(movingFile)}</div>
                        <div className={style.moveTargets} role="radiogroup" aria-label="Move to">
                            {/* ak-5tbv: every folder, nested ones indented by depth. */}
                            {[{id: null as string | null, name: 'All documents', path: 'All documents', depth: 0, icon: 'ph-house-simple'},
                                ...allFolders.map((f) => ({id: f.id as string | null, name: f.path.split(' / ').pop() ?? f.path, path: f.path, depth: f.depth, icon: 'ph-folder-simple'}))]
                                .map((t) => (
                                    <button
                                        key={t.id ?? 'root'}
                                        type="button"
                                        role="radio"
                                        aria-checked={moveTargetFolderId === t.id}
                                        className={`${style.moveTarget} ${moveTargetFolderId === t.id ? style.moveTargetOn : ''}`}
                                        style={{paddingLeft: 12 + t.depth * 16}}
                                        title={t.path}
                                        onClick={() => setMoveTargetFolderId(t.id)}
                                    >
                                        <i className={`ph ${t.icon}`} aria-hidden/>
                                        {t.name}
                                    </button>
                                ))}
                            {allFoldersLoading && (
                                <span className={style.moveListNote}>Loading folders…</span>
                            )}
                        </div>
                        <div className="dialog-actions">
                            <button type="button" className="btn btn-secondary" onClick={() => setMovingFile(null)}>Cancel</button>
                            <button
                                type="button"
                                className="btn btn-primary"
                                disabled={moveTargetFolderId === undefined || moveTargetFolderId === (movingFile.folder_id ?? null)}
                                onClick={handleMoveFile}
                            >
                                Move
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {/* Upload — ak-71dv design: "Upload" + File / Folder segment, an
                icon drop zone, optional label (file), "Uploading to …". */}
            {showUpload && (() => {
                const picked = uploadMode === 'file' ? !!selectedFile : selectedFiles.length > 0;
                const upIcon = picked ? 'ph-check-circle' : uploadMode === 'file' ? 'ph-file-arrow-up' : 'ph-folder-simple-plus';
                const upPrompt = picked
                    ? (uploadMode === 'file'
                        ? `${selectedFile!.name} selected`
                        : `${selectedFiles.length} file${selectedFiles.length === 1 ? '' : 's'} selected`)
                    : uploadMode === 'file'
                        ? (isCoarsePointer() ? 'Tap to choose a file' : 'Drop a file or click to choose')
                        : 'Choose a folder';
                const upHint = uploadMode === 'file'
                    ? 'PDF, PNG, JPG, GIF, BMP, WebP, ZIP (max 10 MB)'
                    : 'Supported files in the folder (and its subfolders) are uploaded here, side by side. Anything else is listed as skipped.';
                return (
                    <div className={`dialog-backdrop ${style.vDlgBackdrop}`} onClick={closeUpload} role="presentation">
                        <div ref={uploadPanelRef} className={`dialog ${style.vDlg}`} role="dialog" aria-modal="true" aria-labelledby="vault-upload-title" onClick={(e) => e.stopPropagation()}>
                            <div className={style.uploadHead}>
                                <div id="vault-upload-title" className={`dialog-title ${style.uploadHeadTitle}`}>Upload</div>
                                {/* ak-5tbv: folder upload (webkitdirectory) isn't usable on
                                    touch devices, so the segment is hidden there. */}
                                <div className={`${style.uploadSeg} ${style.touchHidden}`} role="tablist" aria-label="Upload a">
                                    {(['file', 'folder'] as const).map((m) => (
                                        <button
                                            key={m}
                                            type="button"
                                            role="tab"
                                            aria-selected={uploadMode === m}
                                            className={`${style.uploadSegBtn} ${uploadMode === m ? style.uploadSegOn : ''}`}
                                            onClick={() => {
                                                setUploadMode(m);
                                                setUploadErrors([]);
                                                if (m === 'file') { setSelectedFiles([]); setSkippedUploads([]); }
                                                else setSelectedFile(null);
                                            }}
                                        >
                                            {m === 'file' ? 'File' : 'Folder'}
                                        </button>
                                    ))}
                                </div>
                            </div>
                            <button
                                type="button"
                                className={`${style.dropZone} ${dragging ? style.dragging : ''}`}
                                onDragOver={handleDragOver}
                                onDragLeave={handleDragLeave}
                                onDrop={handleDrop}
                                onClick={() => (uploadMode === 'file' ? fileInputRef : folderInputRef).current?.click()}
                            >
                                <i className={`ph ${upIcon} ${style.dropZoneIcon}`} aria-hidden/>
                                <span className={style.dropZonePrompt}>{upPrompt}</span>
                                <small className={style.dropZoneHint}>{upHint}</small>
                            </button>
                            <input
                                ref={fileInputRef}
                                type="file"
                                accept={ALLOWED_EXTENSIONS.map((e) => `.${e}`).join(',')}
                                style={{display: 'none'}}
                                onChange={(e) => {
                                    if (e.target.files?.[0]) {
                                        setSelectedFile(e.target.files[0]);
                                        setUploadErrors([]);
                                    }
                                }}
                            />
                            <input
                                ref={folderInputRef}
                                type="file"
                                /* @ts-expect-error webkitdirectory is not in React types */
                                webkitdirectory=""
                                multiple
                                style={{display: 'none'}}
                                onChange={(e) => {
                                    if (e.target.files) {
                                        // ak-5tbv (audit ak-5pas): say what was
                                        // left out instead of dropping it silently.
                                        const {accepted, skipped} = partitionUploads(Array.from(e.target.files));
                                        setSelectedFiles(accepted);
                                        setSkippedUploads(skipped);
                                        setUploadErrors([]);
                                    }
                                }}
                            />
                            {uploadMode === 'folder' && skippedUploads.length > 0 && (
                                <details className={style.uploadNotice}>
                                    <summary>{skippedSummary(skippedUploads)}</summary>
                                    <ul>
                                        {skippedUploads.map((f, i) => (
                                            <li key={`${f.name}-${i}`}>
                                                {f.name} · {f.reason === 'size' ? 'over 10 MB' : 'type not supported'}
                                            </li>
                                        ))}
                                    </ul>
                                </details>
                            )}
                            {uploadMode === 'file' && (
                                <div className="field">
                                    <label htmlFor="vault-upload-label">Label (optional)</label>
                                    <input
                                        id="vault-upload-label"
                                        className="input"
                                        value={label}
                                        onChange={(e) => setLabel(e.target.value)}
                                        placeholder="e.g. Driving Licence, PAN Card"
                                    />
                                </div>
                            )}
                            <span className={style.uploadTarget}>
                                Uploading to {currentFolderId ? breadcrumbs[breadcrumbs.length - 1]?.name : 'All documents'}
                            </span>
                            {uploadProgress && <small className={style.uploadTarget}>{uploadProgress}</small>}
                            {uploadErrors.length > 0 && (
                                <div className={style.uploadErrorBox} role="alert">
                                    <strong>
                                        {uploadErrors.length === 1 ? "This file wasn't uploaded:" : `${uploadErrors.length} files weren't uploaded:`}
                                    </strong>
                                    <ul>
                                        {uploadErrors.map((f, i) => (
                                            <li key={`${f.name}-${i}`}>{f.name}: {f.message}</li>
                                        ))}
                                    </ul>
                                    <span>They're still selected, so Upload retries just these.</span>
                                </div>
                            )}
                            <div className="dialog-actions">
                                <button type="button" className="btn btn-secondary" onClick={closeUpload} disabled={uploading}>Cancel</button>
                                <button type="button" className="btn btn-primary" disabled={!picked || uploading} onClick={handleUpload}>
                                    <i className="ph ph-upload-simple" aria-hidden/>
                                    {uploading
                                        ? 'Uploading…'
                                        : uploadMode === 'folder' && selectedFiles.length > 0
                                            ? `Upload ${selectedFiles.length} file${selectedFiles.length === 1 ? '' : 's'}`
                                            : 'Upload'}
                                </button>
                            </div>
                        </div>
                    </div>
                );
            })()}

            {/* ak-015p (4): Peek dialog. Lightweight "glance" at the
                file's first-page thumbnail (already fetched with the list).
                NEVER cached — modal close drops the reference by clearing
                `peekFile` state. Distinct from the full Preview below,
                which fetches `viewVaultFile(id)` bytes. If the file has
                no thumbnail (non-paginated / BE hasn't generated one),
                falls back to a type-icon placeholder + explanation. */}
            {peekFile && (
                <div
                    className={style.previewOverlay}
                    onClick={() => setPeekFile(null)}
                    role="presentation"
                >
                    <div
                        ref={peekPanelRef}
                        className={style.peekPanel}
                        onClick={(e) => e.stopPropagation()}
                        role="dialog"
                        aria-modal="true"
                        aria-label="File peek"
                    >
                        <div className={style.previewHeader}>
                            <span>{nameOf(peekFile)}</span>
                            <div className={style.previewActions}>
                                <button
                                    type="button"
                                    className="btn btn-secondary"
                                    onClick={() => {
                                        const f = peekFile;
                                        setPeekFile(null);
                                        handleDownload(f);
                                    }}
                                >
                                    <i className="ph ph-download-simple" aria-hidden/>
                                    Download
                                </button>
                                <button
                                    onClick={() => {
                                        const f = peekFile;
                                        setPeekFile(null);
                                        handlePreview(f);
                                    }}
                                >
                                    Open full
                                </button>
                                <button
                                    type="button"
                                    className={style.closeBtn}
                                    onClick={() => setPeekFile(null)}
                                    aria-label="Close peek"
                                >
                                    &times;
                                </button>
                            </div>
                        </div>
                        <div className={style.peekBody}>
                            {(() => {
                                // ak-015p MAJOR fix (reviewer-flagged): identity-
                                // category files MUST respect the §4 cover gate
                                // inside Peek just like they do on the card.
                                // Rules (OR-gated, matches the row-level
                                // revealed= computation above):
                                //   covers-off ON  → treat identity as revealed
                                //   per-card eye  → explicit reveal stays valid
                                // When the file is identity AND neither reveal
                                // path has fired, show a lock placeholder with
                                // an in-modal "Reveal preview" button that
                                // routes through the existing `toggleReveal`
                                // (one-shot 5s auto-hide semantics preserved).
                                const peekCat = CATEGORY_META[classifyFile(peekFile)];
                                const peekRevealed =
                                    revealedIds.has(peekFile.id) ||
                                    (peekCat.isIdentity && coversOff);
                                const peekLocked = peekCat.isIdentity && !peekRevealed;

                                if (peekLocked) {
                                    return (
                                        <div className={style.peekNoThumb}>
                                            <i className="ph ph-lock" aria-hidden/>
                                            <span>Identity document — thumbnail hidden by default</span>
                                            <span className={style.peekNoThumbSub}>
                                                Reveal to glance (auto-hides in 5s), or open the
                                                full preview — both require an explicit click.
                                            </span>
                                            <div className={style.peekLockedActions}>
                                                <button
                                                    type="button"
                                                    className={`btn btn-secondary ${style.peekLockedBtn}`}
                                                    onClick={() => toggleReveal(peekFile.id)}
                                                >
                                                    <i className="ph ph-eye" aria-hidden/>
                                                    <span>Reveal preview</span>
                                                </button>
                                                <button
                                                    type="button"
                                                    className={`btn btn-primary ${style.peekLockedBtn}`}
                                                    onClick={() => {
                                                        const f = peekFile;
                                                        setPeekFile(null);
                                                        handlePreview(f);
                                                    }}
                                                >
                                                    <i className="ph ph-arrows-out" aria-hidden/>
                                                    <span>Open full</span>
                                                </button>
                                            </div>
                                        </div>
                                    );
                                }

                                if (peekFile.thumbnail) {
                                    return (
                                        <img
                                            src={`data:image/png;base64,${peekFile.thumbnail}`}
                                            alt=""
                                            className={style.peekImg}
                                        />
                                    );
                                }

                                return (
                                    <div className={style.peekNoThumb}>
                                        <i className="ph ph-image-square" aria-hidden/>
                                        <span>No first-page thumbnail available</span>
                                        <span className={style.peekNoThumbSub}>
                                            Use "Open full" for the complete file view.
                                        </span>
                                    </div>
                                );
                            })()}
                        </div>
                        <p className={style.peekFoot}>
                            {namesHidden ? CATEGORY_META[classifyFile(peekFile)].label : peekFile.original_filename}
                            {' '}· the preview closes when you click away and is never cached as a thumbnail.
                        </p>
                    </div>
                </div>
            )}

            {/* ak-cw3d (FE-20): identity-doc download watermark modal.
                Intercepts identity-category downloads (CATEGORY_META
                `isIdentity=true` → passport / aadhaar / pan / DL / travel
                identity). Primary action applies a translucent diagonal
                watermark banner via pdf-lib (PDFs) or canvas (images);
                secondary action opts out and ships the original. §4
                PII posture: watermark is DOCUMENTARY (purpose-tagged
                copy), not security-enforcing — this is the overseer's
                own doc + the overseer's own choice; the modal provides
                deliberate-share friction + opt-out at the same affordance. */}
            {downloadWatermarkFile && (
                <div
                    className={`dialog-backdrop ${style.vDlgBackdrop}`}
                    onClick={() => !watermarking && setDownloadWatermarkFile(null)}
                    role="presentation"
                >
                    <div
                        ref={watermarkPanelRef}
                        className={`dialog ${style.vDlg}`}
                        onClick={(e) => e.stopPropagation()}
                        role="dialog"
                        aria-modal="true"
                        aria-labelledby="ak-cw3d-title"
                    >
                        <div id="ak-cw3d-title" className={`dialog-title ${style.vDlgTitle}`}>
                            <i className={`ph ph-shield-check ${style.vAccentIcon}`} aria-hidden/>
                            Download {nameOf(downloadWatermarkFile)}
                        </div>
                        <div className="dialog-body">
                            This is an identity document. A watermark keeps a copy
                            from being reused for something else.
                        </div>
                        <div className="field">
                            <label htmlFor="vault-wm-purpose">Watermark — what's it for?</label>
                            <input
                                id="vault-wm-purpose"
                                className="input"
                                value={watermarkPurpose}
                                maxLength={WATERMARK_PURPOSE_MAX}
                                disabled={watermarkSkip || watermarking}
                                onChange={(e) => setWatermarkPurpose(e.target.value)}
                                placeholder="e.g. For visa application — Nov 2026"
                            />
                        </div>
                        <label className={`radio ${style.vCheck}`}>
                            <input
                                type="checkbox"
                                checked={watermarkSkip}
                                disabled={watermarking}
                                onChange={(e) => setWatermarkSkip(e.target.checked)}
                            />
                            <span className="dot" aria-hidden/>
                            Download the original without a watermark
                        </label>
                        <div className="dialog-actions">
                            <button
                                type="button"
                                className="btn btn-secondary"
                                onClick={() => setDownloadWatermarkFile(null)}
                                disabled={watermarking}
                            >
                                Cancel
                            </button>
                            <button
                                type="button"
                                className="btn btn-primary"
                                onClick={async () => {
                                    const f = downloadWatermarkFile;
                                    if (!f) return;
                                    if (watermarkSkip) {
                                        setDownloadWatermarkFile(null);
                                        await downloadOriginal(f);
                                    } else {
                                        void downloadWithWatermark(f);
                                    }
                                }}
                                disabled={watermarking}
                            >
                                <i className="ph ph-download-simple" aria-hidden/>
                                {watermarking ? 'Stamping…' : 'Download'}
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {/* ak-015p (1): Scan-from-phone dialog. Stub UX surface for the
                planned email-to-vault flow (send OTP + QR to phone, scan a
                document, OTP-upload returns the file into this vault).
                No BE endpoint exists yet — the dialog explains intent +
                leaves a QR placeholder so the overseer can see the shape. */}
            {showScanFromPhone && (
                <div
                    className={style.previewOverlay}
                    onClick={() => setShowScanFromPhone(false)}
                    role="presentation"
                >
                    <div
                        ref={scanPanelRef}
                        className={style.scanFromPhoneDialog}
                        onClick={(e) => e.stopPropagation()}
                        role="dialog"
                        aria-modal="true"
                        aria-label="Scan from phone"
                    >
                        <div className={style.previewHeader}>
                            <span>Scan from phone</span>
                            <button
                                type="button"
                                className={style.closeBtn}
                                onClick={() => setShowScanFromPhone(false)}
                                aria-label="Close scan from phone"
                            >
                                &times;
                            </button>
                        </div>
                        <div className={style.scanFromPhoneBody}>
                            <p className={style.scanFromPhoneLead}>
                                Send a one-time code + QR to your phone to
                                upload documents directly from the camera.
                                The scanned file lands in this vault.
                            </p>
                            <div className={style.scanFromPhoneQrPlaceholder} aria-hidden>
                                <i className="ph ph-qr-code"/>
                            </div>
                            <span className={style.sampleChip}>Coming soon</span>
                        </div>
                    </div>
                </div>
            )}

            {/* ak-iqa6 (ak-kxdr companion FE): hard-delete confirmation
                modal with EXACT-match confirm_id gate (destructive-gate
                pattern — precedent GitHub's "type the repo name").
                The "Delete permanently" button is disabled until the
                typed input === file.id, AND the handler re-checks the
                equality before firing so a race (eg a focus event
                flushing default input) can't bypass the gate. BE
                enforces the same match server-side as defense in
                depth. Backdrop click + Esc cancel (BOTH guarded while
                a hard-delete is in flight so the overseer can't drop
                a half-sent DELETE on the floor). */}
            {hardDeleteFile && (() => {
                const matches = hardDeleteConfirmed(hardDeleteConfirmInput);
                return (
                    <div
                        className={style.previewOverlay}
                        onClick={() => {
                            if (!hardDeleting) {
                                setHardDeleteFile(null);
                                setHardDeleteConfirmInput("");
                            }
                        }}
                        role="presentation"
                    >
                        <div
                            ref={hardDeleteDialogRef}
                            className={style.hardDeleteDialog}
                            onClick={(e) => e.stopPropagation()}
                            role="alertdialog"
                            aria-modal="true"
                            aria-labelledby="ak-iqa6-title"
                        >
                            <div className={style.previewHeader}>
                                <span id="ak-iqa6-title">
                                    <i className="ph ph-warning" aria-hidden/>
                                    {" "}Delete permanently?
                                </span>
                                <button
                                    className={style.closeBtn}
                                    onClick={() => {
                                        if (!hardDeleting) {
                                            setHardDeleteFile(null);
                                            setHardDeleteConfirmInput("");
                                        }
                                    }}
                                    aria-label="Cancel delete"
                                    disabled={hardDeleting}
                                >
                                    &times;
                                </button>
                            </div>
                            <div className={style.hardDeleteBody}>
                                <p className={style.hardDeleteLead}>
                                    <span className={style.hardDeleteFilename}>
                                        {nameOf(hardDeleteFile)}
                                    </span>
                                    {" "}will be removed from the vault immediately
                                    and cannot be restored.
                                </p>
                                {/* ak-71dv review: names may be hidden, so two unlabelled
                                    files of one type read the same here. Upload date +
                                    size tell them apart inside this irreversible step. */}
                                <p className={style.hardDeleteMeta}>
                                    Uploaded {activityDate(hardDeleteFile.created_at) || '—'}
                                    {' '}· {formatFileSize(hardDeleteFile.file_size)}
                                    {hardDeleteFile.deleted_at
                                        ? <> · deleted {activityDate(hardDeleteFile.deleted_at) || '—'}</>
                                        : null}
                                </p>
                                {/* ak-5tbv (audit ak-5pas): the gate was typing the
                                    file's UUID, which a phone keyboard can't do
                                    sensibly. It's a word now; the BE still gets
                                    the exact file id. */}
                                <p className={style.hardDeleteExplainer}>
                                    To confirm, type <strong>{HARD_DELETE_WORD}</strong> below.
                                    This keeps a stray tap from deleting it.
                                </p>
                                <label className={style.hardDeleteInputLabel}>
                                    Type "{HARD_DELETE_WORD}" to confirm
                                    <input
                                        autoFocus
                                        autoCapitalize="none"
                                        autoCorrect="off"
                                        enterKeyHint="done"
                                        onKeyDown={(e) => {
                                            if (e.key === 'Enter' && matches && !hardDeleting) void handleHardDelete();
                                        }}
                                        type="text"
                                        value={hardDeleteConfirmInput}
                                        onChange={(e) => setHardDeleteConfirmInput(e.target.value)}
                                        className={`input ${style.hardDeleteInput}`}
                                        disabled={hardDeleting}
                                        spellCheck={false}
                                        autoComplete="off"
                                    />
                                </label>
                            </div>
                            <div className={style.hardDeleteActions}>
                                <button
                                    type="button"
                                    className={`btn btn-secondary ${style.hardDeleteCancelBtn}`}
                                    onClick={() => {
                                        if (!hardDeleting) {
                                            setHardDeleteFile(null);
                                            setHardDeleteConfirmInput("");
                                        }
                                    }}
                                    disabled={hardDeleting}
                                >
                                    Cancel
                                </button>
                                <button
                                    type="button"
                                    className={`btn ${style.hardDeleteConfirmBtn}`}
                                    onClick={handleHardDelete}
                                    disabled={!matches || hardDeleting}
                                    aria-disabled={!matches || hardDeleting}
                                >
                                    {hardDeleting ? (
                                        <>
                                            <i className="ph ph-circle-notch" aria-hidden/>
                                            <span>Deleting…</span>
                                        </>
                                    ) : (
                                        <>
                                            <i className="ph ph-trash" aria-hidden/>
                                            <span>Delete permanently</span>
                                        </>
                                    )}
                                </button>
                            </div>
                        </div>
                    </div>
                );
            })()}

            {/* Preview Modal */}
            {previewFile && (
                <div
                    ref={previewPanelRef}
                    className={style.previewOverlay}
                    role="dialog"
                    aria-modal="true"
                    aria-labelledby="vault-preview-title"
                >
                    <div className={style.previewHeader}>
                        <span id="vault-preview-title">{nameOf(previewFile)}</span>
                        <div className={style.previewActions}>
                            <button type="button" onClick={() => handleDownload(previewFile)}>Download</button>
                            <button type="button" className={style.closeBtn} onClick={closePreview} aria-label="Close preview">
                                &times;
                            </button>
                        </div>
                    </div>
                    <div className={style.previewContent}>
                        {previewLoading ? (
                            <div className={style.previewLoading}>Loading preview...</div>
                        ) : previewUrl ? (
                            vaultPreviewType(previewFile) === 'application/pdf' ? (
                                <iframe src={previewUrl} title={nameOf(previewFile)} referrerPolicy="no-referrer" />
                            ) : (
                                <img src={previewUrl} alt={nameOf(previewFile)} />
                            )
                        ) : null}
                    </div>
                </div>
            )}
        </div>
    );
};

export default Files;
