// ak-86w4 (audit ak-fkqi F5/F10/F22): vault list shape guard + list-cache eviction.
//   npx esbuild src/services/vaultCache86w4.check.ts --bundle --platform=node --format=esm \
//     --outfile=/tmp/c.mjs && node /tmp/c.mjs
// The service imports the app's axios instance (Firebase config), so this
// checks the source; the behaviour is exercised in the headless harness
// (move a file, open the target folder: the file is there; a list 200
// without `files` shows the load error, not a crash).
import {readFileSync} from "node:fs";

let failures = 0;
const check = (label: string, actual: unknown, expected: unknown): void => {
    if (JSON.stringify(actual) === JSON.stringify(expected)) {
        console.log(`ok   ${label}`);
        return;
    }
    failures += 1;
    console.log(`FAIL ${label}: got ${JSON.stringify(actual)}, want ${JSON.stringify(expected)}`);
};

const src = readFileSync("src/services/fileStorageService.ts", "utf8");
const body = (name: string): string => {
    const at = src.indexOf(`export async function ${name}(`);
    if (at < 0) return "";
    const next = src.indexOf("\nexport ", at + 10);
    return src.slice(at, next < 0 ? undefined : next);
};

// Every vault mutation evicts the cached lists after it succeeds.
const MUTATIONS = ["uploadVaultFile", "deleteVaultFile", "updateFileLabel", "moveFile", "createFolder",
    "renameFolder", "deleteFolder", "restoreTrashedFile", "hardDeleteTrashedFile", "setFileRenewal"];
for (const m of MUTATIONS) check(`${m} runs through mutateVault`, /mutateVault\(\(\) => queueRequest\(/.test(body(m)), true);

// No other function in the service writes (a new mutation must be added above).
const writers = [...src.matchAll(/export async function (\w+)\([\s\S]*?(?=\nexport |$)/g)]
    .filter((m) => /axios\.(post|put|patch|delete)\(/.test(m[0]))
    .map((m) => m[1]);
check("the mutation list is complete", writers.sort(), [...MUTATIONS].sort());

// mutateVault evicts only after the request resolved (a failed call leaves the cache alone).
const mv = src.slice(src.indexOf("async function mutateVault"), src.indexOf("async function mutateVault") + 300);
check("eviction runs after the request", /const result = await run\(\);\s*await invalidateVaultLists\(\);/.test(mv), true);

// Every list id is registered for eviction; the trash id is registered up front.
check("folder list ids are recorded", /issuedListIds\.add\(id\)/.test(body("listVaultFiles")), true);
check("trash list id is registered", /new Set<string>\(\[TRASH_LIST_ID\]\)/.test(src) && /const id = TRASH_LIST_ID;/.test(body("listTrash")), true);

// Shape guard: a 200 without a files array throws (Files.tsx turns that into loadError).
check("list without a files array throws", /if \(!data \|\| !Array\.isArray\(data\.files\)\) \{\s*throw new Error/.test(body("listVaultFiles")), true);
check("raw response.data.files no longer returned", /files: response\.data\.files/.test(src), false);
const page = readFileSync("src/pages/Files/Files.tsx", "utf8");
check("Files: a thrown list load sets loadError", /catch \{\s*if \(folderId !== currentFolderIdRef\.current\) return;\s*setLoadError\(true\);/.test(page), true);

if (failures > 0) {
    console.log(`\n${failures} check(s) failed`);
    process.exit(1);
}
console.log("\nall vaultCache86w4 checks passed");
