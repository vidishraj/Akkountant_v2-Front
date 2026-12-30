import axios from './AxiosConfig.tsx';
import {requestCacheId} from '../utils/requestCacheId.ts';
import {queueRequest} from './AxiosQueueManager.tsx';
import {withCacheCleared} from './transactionService.ts';
import {TrashListResponse, UserFileData, UserFolderData} from '../utils/interfaces';

function withRequestId(endpoint: string, options: Record<string, unknown> = {}): Record<string, unknown> {
    return {
        ...options,
        id: requestCacheId(endpoint, (options as Record<string, unknown>).params as Record<string, unknown> | undefined),
    };
}

/* ak-86w4 (audit ak-fkqi F10/F22): every folder list and the trash list are
 * cached (5-minute TTL), and a mutation's own clear flag only evicted its own
 * request id. A file moved from the root into folder B was still missing
 * from B's cached list, and restored / hard-deleted rows came back in the
 * trash. Each list id is recorded when issued; any vault mutation evicts all
 * of them, so the next list read goes to the server. */
const TRASH_LIST_ID = "api/files/trash-list";
const issuedListIds = new Set<string>([TRASH_LIST_ID]);

/** The cache ids of every vault list read so far (folder lists + trash). */
export function vaultListCacheIds(): string[] {
    return [...issuedListIds];
}

/** Evict every cached vault list (call after any successful vault mutation). */
export async function invalidateVaultLists(): Promise<void> {
    await Promise.all([...issuedListIds].map((id) => Promise.resolve(axios.storage.remove(id)).catch(() => undefined)));
}

/** Runs a vault mutation, then evicts the cached lists once it has succeeded. */
async function mutateVault<T>(run: () => Promise<T>): Promise<T> {
    const result = await run();
    await invalidateVaultLists();
    return result;
}

export async function uploadVaultFile(file: File, label?: string, folderId?: string | null): Promise<UserFileData> {
    const formData = new FormData();
    formData.append('file', file);
    if (label) {
        formData.append('label', label);
    }
    if (folderId) {
        formData.append('folder_id', folderId);
    }
    const options = withRequestId('api/files/upload', withCacheCleared());
    const response = await mutateVault(() => queueRequest(() =>
        axios.post('files/upload', formData, {
            ...options,
            headers: {'Content-Type': 'multipart/form-data'},
        })
    ));
    return response.data.file;
}

export async function listVaultFiles(folderId?: string | null, clearCache = false): Promise<{files: UserFileData[], folders: UserFolderData[]}> {
    const params: Record<string, unknown> = {};
    if (folderId) {
        params.folder_id = folderId;
    }
    // Build ID from only the meaningful params (exclude clearCacheEntry)
    const id = `api/files/list-${JSON.stringify({folder_id: folderId || null})}`;
    issuedListIds.add(id);
    if (clearCache) {
        params.clearCacheEntry = true;
    }
    const response = await queueRequest(() =>
        axios.get('files/list', {id, params})
    );
    // ak-86w4 (fkqi F5): a 200 without a files array is a failed load (it
    // used to be stored as undefined and crash the page in render).
    const data = response.data as {files?: unknown; folders?: unknown} | null | undefined;
    if (!data || !Array.isArray(data.files)) {
        throw new Error("files/list: response has no files array");
    }
    return {files: data.files as UserFileData[], folders: Array.isArray(data.folders) ? data.folders as UserFolderData[] : []};
}

/**
 * ak-75br (BE ak-qupj): every folder of the user in one call (no files, no
 * thumbnails). Resolves null when this BE has no GET /folders yet (404, or
 * 405 while only POST /folders exists) so the caller can fall back to the
 * per-folder walk. Not cached: the Move dialog wants the current tree.
 */
export async function listAllFolders(): Promise<unknown | null> {
    try {
        const response = await queueRequest(() =>
            axios.get('folders', {cache: false} as Record<string, unknown>)
        );
        return response.data;
    } catch (e) {
        const status = (e as {response?: {status?: number}})?.response?.status;
        if (status === 404 || status === 405) return null;
        throw e;
    }
}

/**
 * ak-3s07: every file marked as a renewal (passport / driving licence /
 * insurance) with its expiry date. Resolves null when this BE has no
 * GET /files/renewals yet (404, or 405 because only DELETE /files/<id>
 * matches) so the page can hide the row. Not cached: one small call.
 */
export async function listRenewals(): Promise<unknown | null> {
    try {
        const response = await queueRequest(() =>
            axios.get('files/renewals', {cache: false} as Record<string, unknown>)
        );
        return response.data;
    } catch (e) {
        const status = (e as {response?: {status?: number}})?.response?.status;
        if (status === 404 || status === 405) return null;
        throw e;
    }
}

