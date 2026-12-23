import {labelSuggestion, vaultCardTitle, vaultDocType} from "../../utils/vaultDocType.ts";
import {useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState} from 'react';
import style from './Files.module.scss';
import {TrashedFileData, UserFileData, UserFolderData} from '../../utils/interfaces';
import {
    uploadVaultFile,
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
} from '../../services/fileStorageService';
import {useMessage} from '../../contexts/MessageContext';
import useModalA11y from '../../hooks/useModalA11y';
import useMenuKeyboard from '../../hooks/useMenuKeyboard';
import {
    clampMenuPosition,
    collectFolderTree,
    FolderOption,
    HARD_DELETE_WORD,
    hardDeleteConfirmed,
    partitionUploads,
    SkippedUpload,
    skippedSummary,
    uploadErrorText,
    VAULT_ALLOWED_EXTENSIONS,
    VAULT_MAX_BYTES,
} from '../../utils/vaultFiles';

// ak-5tbv (mobile S-C4): touch devices get tap-friendly behaviour (no
// accidental rename on a title tap). Read at event time, not render time.
const isCoarsePointer = (): boolean =>
    typeof window !== 'undefined' && window.matchMedia?.('(pointer: coarse)').matches === true;
const isPhoneWidth = (): boolean =>
    typeof window !== 'undefined' && window.matchMedia?.('(max-width: 600px)').matches === true;
