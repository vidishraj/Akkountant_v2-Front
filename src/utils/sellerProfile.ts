// ak-mv9b: the seller profile (BE ak-oeb5) on the FE. Pure; covered by
// sellerProfile.check.ts. Values are the user's own details: never log
// them, and never hardcode real ones here or in checks.
//
// BE contract (agent/ak-oeb5 480e35c):
//   GET  /freelance/seller-profile → {profile: SellerProfile | null}
//   PUT  /freelance/seller-profile  partial; a key sent as null / "" clears
//        it; GSTIN/PAN/IFSC/SWIFT/account are format-checked and uppercased;
//        the GSTIN must contain the PAN; 400 {error} never echoes a value.
//   Once a profile exists, every invoice create/update gets its `from`
//   block from the profile and the reserved custom fields below stamped
//   from it; GET marks those fields reserved:true and they don't count
//   toward the 8-field cap.

import {parseTdsRate, TDS_SECTION_RE} from "./recordPayment";
import type {CustomField, InvoiceData} from "./interfaces.ts";

export interface SellerProfile {
    name: string | null;
    email: string | null;
    phone: string | null;
    address: string | null;
    gstin: string | null;
    pan: string | null;
    bankName: string | null;
    accountName: string | null;
    accountNumber: string | null;
    ifsc: string | null;
    swift: string | null;
    updatedAt?: string | null;
}

export type ProfileKey = Exclude<keyof SellerProfile, "updatedAt">;

interface FieldSpec {
    key: ProfileKey;
    label: string;
    max: number;
    /** Compared/stored uppercase without spaces, hyphens or dots (BE _norm). */
    id?: RegExp;
    idMessage?: string;
    multiline?: boolean;
    placeholder?: string;
    group: "you" | "tax" | "bank";
}

// Same limits and formats as BE sellerProfileService (_TEXT_FIELDS, _FORMATS).
export const PROFILE_FIELDS: readonly FieldSpec[] = [
    {key: "name", label: "Name", max: 255, group: "you"},
    {key: "email", label: "Email", max: 255, group: "you", placeholder: "you@example.com"},
    {key: "phone", label: "Phone", max: 50, group: "you"},
    {key: "address", label: "Address", max: 2000, group: "you", multiline: true},
    {key: "gstin", label: "GSTIN", max: 15, group: "tax", placeholder: "22AAAAA0000A1Z5",
        id: /^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/, idMessage: "GSTIN must be 15 characters like 22AAAAA0000A1Z5"},
    {key: "pan", label: "PAN", max: 10, group: "tax", placeholder: "AAAAA0000A",
        id: /^[A-Z]{5}\d{4}[A-Z]$/, idMessage: "PAN must be 10 characters like AAAAA0000A"},
    {key: "bankName", label: "Bank", max: 200, group: "bank"},
    {key: "accountName", label: "Account name", max: 200, group: "bank"},
    {key: "accountNumber", label: "Account number", max: 34, group: "bank",
        id: /^[A-Z0-9]{6,34}$/, idMessage: "Account number must be 6 to 34 letters or digits"},
    {key: "ifsc", label: "IFSC", max: 11, group: "bank", placeholder: "AAAA0000000",
        id: /^[A-Z]{4}0[A-Z0-9]{6}$/, idMessage: "IFSC must be 11 characters: 4 letters, a zero, then 6 letters or digits"},
    {key: "swift", label: "SWIFT / BIC", max: 11, group: "bank", placeholder: "AAAAINBB",
        id: /^[A-Z]{4}[A-Z]{2}[A-Z0-9]{2}([A-Z0-9]{3})?$/, idMessage: "SWIFT/BIC must be 8 or 11 characters"},
];

const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

/** How the BE compares/stores ids: uppercase, no spaces, hyphens or dots. */
export const normId = (v: string): string => v.replace(/[\s\-.]/g, "").toUpperCase();

export type ProfileDraft = Record<ProfileKey, string>;

export const emptyDraft = (): ProfileDraft =>
    Object.fromEntries(PROFILE_FIELDS.map((f) => [f.key, ""])) as ProfileDraft;

export function draftFromProfile(p: SellerProfile | null | undefined): ProfileDraft {
    const d = emptyDraft();
    if (!p) return d;
    for (const f of PROFILE_FIELDS) d[f.key] = p[f.key] ?? "";
    return d;
}

/** The value the BE would store for a draft field ("" → null). */
export function wireValue(key: ProfileKey, raw: string): string | null {
    const spec = PROFILE_FIELDS.find((f) => f.key === key);
    const v = raw.trim();
    if (!v) return null;
    return spec?.id ? normId(v) : v;
}

