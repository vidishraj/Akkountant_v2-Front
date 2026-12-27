// Checks for utils/vaultFiles.ts (ak-5tbv). No test runner:
//   npx esbuild src/utils/vaultFiles.check.ts --bundle --platform=node --format=esm \
//     --outfile=node_modules/.cache/vaultFiles.check.mjs && node node_modules/.cache/vaultFiles.check.mjs
import {readFileSync} from "node:fs";
import {
    clampMenuPosition,
    collectFolderTree,
    foldersToOptions,
    loadFolderOptions,
    hardDeleteConfirmed,
    partitionUploads,
    skippedSummary,
    uploadErrorText,
    VAULT_MAX_BYTES,
    vaultPreviewType,
} from "./vaultFiles.ts";

let failures = 0;
const check = (label: string, actual: unknown, expected: unknown): void => {
    if (JSON.stringify(actual) === JSON.stringify(expected)) {
        console.log(`ok   ${label}`);
        return;
    }
    failures += 1;
    console.log(`FAIL ${label}: got ${JSON.stringify(actual)}, want ${JSON.stringify(expected)}`);
};

(async () => {
    // Synthetic file names only.
    const picked = [
        {name: "a.pdf", size: 1000},
        {name: "B.JPG", size: 2000},
        {name: "big.pdf", size: VAULT_MAX_BYTES + 1},
        {name: "notes.docx", size: 10},
        {name: "noext", size: 10},
        {name: ".pdf", size: 10},
        {name: "edge.png", size: VAULT_MAX_BYTES},
    ];
    const {accepted, skipped} = partitionUploads(picked);
    check("accepted keeps allowed types under the cap (case-insensitive, cap inclusive)", accepted.map((f) => f.name), ["a.pdf", "B.JPG", "edge.png"]);
    check("skipped lists every dropped file with its reason", skipped, [
        {name: "big.pdf", reason: "size"},
        {name: "notes.docx", reason: "type"},
        {name: "noext", reason: "type"},
        {name: ".pdf", reason: "type"},
    ]);
    check("skipped summary", skippedSummary(skipped), "Skipped 4: 1 over 10 MB, 3 unsupported types.");
    check("skipped summary singular", skippedSummary([{name: "x", reason: "type"}]), "Skipped 1: 1 unsupported type.");
    check("nothing skipped → empty", skippedSummary([]), "");

    check("BE error text is kept", uploadErrorText({response: {data: {error: "File type .exe is not allowed"}}}), "File type .exe is not allowed");
    check("no BE text → fallback", [uploadErrorText(new Error("Network Error")), uploadErrorText({response: {data: {error: "  "}}}), uploadErrorText(null, "x")], ["Upload failed", "Upload failed", "x"]);

    // Menu 180x260 in a 360x640 phone viewport.
    check("fits → stays at the anchor", clampMenuPosition(40, 100, 180, 260, 360, 640), {left: 40, top: 100});
    check("near the right edge → flips left", clampMenuPosition(340, 100, 180, 260, 360, 640), {left: 160, top: 100});
    check("near the bottom → flips up", clampMenuPosition(40, 600, 180, 260, 360, 640), {left: 40, top: 340});
    check("flip would go off the left → clamped to margin", clampMenuPosition(100, 100, 180, 260, 360, 640).left >= 8, true);
    const huge = clampMenuPosition(200, 300, 500, 900, 360, 640);
    check("menu bigger than the viewport → pinned at the margin", huge, {left: 8, top: 8});
    for (const [x, y] of [[0, 0], [359, 639], [180, 320], [355, 5], [5, 635]]) {
        const p = clampMenuPosition(x, y, 180, 260, 360, 640);
        check(`anchor ${x},${y} stays inside`, p.left >= 8 && p.top >= 8 && p.left + 180 <= 352 && p.top + 260 <= 632, true);
    }

    check("hard delete: the word, any case/spacing", [hardDeleteConfirmed("delete"), hardDeleteConfirmed(" DELETE "), hardDeleteConfirmed("Delete")], [true, true, true]);
    check("hard delete: anything else is refused", [hardDeleteConfirmed(""), hardDeleteConfirmed("delet"), hardDeleteConfirmed("deleted"), hardDeleteConfirmed("yes")], [false, false, false, false]);

    const tree: Record<string, {id: string; name: string}[]> = {
        root: [{id: "f1", name: "Tax"}, {id: "f2", name: "Home"}],
        f1: [{id: "f11", name: "2025"}],
        f11: [{id: "f111", name: "Q1"}],
        f2: [],
        f111: [],
    };
    const seen: (string | null)[] = [];
    const opts = await collectFolderTree(async (p) => { seen.push(p); return tree[p ?? "root"] ?? []; });
    check("nested folders listed with paths, depth-first", opts, [
        {id: "f1", path: "Tax", depth: 0},
        {id: "f11", path: "Tax / 2025", depth: 1},
        {id: "f111", path: "Tax / 2025 / Q1", depth: 2},
        {id: "f2", path: "Home", depth: 0},
    ]);
    check("one listing per folder", seen, [null, "f1", "f11", "f111", "f2"]);
    let calls = 0;
    const capped = await collectFolderTree(async () => { calls++; return [{id: `x${calls}`, name: "Loop"}]; }, 5);
    check("call cap stops a runaway tree", [calls, capped.length], [5, 5]);

    // ak-75br (BE ak-qupj): one GET /folders, 404/405 falls back to the walk.
    const BODY = {
        folders: [
            {id: "f1", name: "Tax", parent_folder_id: null, path: "Tax", path_names: ["Tax"], depth: 0, created_at: "", updated_at: ""},
            {id: "f11", name: "2025", parent_folder_id: "f1", path: "Tax / 2025", path_names: ["Tax", "2025"], depth: 1, created_at: "", updated_at: ""},
            {id: "f111", name: "Q1", parent_folder_id: "f11", path: "Tax / 2025 / Q1", path_names: ["Tax", "2025", "Q1"], depth: 2, created_at: "", updated_at: ""},
            {id: "f2", name: "Home", parent_folder_id: null, path: "Home", path_names: ["Home"], depth: 0, created_at: "", updated_at: ""},
        ],
        count: 4,
    };
    const WANT = [
        {id: "f1", path: "Tax", depth: 0},
        {id: "f11", path: "Tax / 2025", depth: 1},
        {id: "f111", path: "Tax / 2025 / Q1", depth: 2},
        {id: "f2", path: "Home", depth: 0},
    ];
    check("folders: contract body maps in order to {id, path, depth}", foldersToOptions(BODY), WANT);
    check("folders: same options as the old walk of the same tree", foldersToOptions(BODY), opts);
    check("folders: empty list", foldersToOptions({folders: [], count: 0}), []);
    check("folders: no folders array -> null", [foldersToOptions(null), foldersToOptions({}), foldersToOptions("<html>"), foldersToOptions({folders: "x"})], [null, null, null, null]);
    check("folders: rows without an id skipped", foldersToOptions({folders: [null, {name: "x"}, {id: "", path: "y"}, {id: "a", path: "A", depth: 0}]}), [{id: "a", path: "A", depth: 0}]);
    check("folders: path falls back to path_names, then name", foldersToOptions({folders: [
        {id: "a", path_names: ["Tax", "a / b"], depth: 1},
        {id: "b", name: "Solo", depth: 0},
    ]}), [{id: "a", path: "Tax / a / b", depth: 1}, {id: "b", path: "Solo", depth: 0}]);
    check("folders: bad depth reads as 0", foldersToOptions({folders: [{id: "a", path: "A", depth: -1}, {id: "b", path: "B", depth: "2"}, {id: "c", path: "C", depth: 1.5}]})?.map((o) => o.depth), [0, 0, 0]);

    let walked = 0;
    const listChildren = async (p: string | null) => { walked++; return tree[p ?? "root"] ?? []; };
    check("load: GET /folders used, no walk", [await loadFolderOptions(async () => BODY, listChildren), walked], [WANT, 0]);
    walked = 0;
    check("load: route missing (null) -> old walk", [await loadFolderOptions(async () => null, listChildren), walked], [opts, 5]);
    walked = 0;
    check("load: 200 without a folders array -> old walk", [await loadFolderOptions(async () => "<html>", listChildren), walked], [opts, 5]);
    walked = 0;
    let threw = "";
    try { await loadFolderOptions(async () => { throw new Error("500"); }, listChildren); } catch (e) { threw = (e as Error).message; }
    check("load: other failures still throw, no walk", [threw, walked], ["500", 0]);

    const svcSrc = readFileSync("src/services/fileStorageService.ts", "utf8");
    const svcBody = svcSrc.slice(svcSrc.indexOf("export async function listAllFolders"), svcSrc.indexOf("export async function downloadVaultFile"));
    check("service: GET folders, uncached", /axios\.get\('folders', \{cache: false\}/.test(svcBody), true);
    check("service: 404 and 405 resolve null, others rethrow", /if \(status === 404 \|\| status === 405\) return null;\s*throw e;/.test(svcBody), true);
    const moveSrc = readFileSync("src/pages/Files/Files.tsx", "utf8");
    check("Files: Move dialog loads via loadFolderOptions(listAllFolders, walk)",
        moveSrc.includes("setAllFolders(await loadFolderOptions(listAllFolders, async (parentId) => (await listVaultFiles(parentId)).folders));")
        && !/collectFolderTree/.test(moveSrc), true);

    // ak-gowv X2: preview type comes from the extension, never the served type.
    check("preview: pdf -> application/pdf", vaultPreviewType({file_extension: "pdf", original_filename: "a.pdf"}), "application/pdf");
    check("preview: extension case and dot ignored", vaultPreviewType({file_extension: ".JPG", original_filename: "x"}), "image/jpeg");
    check("preview: falls back to the file name", vaultPreviewType({file_extension: "", original_filename: "scan.webp"}), "image/webp");
    check("preview: html gets none", vaultPreviewType({file_extension: "html", original_filename: "a.html"}), null);
    check("preview: svg gets none (script-capable)", vaultPreviewType({file_extension: "svg", original_filename: "a.svg"}), null);
    check("preview: zip gets none", vaultPreviewType({file_extension: "zip", original_filename: "a.zip"}), null);
    const filesSrc = readFileSync("src/pages/Files/Files.tsx", "utf8");
    check("preview: Files re-wraps the blob with the pinned type", /createObjectURL\(new Blob\(\[blob\], \{type: previewType\}\)\)/.test(filesSrc), true);
    check("preview: the iframe is chosen by the pinned type, not file_type", /vaultPreviewType\(previewFile\) === 'application\/pdf' \?\s*\(\s*<iframe/.test(filesSrc) && !/isImage\(previewFile\.file_type\)/.test(filesSrc), true);
    check("preview: prototype keys get none", vaultPreviewType({file_extension: "constructor", original_filename: ""}), null);

    if (failures > 0) {
        console.log(`\n${failures} vaultFiles check(s) FAILED`);
        process.exit(1);
    }
    console.log("\nAll vaultFiles checks passed");
})();
