// Checks for utils/customerList.ts (ak-38wg customer search). No test runner; run:
//   npx esbuild src/utils/customerList.check.ts --bundle --platform=node \
//     --format=esm --outfile=node_modules/.cache/customerList.check.mjs \
//     && node node_modules/.cache/customerList.check.mjs
// Synthetic customers only.
import {readFileSync} from "node:fs";
import type {Customer, FetchCustomersResponse} from "./interfaces";
import {CUSTOMER_FETCH_LIMIT, customerListView, fetchAllCustomerPages, matchesCustomerSearch, sortCustomers} from "./customerList.ts";

let failures = 0;
const check = (label: string, actual: unknown, expected: unknown): void => {
    if (JSON.stringify(actual) === JSON.stringify(expected)) {
        console.log(`ok   ${label}`);
        return;
    }
    failures += 1;
    console.log(`FAIL ${label}: got ${JSON.stringify(actual)}, want ${JSON.stringify(expected)}`);
};

const cust = (id: string, name: string, extra: Partial<Customer> = {}): Customer => ({
    id, name, email: `${id}@example.test`, address: "", totalEarnings: 0, projectCount: 0,
    createdAt: "2026-01-01", updatedAt: "2026-01-01", ...extra,
});

// 25 customers, so 3 pages of 10. Names run Cust 01..Cust 25; earnings rise with
// the number, except Zeta (the top earner) sits alphabetically last on page 3.
const many: Customer[] = Array.from({length: 24}, (_, i) => {
    const n = String(i + 1).padStart(2, "0");
    return cust(`c${n}`, `Cust ${n}`, {totalEarnings: (i + 1) * 100, lastInvoiceDate: `2026-01-${n}`});
});
many.push(cust("z", "Zeta Works", {company: "Acme Synthetic Ltd", totalEarnings: 99999, lastInvoiceDate: "2025-06-01"}));
const opts = {search: "", sortBy: "name" as const, order: "asc" as const, page: 1, perPage: 10};

// --- search across pages
const v1 = customerListView(many, {...opts, search: "zeta"});
check("search finds a customer that sits on page 3 unsearched", v1.rows.map((c) => c.id), ["z"]);
check("search: matched count is over all pages", v1.matched, 1);
check("search on company, case-insensitive", customerListView(many, {...opts, search: "  ACME "}).rows.map((c) => c.id), ["z"]);
check("search on email", matchesCustomerSearch(many[0], "c01@example"), true);
check("blank search matches all", customerListView(many, {...opts, search: "   "}).matched, 25);
check("no match → empty rows, one page", (({rows, matched, pageCount}) => ({rows, matched, pageCount}))(customerListView(many, {...opts, search: "nope"})), {rows: [], matched: 0, pageCount: 1});
const v2 = customerListView(many, {...opts, search: "cust 1"});
check("search 'cust 1' matches Cust 10-19 only", [v2.matched, v2.pageCount, v2.rows.length], [10, 1, 10]);
const v3 = customerListView(many, {...opts, search: "cust", page: 3});
check("search results page 3", [v3.matched, v3.pageCount, v3.rows.map((c) => c.id)], [24, 3, ["c21", "c22", "c23", "c24"]]);

// --- sort across pages (not just within the page)
check("earnings desc: page 1 starts with the top earner from page 3", customerListView(many, {...opts, sortBy: "earnings", order: "desc"}).rows.slice(0, 2).map((c) => c.id), ["z", "c24"]);
check("earnings asc: the top earner is last on the last page", customerListView(many, {...opts, sortBy: "earnings", order: "asc", page: 3}).rows.map((c) => c.id).at(-1), "z");
check("lastInvoice desc: newest first across all", customerListView(many, {...opts, sortBy: "lastInvoice", order: "desc"}).rows[0].id, "c24");
check("lastInvoice asc: oldest dated first", customerListView(many, {...opts, sortBy: "lastInvoice", order: "asc"}).rows[0].id, "z");
check("name desc: Zeta first", customerListView(many, {...opts, order: "desc"}).rows[0].id, "z");
check("sort then search: earnings desc of 'cust' starts at c24", customerListView(many, {...opts, search: "cust", sortBy: "earnings", order: "desc"}).rows[0].id, "c24");
const tie = [cust("b", "Same", {totalEarnings: 5}), cust("a", "Same", {totalEarnings: 5}), cust("c", "Alpha", {totalEarnings: 5})];
check("ties fall back to name then id (stable paging)", sortCustomers(tie, "earnings", "desc").map((c) => c.id), ["c", "a", "b"]);
check("sort does not mutate its input", (() => { const l = [...tie]; sortCustomers(l, "name", "asc"); return l.map((c) => c.id); })(), ["b", "a", "c"]);
check("missing lastInvoiceDate sorts as oldest", sortCustomers([cust("x", "X", {lastInvoiceDate: "2026-02-01"}), cust("y", "Y")], "lastInvoice", "asc").map((c) => c.id), ["y", "x"]);