/** Field errors (key → message), mirroring the BE checks. Empty = valid. */
export function validateDraft(d: ProfileDraft): Partial<Record<ProfileKey, string>> {
    const errs: Partial<Record<ProfileKey, string>> = {};
    for (const f of PROFILE_FIELDS) {
        const v = wireValue(f.key, d[f.key]);
        if (v === null) continue;
        if (f.id && !f.id.test(v)) errs[f.key] = f.idMessage;
        else if (f.key === "email" && !EMAIL_RE.test(v)) errs[f.key] = "Email is not a valid address";
        else if (v.length > f.max) errs[f.key] = `${f.label} must be ${f.max} characters or less`;
    }
    if (!wireValue("name", d.name)) errs.name = "Name is required";
    const gstin = wireValue("gstin", d.gstin);
    const pan = wireValue("pan", d.pan);
    if (!errs.gstin && !errs.pan && gstin && pan && gstin.slice(2, 12) !== pan) {
        errs.gstin = "The GSTIN does not contain the PAN; check both";
    }
    return errs;
}

/**
 * PUT body: only the fields that changed versus the saved profile
 * (cleared → null). Empty object = nothing to save.
 */
export function profilePatch(saved: SellerProfile | null | undefined, d: ProfileDraft): Partial<Record<ProfileKey, string | null>> {
    const out: Partial<Record<ProfileKey, string | null>> = {};
    for (const f of PROFILE_FIELDS) {
        const next = wireValue(f.key, d[f.key]);
        const prev = saved?.[f.key] ?? null;
        if (next !== prev) out[f.key] = next;
    }
    return out;
}

/** Normalise a GET body to a profile or null (no profile yet). */
export function readProfile(body: unknown): SellerProfile | null {
    const p = (body as {profile?: unknown} | null | undefined)?.profile;
    if (!p || typeof p !== "object") return null;
    const o = p as Record<string, unknown>;
    const s = (k: string): string | null => (typeof o[k] === "string" && o[k] ? (o[k] as string) : null);
    return {
        name: s("name"), email: s("email"), phone: s("phone"), address: s("address"),
        gstin: s("gstin"), pan: s("pan"), bankName: s("bankName"), accountName: s("accountName"),
        accountNumber: s("accountNumber"), ifsc: s("ifsc"), swift: s("swift"),
        updatedAt: s("updatedAt"),
    };
}

// ── invoice side: reserved custom fields + the sender block ─────────────

/** Custom-field keys the server stamps from the profile (BE STAMPED_FIELDS order). */
export const RESERVED_FIELDS: readonly [ProfileKey, string][] = [
    ["gstin", "GSTIN"],
    ["pan", "PAN"],
    ["bankName", "Bank"],
    ["accountName", "Account name"],
    ["accountNumber", "Account no"],
    ["ifsc", "IFSC"],
    ["swift", "SWIFT"],
];
const RESERVED_LOWER = new Set(RESERVED_FIELDS.map(([, k]) => k.toLowerCase()));

/** BE is_reserved_key: case-insensitive, ignores surrounding spaces and a leading '*'. */
export function isReservedKey(key: unknown): boolean {
    return RESERVED_LOWER.has(String(key ?? "").trim().replace(/^\*/, "").trim().toLowerCase());
}

export const MAX_CUSTOM_FIELDS = 8;

/** Fields that count toward the 8 cap (the server doesn't count reserved ones). */
export const userCustomFieldCount = (fields: CustomField[] | undefined): number =>
    (fields || []).filter((f) => !f.reserved).length;

/** The rows the server would stamp from this profile (only filled values). */
export function stampedFields(profile: SellerProfile, hidden: Record<string, boolean> = {}): CustomField[] {
    const out: CustomField[] = [];
    for (const [col, key] of RESERVED_FIELDS) {
        const value = profile[col];
        if (value) out.push({key, value, hidden: !!hidden[key.toLowerCase()], reserved: true});
    }
    return out;
}

/**
 * Show an invoice the way the server will save it once a profile exists:
 * the sender block from the profile, and the reserved rows replaced by the
 * profile's stamped rows (keeping each row's hidden flag). The user's own
 * rows are kept as typed, even one named like a reserved key, so nothing
 * vanishes while typing; validateReservedCustomFields flags that instead.
 * No profile (null) or not loaded yet (undefined) → unchanged.
 */
export function applySellerProfile(data: InvoiceData, profile: SellerProfile | null | undefined): InvoiceData {
    if (!profile) return data;
    const fields = data.customFields || [];
    const hidden: Record<string, boolean> = {};
    for (const f of fields) {
        if (f.reserved) hidden[String(f.key).trim().replace(/^\*/, "").trim().toLowerCase()] = !!f.hidden || String(f.key).trim().startsWith("*");
    }
    const userRows = fields.filter((f) => !f.reserved);
    return {
        ...data,
        from: {
            name: profile.name || "",
            email: profile.email || "",
            address: profile.address || "",
            phone: profile.phone || "",
        },
        customFields: [...stampedFields(profile, hidden), ...userRows],
    };
}

