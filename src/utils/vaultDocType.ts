// ak-aukp: per-document type for vault cards (design: Files.dc.html — card
// title = label, meta "<Doc type> · <size>", a per-type glyph, and a
// "Label as <type>?" suggestion when the file has no label). Pure.

export interface VaultDocType {
    /** Human doc type, e.g. "Aadhaar", "PAN card", "Driving licence". */
    name: string;
    /** Phosphor glyph (without the `ph ` prefix). */
    glyph: string;
    /** Suggested label when the file has none (null = don't suggest). */
    suggest: string | null;
}

interface Input {
    original_filename?: string | null;
    label?: string | null;
    file_extension?: string | null;
}

const RULES: {test: RegExp; type: VaultDocType}[] = [
    {test: /\baadh?aa?r\b/, type: {name: "Aadhaar", glyph: "ph-identification-card", suggest: "Aadhaar"}},
    {test: /\bpan\b|pan[\s_-]?card/, type: {name: "PAN card", glyph: "ph-identification-badge", suggest: "PAN"}},
    {test: /passport[\s_-]?size|\bphoto\b|\bselfie\b/, type: {name: "Photo", glyph: "ph-user-square", suggest: null}},
    {test: /passport/, type: {name: "Passport", glyph: "ph-airplane-tilt", suggest: "Passport"}},
    {test: /driving|licen[sc]e|\bdl\b/, type: {name: "Driving licence", glyph: "ph-car-profile", suggest: "Driving License"}},
    {test: /\bvoter\b/, type: {name: "Voter ID", glyph: "ph-identification-card", suggest: "Voter ID"}},
    {test: /insur|policy|mediclaim/, type: {name: "Insurance policy", glyph: "ph-shield-check", suggest: null}},
    {test: /\bitr\b|form[\s_-]?16|26as|\btds\b|\btax\b/, type: {name: "Tax document", glyph: "ph-receipt", suggest: null}},
    {test: /rent|lease|deed|sale[\s_-]?agreement|khata/, type: {name: "Property document", glyph: "ph-house-line", suggest: null}},
];

function byExtension(ext: string): VaultDocType {
    const e = ext.toLowerCase();
    if (e === "zip") return {name: "Archive", glyph: "ph-file-zip", suggest: null};
    if (e === "pdf") return {name: "PDF", glyph: "ph-file-pdf", suggest: null};
    if (["jpg", "jpeg", "png", "gif", "bmp", "webp"].includes(e)) return {name: "Image", glyph: "ph-image", suggest: null};
    return {name: "Document", glyph: "ph-file", suggest: null};
}

export function vaultDocType(f: Input): VaultDocType {
    const needle = `${f.original_filename || ""} ${f.label || ""}`.toLowerCase();
    for (const r of RULES) if (r.test.test(needle)) return r.type;
    const ext = (f.file_extension || (f.original_filename || "").split(".").pop() || "").toString();
    const t = byExtension(ext);
    // Zip "tax" bundles etc. are caught above; a plain zip is an archive.
    return t;
}

/** "Label as X?" only when the file has no label and the type is confident. */
export function labelSuggestion(f: Input): string | null {
    if ((f.label || "").trim()) return null;
    return vaultDocType(f).suggest;
}

/** Card title: the label when there is one, else the filename. */
export function vaultCardTitle(f: Input, namesHidden: boolean): string {
    const label = (f.label || "").trim();
    if (label) return label;
    if (namesHidden) return vaultDocType(f).name;
    return f.original_filename || "Untitled";
}
