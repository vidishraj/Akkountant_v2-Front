/**
 * ak-n18d: a page's sub-view lives in the URL (?tab=, ?sub=, ?view=) so the
 * phone back button steps back through tabs and a reload keeps the place.
 * Only enum values go in the URL, never amounts, names or search text.
 */

/** The param's value when it is one of `allowed`, else `fallback` (unknown values fall back). */
export function readEnumParam<T extends string>(
    params: URLSearchParams,
    key: string,
    allowed: readonly T[],
    fallback: T,
): T {
    const raw = params.get(key);
    return raw !== null && (allowed as readonly string[]).includes(raw) ? (raw as T) : fallback;
}

/** A copy of `prev` with each key set, or removed when the value is null. Other params are kept. */
export function withParams(prev: URLSearchParams, changes: Record<string, string | null>): URLSearchParams {
    const next = new URLSearchParams(prev);
    for (const [key, value] of Object.entries(changes)) {
        if (value === null) next.delete(key);
        else next.set(key, value);
    }
    return next;
}

export type FreelanceTopTab = "dashboard" | "invoices" | "export" | "customers" | "settings";
export type FreelanceInvoiceSub = "create" | "manage" | "signer" | "docsigner";

export const FREELANCE_TOP_TABS: readonly FreelanceTopTab[] = ["dashboard", "invoices", "export", "customers", "settings"];
export const FREELANCE_INVOICE_SUBS: readonly FreelanceInvoiceSub[] = ["create", "manage", "signer", "docsigner"];

/**
 * Freelance's position from the URL (ak-zyli rules): an explicit valid ?tab=
 * wins; otherwise a valid ?sub= implies the Invoices tab; otherwise Dashboard.
 */
export function readFreelanceTabs(params: URLSearchParams): {top: FreelanceTopTab; sub: FreelanceInvoiceSub} {
    const sub = readEnumParam(params, "sub", FREELANCE_INVOICE_SUBS, "create");
    const rawTop = params.get("tab");
    if (rawTop !== null && (FREELANCE_TOP_TABS as readonly string[]).includes(rawTop)) {
        return {top: rawTop as FreelanceTopTab, sub};
    }
    if (params.get("sub") !== null && (FREELANCE_INVOICE_SUBS as readonly string[]).includes(params.get("sub")!)) {
        return {top: "invoices", sub};
    }
    return {top: "dashboard", sub};
}

/** The params for a Freelance position; ?sub= only on the Invoices tab. */
export function freelanceTabParams(
    prev: URLSearchParams,
    top: FreelanceTopTab,
    sub?: FreelanceInvoiceSub,
): URLSearchParams {
    const nextSub = top === "invoices" ? sub ?? readFreelanceTabs(prev).sub : null;
    return withParams(prev, {tab: top, sub: nextSub});
}
