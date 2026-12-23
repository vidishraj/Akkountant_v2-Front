// Freelance ?tab= / ?sub= deep links (ak-zyli), read at mount and (ak-nzm7
// P2-3) again on every in-app navigation to /freelance, e.g. a tapped push
// notification while the page is already open (PushBridge navigates in place).

import {readFreelanceTabs} from "./tabParams.ts";

export type TopTabType = "dashboard" | "invoices" | "export" | "customers" | "settings";
export type InvoiceSubType = "create" | "manage" | "signer" | "docsigner";

export const TOP_TAB_KEYS: TopTabType[] = ["dashboard", "invoices", "export", "customers", "settings"];
export const INVOICE_SUB_KEYS: InvoiceSubType[] = ["create", "manage", "signer", "docsigner"];

export const isTopTab = (v: unknown): v is TopTabType =>
    typeof v === "string" && (TOP_TAB_KEYS as string[]).includes(v);
export const isInvoiceSub = (v: unknown): v is InvoiceSubType =>
    typeof v === "string" && (INVOICE_SUB_KEYS as string[]).includes(v);

/** Explicit `?tab=` wins; otherwise a `?sub=` implies `?tab=invoices`.
 *  ak-n18d: the same parser the page uses (utils/tabParams readFreelanceTabs). */
export function freelanceStateFromSearch(search: string): {top: TopTabType; sub: InvoiceSubType} {
    return readFreelanceTabs(new URLSearchParams(search));
}