import {activityDate} from '../../utils/displayFormat';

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
    identity: {key: 'identity', label: 'Identity', icon: 'ph-identification-badge', isIdentity: true},
    insurance: {key: 'insurance', label: 'Insurance', icon: 'ph-shield-check', isIdentity: false},
    tax: {key: 'tax', label: 'Tax', icon: 'ph-receipt', isIdentity: false},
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
    if (/passport/.test(needle)) return 'travel';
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
    const [moveTargetFolderId, setMoveTargetFolderId] = useState<string | null>(null);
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

    // ak-iqa6 (ak-kxdr companion FE): Trash surface state.
    // `vaultView` toggles between the active-files surface (default
    // 'active') and the trashed-files surface ('trash'). The trash
    // view is a sibling list (not a nested folder) — it has its own
    // fetch path, its own card shape, and its own action set
    // (Restore + Hard-delete). No overlap with the active-view
    // upload / folder / reveal flows.
    const [vaultView, setVaultView] = useState<'active' | 'trash'>('active');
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
    useModalA11y({
        open: deleteConfirmFolder !== null,
        panelRef: deleteFolderDialogRef as React.RefObject<HTMLElement>,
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
    });

    const loadFiles = useCallback(async (folderId: string | null = currentFolderId, clearCache = false) => {
        try {
            const data = await listVaultFiles(folderId, clearCache);
            // ak-5tbv: drop a response for a folder that's no longer open.
            if (folderId !== currentFolderIdRef.current) return;
            setFiles(data.files);
            setFolders(data.folders);
        } catch {
            if (folderId !== currentFolderIdRef.current) return;
            setPayload({type: 'error', message: 'Failed to load files'});
        } finally {
            if (folderId === currentFolderIdRef.current) setLoading(false);
        }
    }, [setPayload, currentFolderId]);

    useEffect(() => {
        loadFiles(currentFolderId);
    }, [currentFolderId]); // eslint-disable-line react-hooks/exhaustive-deps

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

    // Auto-fire on first transition to the trash view. We don't
    // pre-fetch the trash list on mount since the common case is
    // the overseer staying in the active view; one-shot lazy fetch
    // keeps cold-page-load traffic lean. Same pattern as the Kite
    // margins / trades edge-detected auto-fires in ak-oc5s / ak-2k93.
    //
    // ak-ncfr MINOR 2: cancelled-flag unmount guard — passes an
    // `isActive` predicate into loadTrash so an in-flight fetch
    // that resolves after unmount / vaultView flip doesn't
    // setState into the dead component. Matches the same guard
    // ak-oc5s / ak-2k93 use in their auto-fire effects.
    // ak-5tbv (audit ak-5pas): the "Recently deleted · n" count stayed blank
    // until the trash was opened. Fetch the count once, quietly.
    useEffect(() => {
        let cancelled = false;
        listTrash(false)
            .then((data) => { if (!cancelled) setTrashCount(data.count); })
            .catch(() => undefined);
        return () => { cancelled = true; };
    }, []);

    const trashLoadedForViewRef = useRef<boolean>(false);
    useEffect(() => {
        if (vaultView === 'trash' && !trashLoadedForViewRef.current) {
            trashLoadedForViewRef.current = true;
            let cancelled = false;
            void loadTrash(false, () => !cancelled);
            return () => {
                cancelled = true;
            };
        }
    }, [vaultView, loadTrash]);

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
    //   "COPY FOR OVERSEER · {IST date} · not for re-share"
    // Returns a Uint8Array of the new PDF bytes. The source PDF is never
    // mutated (pdf-lib clones page content streams on draw).
    const buildWatermarkedPdf = async (bytes: ArrayBuffer): Promise<Uint8Array> => {
        const {PDFDocument, rgb, StandardFonts, degrees} = await import('pdf-lib');
        const doc = await PDFDocument.load(bytes);
        const font = await doc.embedFont(StandardFonts.HelveticaBold);
        const stamp = `COPY FOR OVERSEER · ${watermarkDateIst()} · not for re-share`;
        for (const page of doc.getPages()) {
            const {width, height} = page.getSize();
            page.drawText(stamp, {
                x: width * 0.08,
                y: height * 0.5,
                size: Math.max(16, width / 28),
                font,
                color: rgb(0.57, 0.52, 0.85), // Nocturne accent-ish; low-opacity
                opacity: 0.22,
                rotate: degrees(-28),
            });
        }
        return doc.save();
    };

    // ak-cw3d: watermark a raster image via canvas. Draws the original
    // bitmap to a canvas, overlays the same diagonal banner translucent
    // text, and re-encodes via canvas.toBlob. Preserves source dimensions.
    const buildWatermarkedImage = (blob: Blob, mime: string): Promise<Blob> => {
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
                    ctx.fillStyle = '#9184d9';
                    ctx.translate(canvas.width * 0.5, canvas.height * 0.5);
                    ctx.rotate(-0.49); // ~ -28deg
                    const fontSize = Math.max(16, canvas.width / 24);
                    ctx.font = `bold ${fontSize}px Inter, system-ui, sans-serif`;
                    ctx.textAlign = 'center';
                    ctx.textBaseline = 'middle';
                    ctx.fillText(
                        `COPY FOR OVERSEER · ${watermarkDateIst()} · not for re-share`,
                        0,
                        0,
                    );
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
        try {
            const blob = await downloadVaultFile(file.id);
            const ext = (file.file_extension || '').toLowerCase();
            const mime = file.file_type || '';
            if (ext === 'pdf' || mime === 'application/pdf') {
                const bytes = await blob.arrayBuffer();
                const out = await buildWatermarkedPdf(bytes);
                // Wrap in a fresh ArrayBuffer so the Blob constructor sees
                // a plain BlobPart (avoids SharedArrayBuffer issues).
                const copy = new Uint8Array(out).buffer;
                triggerBlobDownload(
                    new Blob([copy], {type: 'application/pdf'}),
                    file.original_filename,
                );
            } else if (isImage(mime)) {
                const out = await buildWatermarkedImage(blob, mime);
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
        } catch {
            setPayload({type: 'error', message: 'Watermarked download failed'});
        } finally {
            setWatermarking(false);
            setDownloadWatermarkFile(null);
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
                setPayload({type: 'success', message: 'File deleted'});
                await loadFiles(currentFolderIdRef.current, true);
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
    const handlePreview = async (file: UserFileData) => {
        setPreviewFile(file);
        setPreviewLoading(true);
        try {
            const blob = await viewVaultFile(file.id);
            setPreviewUrl(URL.createObjectURL(blob));
        } catch {
            setPayload({type: 'error', message: 'Failed to load preview'});
            setPreviewFile(null);
        } finally {
            setPreviewLoading(false);
        }
    };

    const closePreview = () => {
        if (previewUrl) URL.revokeObjectURL(previewUrl);
        setPreviewUrl(null);
        setPreviewFile(null);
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
        if (!movingFile) return;
        try {
            await moveFile(movingFile.id, moveTargetFolderId);
            setPayload({type: 'success', message: 'File moved'});
            setMovingFile(null);
            await loadFiles(currentFolderId, true);
        } catch {
            setPayload({type: 'error', message: 'Failed to move file'});
        }
    };

    const openMoveDialog = async (file: UserFileData) => {
        setMovingFile(file);
        setMoveTargetFolderId(file.folder_id ?? null);
        // ak-5tbv (audit ak-5pas): list every folder, nested ones included
        // (it listed only the top level). The BE lists one level per call.
        setAllFolders([]);
        setAllFoldersLoading(true);
        try {
            setAllFolders(await collectFolderTree(async (parentId) => (await listVaultFiles(parentId)).folders));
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
    useModalA11y({open: showCreateFolder, panelRef: createFolderPanelRef as React.RefObject<HTMLElement>});
    useModalA11y({open: movingFile !== null, panelRef: movePanelRef as React.RefObject<HTMLElement>});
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

    const isEmpty = files.length === 0 && folders.length === 0;
    const isFilteredEmpty = !isEmpty && filteredFiles.length === 0;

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
                            {vaultView === 'trash' ? 'Recently deleted' : 'Your documents'}
                        </h2>
                    </div>
                    {vaultView === 'active' && (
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
                    {vaultView === 'active' && (<>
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
                                <i className="ph ph-list" aria-hidden/>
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
                    {/* ak-iqa6 / ak-aukp: single toggle into the Trash view. */}
                    <button
                        type="button"
                        className={`btn btn-ghost ${style.trashToggle}`}
                        aria-pressed={vaultView === 'trash'}
                        onClick={() => setVaultView((v) => (v === 'trash' ? 'active' : 'trash'))}
                    >
                        <i className={`ph ${vaultView === 'trash' ? 'ph-arrow-left' : 'ph-trash'}`} aria-hidden/>
                        <span>
                            {vaultView === 'trash'
                                ? 'All documents'
                                : `Recently deleted${trashCount > 0 ? ` · ${trashCount}` : ''}`}
                        </span>
                    </button>
                </section>
            </div>

            {/* ak-aukp: Renewals (design). Expiry dates aren't stored yet, so
                each card says so honestly; "Read from document" needs a BE
                expiry reader and is shown disabled until one exists. */}
            {vaultView === 'active' && breadcrumbs.length <= 1 && !searchTerm && (
                <section className={`${style.renewals} ${style.phoneHidden}`} aria-label="Renewals">
                    <div className={style.renewalsHead}>
                        <h4 className={style.renewalsTitle}>Renewals</h4>
                        <span className={style.renewalsSub}>Documents that expire — add dates once and get nudged ahead of time</span>
                    </div>
                    <div className={style.renewalsGrid}>
                        {[
                            {name: 'Passport', icon: 'ph-airplane-tilt'},
                            {name: 'Driving licence', icon: 'ph-car-profile'},
                            {name: 'Insurance policy', icon: 'ph-shield-check'},
                        ].map((r) => (
                            <div key={r.name} className={style.renewalCard}>
                                <span className={style.renewalIcon}><i className={`ph ${r.icon}`} aria-hidden/></span>
                                <span className={style.renewalBody}>
                                    <span className={style.renewalName}>{r.name}</span>
                                    <span className={style.renewalSub}>Expiry date not recorded</span>
                                </span>
                                <button
                                    type="button"
                                    className="btn btn-ghost"
                                    disabled
                                    title="Reading expiry dates from documents isn't available yet"
                                >
                                    Read from document
                                </button>
                            </div>
                        ))}
                    </div>
                </section>
            )}

            {/* ak-aukp (G9): in-folder bar (design) — "← All documents / folder",
                Upload here, Rename, and a drop line that really accepts drops
                (stages the files and opens the upload dialog for this folder). */}
            {vaultView === 'active' && breadcrumbs.length > 1 && (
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
                                            {renamingFolderId === crumb.id ? (
                                                <input
                                                    autoFocus
                                                    className={`input ${style.folderRenameInput}`}
                                                    value={renameFolderValue}
                                                    aria-label="Folder name"
                                                    onChange={(e) => setRenameFolderValue(e.target.value)}
                                                    onBlur={() => crumb.id && handleRenameFolder(crumb.id)}
                                                    onKeyDown={(e) => {
                                                        if (e.key === 'Enter' && crumb.id) handleRenameFolder(crumb.id);
                                                        if (e.key === 'Escape') setRenamingFolderId(null);
                                                    }}
                                                />
                                            ) : (
                                                <span className={style.folderCrumbName}>{crumb.name}</span>
                                            )}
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
                            onClick={() => {
                                const cur = breadcrumbs[breadcrumbs.length - 1];
                                if (!cur.id) return;
                                setRenamingFolderId(cur.id);
                                setRenameFolderValue(cur.name);
                            }}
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

            {/* ak-iqa6: Trash view — sibling list of soft-deleted files.
                Each row shows name + size + a `days_remaining` chip
                (BE-computed) + two actions: Restore + Delete
                permanently (opens the confirm_id modal). Covers /
                Upload / Folder affordances are hidden inside this
                branch since none of them apply to a trashed row. */}
            {vaultView === 'trash' ? (
                <section className={style.trashView}>
                    <div className={style.trashHeader}>
                        <h3 className={style.trashTitle}>
                            <i className="ph ph-trash" aria-hidden/>
                            <span>Trash</span>
                            <span className={style.trashCountChip}>{trashCount}</span>
                        </h3>
                        <span className={style.trashHint}>
                            Files here are restorable until the retention
                            window expires — then they're purged
                            permanently. Use "Delete permanently" to
                            remove a file now (you'll type "{HARD_DELETE_WORD}" to confirm).
                        </span>
                    </div>
                    {trashLoading ? (
                        <div className={style.loadingState}>Loading trash…</div>
                    ) : trashedFiles.length === 0 ? (
                        <div className={style.emptyState}>
                            <span>Trash is empty.</span>
                            <button
                                type="button"
                                className={`btn btn-secondary ${style.folderBtn}`}
                                onClick={() => setVaultView('active')}
                            >
                                Back to files
                            </button>
                        </div>
                    ) : (
                        <ul className={style.trashList}>
                            {trashedFiles.map((file) => {
                                // Days-remaining band: 0 = terminal (purge imminent);
                                // 1-3 = warning (amber); 4+ = healthy (neutral).
                                // Zero chosen as the explicit terminal because BE
                                // clamps to [0, VAULT_RETENTION_DAYS] and reports 0
                                // when retention has expired but the sweep hasn't
                                // run yet.
                                const dr = typeof file.days_remaining === 'number'
                                    ? file.days_remaining
                                    : null;
                                const chipColor = dr === null
                                    ? 'var(--color-neutral-500)'
                                    : dr === 0
                                        ? 'oklch(0.74 0.15 25)'
                                        : dr <= 3
                                            ? 'oklch(0.82 0.12 75)'
                                            : 'var(--color-neutral-400)';
                                const chipText = dr === null
                                    ? 'retention unknown'
                                    : dr === 0
                                        ? '0 days · awaiting purge'
                                        : dr === 1
                                            ? '1 day left'
                                            : `${dr} days left`;
                                return (
                                    <li key={file.id} className={style.trashItem}>
                                        <div className={style.trashItemIcon}>
                                            <i className={`ph ${iconForExtension(file.file_extension)}`} aria-hidden/>
                                        </div>
                                        <div className={style.trashItemBody}>
                                            <div className={style.trashItemName} title={nameOf(file)}>
                                                {nameOf(file)}
                                            </div>
                                            <div className={style.trashItemMeta}>
                                                {formatFileSize(file.file_size)}
                                                {file.label && (
                                                    <>
                                                        {" · "}
                                                        <span className={style.trashItemLabel}>{file.label}</span>
                                                    </>
                                                )}
                                            </div>
                                        </div>
                                        <span
                                            className={style.trashDaysChip}
                                            style={{
                                                color: chipColor,
                                                boxShadow: `inset 0 0 0 1px color-mix(in srgb, ${chipColor} 35%, transparent)`,
                                            }}
                                        >
                                            {chipText}
                                        </span>
                                        <div className={style.trashItemActions}>
                                            <button
                                                type="button"
                                                className={`btn btn-secondary ${style.trashActionBtn}`}
                                                onClick={() => handleRestore(file)}
                                                title="Restore file"
                                            >
                                                <i className="ph ph-arrow-counter-clockwise" aria-hidden/>
                                                <span>Restore</span>
                                            </button>
                                            <button
                                                type="button"
                                                className={`btn btn-ghost ${style.trashActionBtn} ${style.trashHardDeleteBtn}`}
                                                onClick={() => {
                                                    setHardDeleteFile(file);
                                                    setHardDeleteConfirmInput("");
                                                }}
                                                title="Delete permanently"
                                            >
                                                <i className="ph ph-x-circle" aria-hidden/>
                                                <span>Delete permanently</span>
                                            </button>
                                        </div>
                                    </li>
                                );
                            })}
                        </ul>
                    )}
                </section>
            ) : loading ? (
                <div className={style.loadingState}>Loading files...</div>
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
                    {/* Folders (unchanged position, now with Phosphor icon) */}
                    {!searchTerm && folders.length > 0 && (
                        <div className={style.folderGrid}>
                            {folders.map((folder) => renamingFolderId === folder.id ? (
                                // ak-5tbv (audit ak-5pas): the rename input used to sit
                                // inside the folder <button> (invalid, and a tap on the
                                // input also opened the folder).
                                <div key={folder.id} className={style.folderCard}>
                                    <i className={`ph ph-folder-simple ${style.folderIconPh}`} aria-hidden/>
                                    <input
                                        autoFocus
                                        className={style.renameInput}
                                        value={renameFolderValue}
                                        aria-label="Folder name"
                                        onClick={(e) => e.stopPropagation()}
                                        onChange={(e) => setRenameFolderValue(e.target.value)}
                                        onBlur={() => handleRenameFolder(folder.id)}
                                        onKeyDown={(e) => {
                                            if (e.key === 'Enter') handleRenameFolder(folder.id);
                                            if (e.key === 'Escape') setRenamingFolderId(null);
                                        }}
                                    />
                                </div>
                            ) : (
                                <button
                                    type="button"
                                    key={folder.id}
                                    className={style.folderCard}
                                    onClick={() => navigateToFolder(folder)}
                                    onContextMenu={(e) => handleContextMenu(e, undefined, folder)}
                                >
                                    <i className={`ph ph-folder-simple ${style.folderIconPh}`} aria-hidden/>
                                    <div className={style.folderName} title={folder.name}>
                                        {folder.name}
                                    </div>
                                </button>
                            ))}
                        </div>
                    )}

                    {/* FE-10: files grouped by category with Phosphor type icons. */}
                    {fileGroups.map((group) => (
                        <section key={group.key} className={style.categorySection}>
                            <h3 className={style.categoryHeading}>
                                <i className={`ph ${group.icon}`} aria-hidden/>
                                <span>{group.label}</span>
                                <span className={style.categoryCount}>{group.files.length}</span>
                            </h3>
                            <div className={`${style.fileGrid} ${viewMode === 'list' ? style.fileGridList : ''}`}>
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
                        </section>
                    ))}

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

            {/* FE-10 (ak-2o3x) Nocturne destructive confirm-gate — replaces
                the window.confirm() path. Matches FE-7's destructive variant
                (ph-warning + kicker + "Confirm delete" affordance). */}
            {deleteConfirmFile && (
                <>
                    <div
                        className={style.dialogBackdrop}
                        onClick={() => setDeleteConfirmFile(null)}
                        role="presentation"
                    />
                    <div
                        ref={deleteDialogRef}
                        className={style.confirmDialog}
                        role="alertdialog"
                        aria-modal="true"
                        aria-label="Confirm delete"
                        tabIndex={-1}
                    >
                        <div className={style.confirmKicker}>
                            <i className="ph ph-warning" aria-hidden/>
                            <span>Destructive action</span>
                        </div>
                        <div className={style.confirmTitle}>
                            Delete "{nameOf(deleteConfirmFile)}"?
                        </div>
                        {/* ak-aukp: copy matches the BE — delete is a SOFT delete
                            (fileStorageService.delete_file sets deleted_at); the
                            file is restorable from Recently deleted for
                            VAULT_RETENTION_DAYS = 30, then purged. */}
                        <div className={style.confirmBody}>
                            It moves to Recently deleted, where you can restore it for
                            30 days. After that it's deleted for good.
                        </div>
                        <div className={style.confirmActions}>
                            <button
                                type="button"
                                className={`btn btn-secondary ${style.confirmNo}`}
                                onClick={() => setDeleteConfirmFile(null)}
                            >
                                Cancel
                            </button>
                            <button
                                type="button"
                                className={`${style.confirmYesDestructive}`}
                                onClick={confirmDelete}
                            >
                                Confirm delete
                            </button>
                        </div>
                    </div>
                </>
            )}

            {/* ak-zl3o MINOR 2: folder-delete destructive gate (replaces
                the native window.confirm path). Same shape as the file
                dialog above — role="alertdialog", ph-warning kicker,
                useModalA11y focus-trap, Nocturne destructive variant. */}
            {deleteConfirmFolder && (
                <>
                    <div
                        className={style.dialogBackdrop}
                        onClick={() => setDeleteConfirmFolder(null)}
                        role="presentation"
                    />
                    <div
                        ref={deleteFolderDialogRef}
                        className={style.confirmDialog}
                        role="alertdialog"
                        aria-modal="true"
                        aria-label="Confirm delete folder"
                        tabIndex={-1}
                    >
                        <div className={style.confirmKicker}>
                            <i className="ph ph-warning" aria-hidden/>
                            <span>Destructive action</span>
                        </div>
                        <div className={style.confirmTitle}>
                            Delete folder "{deleteConfirmFolder.name}"?
                        </div>
                        {/* ak-aukp: copy matches the BE — delete_folder re-parents
                            the folder's files AND subfolders to its parent, then
                            removes the folder. Nothing goes to Recently deleted. */}
                        <div className={style.confirmBody}>
                            The folder is removed. Everything inside it — files and
                            subfolders — moves up to{' '}
                            {breadcrumbs.length > 1 ? `“${breadcrumbs[breadcrumbs.length - 1].name}”` : 'All documents'}.
                            No files are deleted. You'll have a few seconds to undo.
                        </div>
                        <div className={style.confirmActions}>
                            <button
                                type="button"
                                className={`btn btn-secondary ${style.confirmNo}`}
                                onClick={() => setDeleteConfirmFolder(null)}
                            >
                                Cancel
                            </button>
                            <button
                                type="button"
                                className={`${style.confirmYesDestructive}`}
                                onClick={confirmDeleteFolder}
                            >
                                Confirm delete
                            </button>
                        </div>
                    </div>
                </>
            )}

            {/* ak-zl3o MINOR 1+2: soft-delete undo stack — one toast per
                in-flight file / folder delete. Each keeps its own 5s undo
                affordance; the prior single-slot design dropped any first
                file's undo button whenever a second delete landed inside
                the window. Files render above folders for stable order. */}
            {(pendingDeletes.size > 0 || pendingFolderDeletes.size > 0) && (
                <div className={style.undoToastStack} role="status" aria-live="polite">
                    {Array.from(pendingDeletes.values()).map(({file}) => (
                        <div key={`file:${file.id}`} className={style.undoToast}>
                            <i className="ph ph-trash" aria-hidden/>
                            <span className={style.undoToastText}>
                                "{nameOf(file)}" will be deleted in 5s
                            </span>
                            <button
                                type="button"
                                onClick={() => undoDelete(file.id)}
                                className={`btn btn-primary ${style.undoToastBtn}`}
                            >
                                Undo
                            </button>
                        </div>
                    ))}
                    {Array.from(pendingFolderDeletes.values()).map(({folder}) => (
                        <div key={`folder:${folder.id}`} className={style.undoToast}>
                            <i className="ph ph-folder-minus" aria-hidden/>
                            <span className={style.undoToastText}>
                                Folder "{folder.name}" will be deleted in 5s
                            </span>
                            <button
                                type="button"
                                onClick={() => undoDeleteFolder(folder.id)}
                                className={`btn btn-primary ${style.undoToastBtn}`}
                            >
                                Undo
                            </button>
                        </div>
                    ))}
                </div>
            )}

            {/* Context Menu. ak-5tbv (mobile S-C4): clamped to the viewport on
                desktop; a bottom sheet with a backdrop on phones; role=menu with
                arrow keys / Esc (useMenuKeyboard). */}
            {contextMenu && (
                <>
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
                                <button type="button" role="menuitem" onClick={() => { handlePreview(contextMenu.file!); closeContextMenu(); }}>Preview</button>
                                {/* ak-aukp: the card face keeps only Download / Delete /
                                    More, so reveal + label edit live here too. */}
                                <button type="button" role="menuitem" onClick={() => { toggleReveal(contextMenu.file!.id); closeContextMenu(); }}>
                                    {revealedIds.has(contextMenu.file!.id) ? 'Hide preview' : 'Show preview (5 s)'}
                                </button>
                                <button type="button" role="menuitem" onClick={() => {
                                    setEditingLabelId(contextMenu.file!.id);
                                    setEditLabelValue(contextMenu.file!.label || '');
                                    closeContextMenu();
                                }}>Edit label</button>
                                <button type="button" role="menuitem" onClick={() => { handleDownload(contextMenu.file!); closeContextMenu(); }}>Download</button>
                                <button type="button" role="menuitem" onClick={() => { openMoveDialog(contextMenu.file!); closeContextMenu(); }}>Move to...</button>
                                <button type="button" role="menuitem" onClick={() => { handleDelete(contextMenu.file!); closeContextMenu(); }}>Delete</button>
                            </>
                        )}
                        {contextMenu.folder && (
                            <>
                                <button type="button" role="menuitem" onClick={() => { navigateToFolder(contextMenu.folder!); closeContextMenu(); }}>Open</button>
                                <button type="button" role="menuitem" onClick={() => {
                                    setRenamingFolderId(contextMenu.folder!.id);
                                    setRenameFolderValue(contextMenu.folder!.name);
                                    closeContextMenu();
                                }}>Rename</button>
                                <button type="button" role="menuitem" onClick={() => { handleDeleteFolder(contextMenu.folder!); closeContextMenu(); }}>Delete</button>
                            </>
                        )}
                    </div>
                </>
            )}

            {/* Create Folder Dialog */}
            {showCreateFolder && (
                <div className={style.uploadOverlay} onClick={() => setShowCreateFolder(false)} role="presentation">
                    <div
                        ref={createFolderPanelRef}
                        className={style.uploadDialog}
                        onClick={(e) => e.stopPropagation()}
                        role="dialog"
                        aria-modal="true"
                        aria-labelledby="vault-create-folder-title"
                    >
                        <div className={style.uploadDialogHeader}>
                            <h3 id="vault-create-folder-title">Create Folder</h3>
                            <button type="button" onClick={() => setShowCreateFolder(false)} aria-label="Close">&times;</button>
                        </div>
                        <div className={style.labelInput}>
                            <label htmlFor="vault-new-folder-name">Folder Name</label>
                            <input
                                id="vault-new-folder-name"
                                autoFocus
                                value={newFolderName}
                                onChange={(e) => setNewFolderName(e.target.value)}
                                placeholder="e.g. Tax Documents"
                                onKeyDown={(e) => {
                                    if (e.key === 'Enter') handleCreateFolder();
                                }}
                            />
                        </div>
                        <div className={style.uploadActions}>
                            <button className={style.cancelBtn} onClick={() => { setShowCreateFolder(false); setNewFolderName(''); }}>
                                Cancel
                            </button>
                            <button className={style.submitBtn} disabled={!newFolderName.trim()} onClick={handleCreateFolder}>
                                Create
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {/* Move File Dialog */}
            {movingFile && (
                <div className={style.uploadOverlay} onClick={() => setMovingFile(null)} role="presentation">
                    <div
                        ref={movePanelRef}
                        className={style.uploadDialog}
                        onClick={(e) => e.stopPropagation()}
                        role="dialog"
                        aria-modal="true"
                        aria-labelledby="vault-move-title"
                    >
                        <div className={style.uploadDialogHeader}>
                            <h3 id="vault-move-title">Move "{nameOf(movingFile)}"</h3>
                            <button type="button" onClick={() => setMovingFile(null)} aria-label="Close">&times;</button>
                        </div>
                        <div className={style.moveList} role="listbox" aria-label="Destination folder">
                            <button
                                type="button"
                                role="option"
                                aria-selected={moveTargetFolderId === null}
                                className={`${style.moveItem} ${moveTargetFolderId === null ? style.moveItemActive : ''}`}
                                onClick={() => setMoveTargetFolderId(null)}
                            >
                                All documents
                            </button>
                            {allFolders.map(f => (
                                <button
                                    type="button"
                                    role="option"
                                    aria-selected={moveTargetFolderId === f.id}
                                    key={f.id}
                                    className={`${style.moveItem} ${moveTargetFolderId === f.id ? style.moveItemActive : ''}`}
                                    style={{paddingLeft: 12 + f.depth * 16}}
                                    onClick={() => setMoveTargetFolderId(f.id)}
                                    title={f.path}
                                >
                                    <i className="ph ph-folder-simple" aria-hidden/> {f.path.split(' / ').pop()}
                                </button>
                            ))}
                            {allFoldersLoading && (
                                <span className={style.moveListNote}>Loading folders…</span>
                            )}
                        </div>
                        <div className={style.uploadActions}>
                            <button type="button" className={style.cancelBtn} onClick={() => setMovingFile(null)}>Cancel</button>
                            <button
                                type="button"
                                className={style.submitBtn}
                                onClick={handleMoveFile}
                                disabled={moveTargetFolderId === (movingFile.folder_id ?? null)}
                            >
                                Move
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {/* Upload Dialog */}
            {showUpload && (
                <div className={style.uploadOverlay} onClick={closeUpload} role="presentation">
                    <div
                        ref={uploadPanelRef}
                        className={style.uploadDialog}
                        onClick={(e) => e.stopPropagation()}
                        role="dialog"
                        aria-modal="true"
                        aria-labelledby="vault-upload-title"
                    >
                        <div className={style.uploadDialogHeader}>
                            <h3 id="vault-upload-title">Upload {uploadMode === 'folder' ? 'Folder' : 'File'}</h3>
                            <button type="button" onClick={closeUpload} aria-label="Close" disabled={uploading}>&times;</button>
                        </div>

                        {/* ak-5tbv: folder upload (webkitdirectory) isn't usable on
                            touch devices, so the tabs are hidden there. */}
                        <div className={`${style.uploadModeTabs} ${style.touchHidden}`}>
                            <button
                                type="button"
                                className={uploadMode === 'file' ? style.activeTab : ''}
                                onClick={() => { setUploadMode('file'); setSelectedFiles([]); setSkippedUploads([]); setUploadErrors([]); }}
                            >
                                File
                            </button>
                            <button
                                type="button"
                                className={uploadMode === 'folder' ? style.activeTab : ''}
                                onClick={() => { setUploadMode('folder'); setSelectedFile(null); setUploadErrors([]); }}
                            >
                                Folder
                            </button>
                        </div>

                        {uploadMode === 'file' ? (
                            <>
                                {!selectedFile ? (
                                    <div
                                        className={`${style.dropZone} ${dragging ? style.dragging : ''}`}
                                        onDragOver={handleDragOver}
                                        onDragLeave={handleDragLeave}
                                        onDrop={handleDrop}
                                        onClick={() => fileInputRef.current?.click()}
                                        role="button"
                                        tabIndex={0}
                                        onKeyDown={(e) => {
                                            if (e.key === 'Enter' || e.key === ' ') {
                                                e.preventDefault();
                                                fileInputRef.current?.click();
                                            }
                                        }}
                                    >
                                        <span className={style.fineOnly}>Drop a file here or click to browse</span>
                                        <span className={style.coarseOnly}>Tap to choose a file</span>
                                        <br />
                                        <small>PDF, PNG, JPG, GIF, BMP, WebP, ZIP (max 10 MB)</small>
                                        <input
                                            ref={fileInputRef}
                                            type="file"
                                            accept={ALLOWED_EXTENSIONS.map((e) => `.${e}`).join(',')}
                                            style={{display: 'none'}}
                                            onChange={(e) => {
                                                if (e.target.files?.[0]) setSelectedFile(e.target.files[0]);
                                                setUploadErrors([]);
                                            }}
                                        />
                                    </div>
                                ) : (
                                    <div className={style.selectedFile}>
                                        <span>{selectedFile.name}</span>
                                        <button
                                            type="button"
                                            onClick={() => { setSelectedFile(null); setUploadErrors([]); }}
                                            aria-label="Remove selected file"
                                        >
                                            &times;
                                        </button>
                                    </div>
                                )}
                                <div className={style.labelInput}>
                                    <label htmlFor="vault-upload-label">Label (optional)</label>
                                    <input
                                        id="vault-upload-label"
                                        value={label}
                                        onChange={(e) => setLabel(e.target.value)}
                                        placeholder="e.g. Driving Licence, PAN Card"
                                    />
                                </div>
                            </>
                        ) : (
                            <>
                                {selectedFiles.length === 0 ? (
                                    <div
                                        className={`${style.dropZone} ${dragging ? style.dragging : ''}`}
                                        onDragOver={handleDragOver}
                                        onDragLeave={handleDragLeave}
                                        onDrop={handleDrop}
                                        onClick={() => folderInputRef.current?.click()}
                                        role="button"
                                        tabIndex={0}
                                        onKeyDown={(e) => {
                                            if (e.key === 'Enter' || e.key === ' ') {
                                                e.preventDefault();
                                                folderInputRef.current?.click();
                                            }
                                        }}
                                    >
                                        Click to select a folder
                                        <br />
                                        <small>Supported files in the folder (and its subfolders) are uploaded here, side by side. Anything else is listed as skipped.</small>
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
                                    </div>
                                ) : (
                                    <div className={style.selectedFile}>
                                        <span>{selectedFiles.length} file{selectedFiles.length > 1 ? 's' : ''} selected</span>
                                        <button
                                            type="button"
                                            onClick={() => { setSelectedFiles([]); setSkippedUploads([]); setUploadErrors([]); }}
                                            aria-label="Clear selected files"
                                        >
                                            &times;
                                        </button>
                                    </div>
                                )}
                                {skippedUploads.length > 0 && (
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
                            </>
                        )}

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

                        {currentFolderId && (
                            <div className={style.uploadFolder}>
                                Uploading to: <strong>{breadcrumbs[breadcrumbs.length - 1]?.name}</strong>
                            </div>
                        )}

                        {uploadProgress && (
                            <div className={style.uploadFolder}>
                                <small>{uploadProgress}</small>
                            </div>
                        )}

                        <div className={style.uploadActions}>
                            <button
                                type="button"
                                className={style.cancelBtn}
                                onClick={closeUpload}
                                disabled={uploading}
                            >
                                Cancel
                            </button>
                            <button
                                type="button"
                                className={style.submitBtn}
                                disabled={(uploadMode === 'file' ? !selectedFile : selectedFiles.length === 0) || uploading}
                                onClick={handleUpload}
                            >
                                {uploading ? 'Uploading...' : uploadMode === 'folder' ? `Upload ${selectedFiles.length} file${selectedFiles.length === 1 ? '' : 's'}` : 'Upload'}
                            </button>
                        </div>
                    </div>
                </div>
            )}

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
                            <span>Peek · {nameOf(peekFile)}</span>
                            <div className={style.previewActions}>
                                <button
                                    type="button"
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
                    // ak-5tbv (audit ak-5pas): Download from Preview opened this
                    // BEHIND the preview (same layer, earlier in the DOM).
                    className={`${style.previewOverlay} ${style.overlayAbovePreview}`}
                    onClick={() => !watermarking && setDownloadWatermarkFile(null)}
                    role="presentation"
                >
                    <div
                        ref={watermarkPanelRef}
                        className={style.watermarkDialog}
                        onClick={(e) => e.stopPropagation()}
                        role="dialog"
                        aria-modal="true"
                        aria-labelledby="ak-cw3d-title"
                    >
                        <div className={style.previewHeader}>
                            <span id="ak-cw3d-title">Download with watermark?</span>
                            <button
                                type="button"
                                className={style.closeBtn}
                                onClick={() => !watermarking && setDownloadWatermarkFile(null)}
                                aria-label="Cancel download"
                                disabled={watermarking}
                            >
                                &times;
                            </button>
                        </div>
                        <div className={style.watermarkBody}>
                            <p className={style.watermarkLead}>
                                This is an identity document. Share-safely
                                best practice: stamp every downloaded copy
                                with a purpose tag so a leaked file is
                                traceable back to this download.
                            </p>
                            <ul className={style.watermarkPoints}>
                                <li>
                                    <i className="ph ph-stamp" aria-hidden/>
                                    <span>
                                        Diagonal translucent banner reading
                                        "COPY FOR OVERSEER · {watermarkDateIst()} · not for re-share"
                                        (date in IST)
                                    </span>
                                </li>
                                <li>
                                    <i className="ph ph-image-square" aria-hidden/>
                                    <span>PDFs stamped page-by-page via pdf-lib; images re-encoded with a canvas overlay.</span>
                                </li>
                                <li>
                                    <i className="ph ph-shield-check" aria-hidden/>
                                    <span>
                                        Advisory, not security-enforcing — the
                                        original is still available via the
                                        secondary button below.
                                    </span>
                                </li>
                            </ul>
                        </div>
                        <div className={style.watermarkActions}>
                            <button
                                type="button"
                                className={`btn btn-secondary ${style.watermarkBtn}`}
                                onClick={async () => {
                                    const f = downloadWatermarkFile;
                                    if (!f) return;
                                    setDownloadWatermarkFile(null);
                                    await downloadOriginal(f);
                                }}
                                disabled={watermarking}
                            >
                                Download original without watermark
                            </button>
                            <button
                                type="button"
                                className={`btn btn-primary ${style.watermarkBtn}`}
                                onClick={() => {
                                    if (downloadWatermarkFile) {
                                        void downloadWithWatermark(downloadWatermarkFile);
                                    }
                                }}
                                disabled={watermarking}
                            >
                                {watermarking ? (
                                    <>
                                        <i className="ph ph-circle-notch" aria-hidden/>
                                        <span>Stamping…</span>
                                    </>
                                ) : (
                                    <>
                                        <i className="ph ph-stamp" aria-hidden/>
                                        <span>Download with watermark</span>
                                    </>
                                )}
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
                                <span>QR appears after BE wire</span>
                            </div>
                            <span className={style.sampleChip}>Coming soon</span>
                            <span className={style.scanFromPhoneHint}>
                                Backend endpoint pending — we'll flip this on
                                once the email-to-vault handshake lands.
                            </span>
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
                            isImage(previewFile.file_type) ? (
                                <img src={previewUrl} alt={nameOf(previewFile)} />
                            ) : (
                                <iframe src={previewUrl} title={nameOf(previewFile)} />
                            )
                        ) : null}
                    </div>
                </div>
            )}
        </div>
    );
};

export default Files;