/** Errors for user rows that collide with a stamped field (profile exists). */
export function validateReservedCustomFields(fields: CustomField[] | undefined, profile: SellerProfile | null | undefined): string[] {
    if (!profile) return [];
    const errs: string[] = [];
    (fields || []).forEach((f, i) => {
        if (!f.reserved && f.key && isReservedKey(f.key)) {
            errs.push(`Custom field ${i + 1}: "${f.key.trim()}" comes from your seller profile, so remove this field`);
        }
    });
    return errs;
}

/** Strip the FE-only `reserved` flag before sending (the server re-derives it). */
export function wireCustomFields(fields: CustomField[] | undefined): CustomField[] {
    return (fields || []).map(({key, value, hidden}) => ({key, value, hidden}));
}

// ── per-customer billing defaults ───────────────────────────────────────

/**
 * Customer form → defaultRate / defaultCurrency (BE apply_defaults):
 * a blank rate or currency clears it (null); the rate must be a
 * non-negative number below 100,000,000 and is kept to 2dp.
 */
export function customerDefaultsPayload(
    rateText: string,
    currency: string,
    allowed: readonly string[],
): {ok: true; value: {defaultRate: number | null; defaultCurrency: string | null}} | {ok: false; error: string} {
    const t = rateText.trim().replace(/,/g, "");
    let defaultRate: number | null = null;
    if (t) {
        const n = Number(t);
        if (!/^\d+(\.\d+)?$/.test(t) || !Number.isFinite(n)) return {ok: false, error: "Default rate must be a number (e.g. 1500 or 1500.50)"};
        if (n >= 100_000_000) return {ok: false, error: "Default rate is too large"};
        defaultRate = Math.round(n * 100) / 100;
    }
    const c = currency.trim().toUpperCase();
    if (c && !allowed.includes(c)) return {ok: false, error: `Default currency must be one of ${allowed.join(", ")}`};
    return {ok: true, value: {defaultRate, defaultCurrency: c || null}};
}

/** Text for the rate input from a stored default (null → ""). */
export const rateText = (rate: number | null | undefined): string =>
    typeof rate === "number" && Number.isFinite(rate) ? String(rate) : "";

/**
 * ak-kb2h (BE ak-q2f6): customer form → defaultTdsRate / defaultTdsSection.
 * Blank clears (null). The rate is a percent 0 < r < 100 (2dp); a section
 * needs a rate (it means nothing alone) and is up to 10 letters/digits.
 */
export function customerTdsDefaultsPayload(
    rateText: string,
    section: string,
): {ok: true; value: {defaultTdsRate: number | null; defaultTdsSection: string | null}} | {ok: false; error: string} {
    const t = (rateText || "").trim();
    const sec = (section || "").trim();
    if (!t) {
        if (sec) return {ok: false, error: "Add a default TDS rate for the section, or clear the section"};
        return {ok: true, value: {defaultTdsRate: null, defaultTdsSection: null}};
    }
    const r = parseTdsRate(t);
    if (!r.ok) return {ok: false, error: `Default ${r.error.charAt(0).toLowerCase()}${r.error.slice(1)}`};
    if (sec && !TDS_SECTION_RE.test(sec)) return {ok: false, error: "Default TDS section must be up to 10 letters or digits (e.g. 194J)"};
    return {ok: true, value: {defaultTdsRate: r.value, defaultTdsSection: sec ? sec.toUpperCase() : null}};
}

/** Review n2: the customer's TDS defaults for an UPDATE, only when they changed ({} otherwise). */
export function changedTdsDefaults(
    value: {defaultTdsRate: number | null; defaultTdsSection: string | null},
    original: {defaultTdsRate?: number | null; defaultTdsSection?: string | null},
): Partial<{defaultTdsRate: number | null; defaultTdsSection: string | null}> {
    const same = value.defaultTdsRate === (original.defaultTdsRate ?? null)
        && value.defaultTdsSection === (original.defaultTdsSection ?? null);
    return same ? {} : value;
}

/** ak-kb2h (q2f6 per-client TDS base): the form value ("taxable" unless "gross"). */
export function tdsBaseFormValue(v: unknown): "taxable" | "gross" {
    return typeof v === "string" && v.toLowerCase() === "gross" ? "gross" : "taxable";
}

/** {defaultTdsBase} for an UPDATE only when it changed ({} otherwise); unset on the customer reads as taxable. */
export function changedTdsBase(form: "taxable" | "gross", original: {defaultTdsBase?: string | null}): {defaultTdsBase?: "taxable" | "gross"} {
    return form === tdsBaseFormValue(original.defaultTdsBase) ? {} : {defaultTdsBase: form};
}
