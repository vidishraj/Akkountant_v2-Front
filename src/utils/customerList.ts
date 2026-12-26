// Customers page: search, sort and paging on the client.
// The BE customers list ignores ?search= and has no sort, so the page loads
// every customer once (single user, a small list) and does the rest here.
import type {Customer, FetchCustomersResponse} from "./interfaces";

export type CustomerSortBy = "name" | "earnings" | "lastInvoice";
export type SortOrder = "asc" | "desc";

/** The BE rejects limit > 100. */
export const CUSTOMER_FETCH_LIMIT = 100;
/** Stops a BE that keeps reporting more than it returns from looping forever. */
const MAX_PAGES = 200;

/** Every customer, paging through the BE until total_count is reached or a page comes back empty. */
export async function fetchAllCustomerPages(
    fetchPage: (page: number, limit: number) => Promise<FetchCustomersResponse>,
): Promise<Customer[]> {
    const all: Customer[] = [];
    const seen = new Set<string>();
    for (let page = 1; page <= MAX_PAGES; page++) {
        const res = await fetchPage(page, CUSTOMER_FETCH_LIMIT);
        const batch = res?.customers ?? [];
        for (const c of batch) {
            if (seen.has(c.id)) continue;
            seen.add(c.id);
            all.push(c);
        }
        // total_count drives it (a BE that serves smaller pages still gets
        // fully read); without one, a short page is the end.
        const total = Number(res?.total_count);
        if (batch.length === 0) break;
        if (Number.isFinite(total) ? all.length >= total : batch.length < CUSTOMER_FETCH_LIMIT) break;
    }
    return all;
}

/** Case-insensitive match on name, company or email; a blank term matches all. */
export function matchesCustomerSearch(c: Customer, term: string): boolean {
    const q = term.trim().toLocaleLowerCase();
    if (!q) return true;
    return [c.name, c.company, c.email].some((v) => typeof v === "string" && v.toLocaleLowerCase().includes(q));
}

/** A new sorted array; ties fall back to name, then id, so paging is stable. */
export function sortCustomers(list: readonly Customer[], sortBy: CustomerSortBy, order: SortOrder): Customer[] {
    const dir = order === "asc" ? 1 : -1;
    const byName = (a: Customer, b: Customer) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id);
    return [...list].sort((a, b) => {
        let d = 0;
        if (sortBy === "earnings") d = ((a.totalEarnings || 0) - (b.totalEarnings || 0)) * dir;
        else if (sortBy === "lastInvoice") d = (a.lastInvoiceDate || "").localeCompare(b.lastInvoiceDate || "") * dir;
        else return byName(a, b) * dir;
        return d || byName(a, b);
    });
}

export interface CustomerListView {
    rows: Customer[];
    /** Customers matching the search (all pages). */
    matched: number;
    pageCount: number;
    /** The requested page clamped to 1..pageCount (e.g. after a delete empties the last page). */
    page: number;
}

/** Filter all customers, sort them, and cut out one page. */
export function customerListView(
    all: readonly Customer[],
    opts: {search: string; sortBy: CustomerSortBy; order: SortOrder; page: number; perPage: number},
): CustomerListView {
    const matched = sortCustomers(all.filter((c) => matchesCustomerSearch(c, opts.search)), opts.sortBy, opts.order);
    const pageCount = Math.max(1, Math.ceil(matched.length / opts.perPage));
    const page = Math.min(Math.max(1, Math.floor(opts.page) || 1), pageCount);
    const start = (page - 1) * opts.perPage;
    return {rows: matched.slice(start, start + opts.perPage), matched: matched.length, pageCount, page};
}