// --- page clamp
check("page past the end clamps to the last page (e.g. after a delete)", customerListView(many, {...opts, page: 9}).page, 3);
check("page below 1 clamps to 1", customerListView(many, {...opts, page: 0}).page, 1);
check("empty list → page 1 of 1", (({page, pageCount}) => ({page, pageCount}))(customerListView([], opts)), {page: 1, pageCount: 1});

// --- fetching every page
const server = (rows: Customer[], cap = CUSTOMER_FETCH_LIMIT) => {
    const calls: Array<[number, number]> = [];
    const fetchPage = async (page: number, limit: number): Promise<FetchCustomersResponse> => {
        calls.push([page, limit]);
        const size = Math.min(limit, cap);
        return {customers: rows.slice((page - 1) * size, page * size), page, page_size: size, total_count: rows.length};
    };
    return {calls, fetchPage};
};
const big = Array.from({length: 230}, (_, i) => cust(`b${i}`, `B ${String(i).padStart(3, "0")}`));
await (async () => {
    const s = server(big);
    const got = await fetchAllCustomerPages(s.fetchPage);
    check("fetchAll: 230 customers over 3 calls at limit 100", [got.length, s.calls], [230, [[1, 100], [2, 100], [3, 100]]]);
    const s2 = server(big.slice(0, 200));
    check("fetchAll: exact multiple stops on total_count", [(await fetchAllCustomerPages(s2.fetchPage)).length, s2.calls.length], [200, 2]);
    const s3 = server([]);
    check("fetchAll: none → one call, empty", [(await fetchAllCustomerPages(s3.fetchPage)).length, s3.calls.length], [0, 1]);
    const s4 = server(big, 50);
    check("fetchAll: a BE that serves pages of 50 is still read to the end", [(await fetchAllCustomerPages(s4.fetchPage)).length, s4.calls.length], [230, 5]);
    const noTotal = async (page: number, limit: number): Promise<FetchCustomersResponse> => ({customers: big.slice((page - 1) * limit, page * limit), page, page_size: limit, total_count: undefined as unknown as number});
    check("fetchAll: no total_count → stops at the short page", (await fetchAllCustomerPages(noTotal)).length, 230);
    let n = 0;
    const liar = async (page: number): Promise<FetchCustomersResponse> => {
        n++;
        return {customers: Array.from({length: 100}, (_, i) => cust(`l${i}`, "L")), page, page_size: 100, total_count: 999999};
    };
    const got5 = await fetchAllCustomerPages(liar);
    check("fetchAll: repeated full pages are de-duplicated and stop at MAX_PAGES (200 calls)", [got5.length, n], [100, 200]);
    const stubborn = server(big);
    const stubbornFetch = async (page: number, limit: number): Promise<FetchCustomersResponse> => ({...(await stubborn.fetchPage(page, limit)), total_count: 5000});
    check("fetchAll: total_count above the rows served stops at the first empty page (4 calls)", [(await fetchAllCustomerPages(stubbornFetch)).length, stubborn.calls.length], [230, 4]);
    let threw = false;
    try { await fetchAllCustomerPages(async () => { throw new Error("boom"); }); } catch { threw = true; }
    check("fetchAll: a failed page rejects (the page shows its error toast)", threw, true);
})();

// --- wiring
const cm = readFileSync("src/components/CustomerManager/CustomerManager.tsx", "utf8");
check("CustomerManager loads all customers, not one BE page", /fetchAllCustomerPages\(\(page, limit\) => fetchCustomers\(page, limit\)\)/.test(cm) && !/fetchCustomers\(currentPage/.test(cm), true);
check("CustomerManager shows customerListView rows, paged on the client", /customerListView\(allCustomers, \{search: debouncedSearch, sortBy, order: sortOrder, page: currentPage, perPage: itemsPerPage\}\)/.test(cm) && /pageCustomers\.map\(/.test(cm), true);
check("create/edit/delete refetch the list", (cm.match(/await loadCustomers\(\);/g) ?? []).length >= 3, true);
check("sort or search change goes back to page 1", /setCurrentPage\(1\);\s*\}, \[debouncedSearch, sortBy, sortOrder\]\);/.test(cm), true);

if (failures > 0) {
    console.log(`\n${failures} customerList check(s) FAILED`);
    process.exit(1);
}
console.log("\nAll customerList checks passed");
