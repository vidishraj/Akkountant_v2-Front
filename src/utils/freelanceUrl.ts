// Freelance ?tab= / ?sub= deep links (ak-zyli), read at mount and (ak-nzm7
// P2-3) again on every in-app navigation to /freelance, e.g. a tapped push
// notification while the page is already open (PushBridge navigates in place).

export type TopTabType = "dashboard" | "invoices" | "export" | "customers" | "settings";
export type InvoiceSubType = "create" | "manage" | "signer" | "docsigner";

export const TOP_TAB_KEYS: TopTabType[] = ["dashboard", "invoices", "export", "customers", "settings"];
export const INVOICE_SUB_KEYS: InvoiceSubType[] = ["create", "manage", "signer", "docsigner"];

export const isTopTab = (v: unknown): v is TopTabType =>
    typeof v === "string" && (TOP_TAB_KEYS as string[]).includes(v);
export const isInvoiceSub = (v: unknown): v is InvoiceSubType =>
    typeof v === "string" && (INVOICE_SUB_KEYS as string[]).includes(v);

/** Explicit `?tab=` wins; otherwise a `?sub=` implies `?tab=invoices`. */
export function freelanceStateFromSearch(search: string): {top: TopTabType; sub: InvoiceSubType} {
    const params = new URLSearchParams(search);
    const rawSub = params.get("sub");
    const sub = isInvoiceSub(rawSub) ? rawSub : "create";
    const rawTop = params.get("tab");
    if (isTopTab(rawTop)) return {top: rawTop, sub};
    if (isInvoiceSub(rawSub)) return {top: "invoices", sub};
    return {top: "dashboard", sub};
}