/** ak-3s07: marks a file as a renewal (kind + expiry date); both null clears it. */
export async function setFileRenewal(fileId: string, renewalKind: string | null, expiryDate: string | null): Promise<UserFileData> {
    const options = withRequestId(`api/files/${fileId}/renewal`, withCacheCleared());
    const response = await mutateVault(() => queueRequest(() =>
        axios.put(`files/${fileId}/renewal`, {renewal_kind: renewalKind, expiry_date: expiryDate}, options)
    ));
    return response.data.file;
}

export async function downloadVaultFile(fileId: string): Promise<Blob> {
    const response = await queueRequest(() =>
        axios.get(`files/${fileId}/download`, {
            responseType: 'blob',
            cache: false,
        } as Record<string, unknown>)
    );
    return response.data;
}

export async function viewVaultFile(fileId: string): Promise<Blob> {
    const response = await queueRequest(() =>
        axios.get(`files/${fileId}/view`, {
            responseType: 'blob',
            cache: false,
        } as Record<string, unknown>)
    );
    return response.data;
}

export async function deleteVaultFile(fileId: string): Promise<void> {
    const options = withRequestId(`api/files/${fileId}`, withCacheCleared());
    await mutateVault(() => queueRequest(() => axios.delete(`files/${fileId}`, options)));
}

export async function updateFileLabel(fileId: string, label: string): Promise<UserFileData> {
    const options = withRequestId(`api/files/${fileId}/label`, withCacheCleared());
    const response = await mutateVault(() => queueRequest(() =>
        axios.put(`files/${fileId}/label`, {label}, options)
    ));
    return response.data.file;
}

export async function moveFile(fileId: string, folderId: string | null): Promise<UserFileData> {
    const options = withRequestId(`api/files/${fileId}/move`, withCacheCleared());
    const response = await mutateVault(() => queueRequest(() =>
        axios.put(`files/${fileId}/move`, {folder_id: folderId}, options)
    ));
    return response.data.file;
}

export async function createFolder(name: string, parentFolderId?: string | null): Promise<UserFolderData> {
    const options = withRequestId('api/folders', withCacheCleared());
    const response = await mutateVault(() => queueRequest(() =>
        axios.post('folders', {name, parent_folder_id: parentFolderId || null}, options)
    ));
    return response.data.folder;
}

export async function renameFolder(folderId: string, name: string): Promise<UserFolderData> {
    const options = withRequestId(`api/folders/${folderId}`, withCacheCleared());
    const response = await mutateVault(() => queueRequest(() =>
        axios.put(`folders/${folderId}`, {name}, options)
    ));
    return response.data.folder;
}

export async function deleteFolder(folderId: string): Promise<void> {
    const options = withRequestId(`api/folders/${folderId}`, withCacheCleared());
    await mutateVault(() => queueRequest(() => axios.delete(`folders/${folderId}`, options)));
}

/* ───── ak-iqa6 (ak-kxdr companion FE): trash surface ───── */

/**
 * GET /files/trash — list soft-deleted files with `days_remaining`
 * counter (BE-computed, newest-trashed first). Returns the raw
 * {files, count} envelope so callers can surface the count in a
 * header pill without a second array traversal.
 */
export async function listTrash(clearCache = false): Promise<TrashListResponse> {
    const params: Record<string, unknown> = {};
    const id = TRASH_LIST_ID;
    if (clearCache) params.clearCacheEntry = true;
    const response = await queueRequest(() =>
        axios.get("files/trash", {id, params}),
    );
    return {
        files: Array.isArray(response.data?.files) ? response.data.files : [],
        count: typeof response.data?.count === "number" ? response.data.count : 0,
    };
}

/**
 * POST /files/trash/<fileId>/restore — clears `deleted_at` so the
 * file returns to the active grid. Idempotent per BE contract;
 * restoring an already-live file is a no-op 200.
 */
export async function restoreTrashedFile(fileId: string): Promise<UserFileData> {
    const options = withRequestId(`api/files/trash/${fileId}/restore`, withCacheCleared());
    const response = await mutateVault(() => queueRequest(() =>
        axios.post(`files/trash/${fileId}/restore`, {}, options),
    ));
    return response.data.file;
}

/**
 * DELETE /files/trash/<fileId> — §23 #5 destructive-gate HARD-delete
 * from the trash. Body MUST carry `{confirm_id: fileId}` where
 * `confirm_id` EXACTLY matches the URL id — BE 400s if the strings
 * differ. The caller (FE modal) must enforce this at the UX layer
 * too so stray automated flows can't fire the DELETE with an echo
 * value that doesn't match user intent.
 */
export async function hardDeleteTrashedFile(
    fileId: string,
    confirmId: string,
): Promise<void> {
    const options = withRequestId(`api/files/trash/${fileId}`, withCacheCleared());
    await mutateVault(() => queueRequest(() =>
        axios.delete(`files/trash/${fileId}`, {
            ...options,
            data: {confirm_id: confirmId},
        }),
    ));
}
