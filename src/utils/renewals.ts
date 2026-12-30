// ak-3s07: Files vault Renewals (design Files.dc.html). A vault file can be
// marked as a passport / driving licence / insurance policy with an expiry
// date (BE: user_files.renewal_kind + expiry_date, PUT /files/<id>/renewal,
// GET /files/renewals). Pure helpers: parsing, day counts, card text.
//
// Dates are calendar dates ("YYYY-MM-DD", no time or zone). Days left are
// counted from the browser's local calendar date, so a document never reads
// "expires today" a day early or late around midnight UTC.

export type RenewalKind = "passport" | "driving_licence" | "insurance";

export interface RenewalKindMeta {
    kind: RenewalKind;
    name: string;
    icon: string;
}

/** Design order: Passport, Driving licence, Insurance policy. */
export const RENEWAL_KINDS: readonly RenewalKindMeta[] = [
    {kind: "passport", name: "Passport", icon: "ph-airplane-tilt"},
    {kind: "driving_licence", name: "Driving licence", icon: "ph-car-profile"},
    {kind: "insurance", name: "Insurance policy", icon: "ph-shield-check"},
];

const KINDS = new Set<string>(RENEWAL_KINDS.map((k) => k.kind));

export function isRenewalKind(v: unknown): v is RenewalKind {
    return typeof v === "string" && KINDS.has(v);
}

/** Within this many days an expiry reads as "soon" (warning tone). */
export const RENEWAL_SOON_DAYS = 90;

export interface RenewalItem {
    file_id: string;
    renewal_kind: RenewalKind;
    expiry_date: string | null;
    label: string | null;
    original_filename: string;
    file_extension: string;
    folder_id: string | null;
}

const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** Parses "YYYY-MM-DD" (years 2000–2100, a real calendar day) to [y, m, d]; null otherwise. */
export function parseExpiryDate(v: unknown): [number, number, number] | null {
    if (typeof v !== "string") return null;
    const m = ISO_DATE.exec(v.trim());
    if (!m) return null;
    const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
    if (y < 2000 || y > 2100 || mo < 1 || mo > 12 || d < 1) return null;
    const dt = new Date(Date.UTC(y, mo - 1, d));
    if (dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) return null;
    return [y, mo, d];
}

/**
 * GET /files/renewals → items; null when the body is not that shape. Rows
 * with no file id or an unknown kind are skipped; a malformed date reads as
 * not recorded.
 */
export function parseRenewals(data: unknown): RenewalItem[] | null {
    const rows = (data as {renewals?: unknown} | null | undefined)?.renewals;
    if (!Array.isArray(rows)) return null;
    const out: RenewalItem[] = [];
    for (const row of rows) {
        const r = row as Record<string, unknown> | null;
        if (!r || typeof r.file_id !== "string" || !r.file_id || !isRenewalKind(r.renewal_kind)) continue;
        out.push({
            file_id: r.file_id,
            renewal_kind: r.renewal_kind,
            expiry_date: parseExpiryDate(r.expiry_date) ? (r.expiry_date as string).trim() : null,
            label: typeof r.label === "string" && r.label ? r.label : null,
            original_filename: typeof r.original_filename === "string" ? r.original_filename : "",
            file_extension: typeof r.file_extension === "string" ? r.file_extension : "",
            folder_id: typeof r.folder_id === "string" && r.folder_id ? r.folder_id : null,
        });
    }
    return out;
}

/** Whole days from `today` (local calendar date) to the expiry date; null when unparseable. */
export function daysUntil(expiry: string | null | undefined, today: Date): number | null {
    const p = parseExpiryDate(expiry);
    if (!p) return null;
    const end = Date.UTC(p[0], p[1] - 1, p[2]);
    const start = Date.UTC(today.getFullYear(), today.getMonth(), today.getDate());
    return Math.round((end - start) / 86_400_000);
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "12 Mar 2027", or null when unparseable. */
export function expiryDateText(expiry: string | null | undefined): string | null {
    const p = parseExpiryDate(expiry);
    return p ? `${p[2]} ${MONTHS[p[1] - 1]} ${p[0]}` : null;
}

export type RenewalTone = "none" | "ok" | "soon" | "expired";

export interface RenewalStatus {
    text: string;
    tone: RenewalTone;
}

export const NOT_RECORDED = "Expiry date not recorded";

const plural = (n: number, w: string): string => `${n} ${w}${n === 1 ? "" : "s"}`;

/** The card's status line and tone for one expiry date. */
export function renewalStatus(expiry: string | null | undefined, today: Date): RenewalStatus {
    const days = daysUntil(expiry, today);
    const when = expiryDateText(expiry);
    if (days === null || when === null) return {text: NOT_RECORDED, tone: "none"};
    if (days < 0) return {text: `Expired ${when} · ${plural(-days, "day")} ago`, tone: "expired"};
    if (days === 0) return {text: `Expires today · ${when}`, tone: "soon"};
    return {text: `Expires ${when} · in ${plural(days, "day")}`, tone: days <= RENEWAL_SOON_DAYS ? "soon" : "ok"};
}

export interface RenewalCard extends RenewalKindMeta {
    /** The file this card is about (soonest dated, else the first undated); null when none is marked. */
    item: RenewalItem | null;
    /** Other files of the same kind. */
    more: number;
    status: RenewalStatus;
}

/**
 * One card per kind in design order. A kind with several files shows the
 * soonest dated one (expired first), else an undated one, plus "+N more".
 */
export function renewalCards(items: readonly RenewalItem[], today: Date): RenewalCard[] {
    return RENEWAL_KINDS.map((meta) => {
        const mine = items.filter((i) => i.renewal_kind === meta.kind);
        const dated = mine
            .filter((i) => daysUntil(i.expiry_date, today) !== null)
            .sort((a, b) => (daysUntil(a.expiry_date, today)! - daysUntil(b.expiry_date, today)!) || a.file_id.localeCompare(b.file_id));
        const item = dated[0] ?? mine[0] ?? null;
        return {
            ...meta,
            item,
            more: Math.max(0, mine.length - 1),
            status: renewalStatus(item?.expiry_date, today),
        };
    });
}

/** "YYYY-MM-DD" from a local Date (for the date input's min / default). */
export function localIsoDate(d: Date): string {
    const p = (n: number) => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/** Validation for the dialog: an error message, or null when the pair can be saved. */
export function renewalInputError(kind: string | null, expiry: string): string | null {
    const date = expiry.trim();
    if (!kind) return date ? "Pick the document type for this date." : "Pick the document type.";
    if (!isRenewalKind(kind)) return "Pick the document type.";
    if (date && !parseExpiryDate(date)) return "Enter a valid date between 2000 and 2100.";
    return null;
}
