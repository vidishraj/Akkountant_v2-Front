// ak-5aw4: ONE source for bank keys → display labels (Home activity feed,
// Transactions ledger chip + detail drawer, statement cards, BankIcon
// monogram). Keys are the exact, case-sensitive BE BankEnums values
// (ak-iu8i contract).

export interface BankLabel {
    /** Full name (Home activity feed, detail drawer, statement cards). */
    name: string;
    /** Compact label for the ledger's mono chip. */
    short: string;
}

export const BANK_LABELS: Record<string, BankLabel> = {
    // Existing ids
    HDFC_DEBIT: {name: "HDFC", short: "HDFC"},
    HDFC_REGALIA: {name: "HDFC Regalia", short: "Regalia"},
    Millenia_Credit: {name: "HDFC Millennia", short: "Millennia"},
    BOI: {name: "Bank of India", short: "BOI"},
    ICICI_AMAZON_PAY: {name: "ICICI Amazon Pay", short: "ICICI Pay"},
    YES_BANK_DEBIT: {name: "YES Bank", short: "Yes Bank"},
    YES_BANK_ACE: {name: "YES Bank Ace", short: "Yes Ace"},
    // ak-iu8i (new)
    AXIS: {name: "Axis Bank", short: "Axis"},
    KOTAK: {name: "Kotak Mahindra Bank", short: "Kotak"},
    SBI: {name: "State Bank of India", short: "SBI"},
    SBI_CARD: {name: "SBI Card", short: "SBI Card"},
    BOB: {name: "Bank of Baroda", short: "BoB"},
    PAYTM: {name: "Paytm Payments Bank", short: "Paytm"},
    // ak-p1lf (new): IDFC FIRST Bank savings.
    IDFC: {name: "IDFC FIRST Bank", short: "IDFC"},
};

export const KNOWN_BANK_KEYS: readonly string[] = Object.keys(BANK_LABELS);

/** Own-property lookup only (review MINOR: "constructor" must not resolve). */
function labelFor(key: string): BankLabel | undefined {
    return Object.prototype.hasOwnProperty.call(BANK_LABELS, key) ? BANK_LABELS[key] : undefined;
}

/** How unmapped senders were stamped before ak-iu8i. */
const UNRECOGNISED_KEYS = new Set(["UNKNOWN", "Unknown", "unknown"]);
export const UNRECOGNISED_BANK = "Unrecognised bank";

const BANK_ACRONYMS = new Set(["HDFC", "ICICI", "SBI", "BOI", "BOB", "YES", "IDFC", "AU", "RBL", "UPI", "NRE", "NRO", "PNB", "IDBI"]);

/** De-snake an unknown key, keeping bank acronyms upper-case. */
function fallbackName(key: string): string {
    return key
        .split(/[_\s]+/)
        .filter(Boolean)
        .map((w) => (BANK_ACRONYMS.has(w.toUpperCase()) ? w.toUpperCase() : w[0].toUpperCase() + w.slice(1).toLowerCase()))
        .join(" ");
}

export function bankName(key: string | null | undefined): string {
    if (!key) return "—";
    if (UNRECOGNISED_KEYS.has(key)) return UNRECOGNISED_BANK;
    return labelFor(key)?.name ?? fallbackName(key);
}

export function bankShortName(key: string | null | undefined): string {
    if (!key) return "—";
    if (UNRECOGNISED_KEYS.has(key)) return UNRECOGNISED_BANK;
    return labelFor(key)?.short ?? fallbackName(key);
}

/** 1–3 letter monogram for icon fallbacks: "SBI", "AX", "BoB"→"BOB". */
export function bankMonogram(key: string | null | undefined): string {
    if (!key || UNRECOGNISED_KEYS.has(key)) return "?";
    const short = bankShortName(key);
    const words = short.split(/\s+/).filter(Boolean);
    if (words.length === 1) {
        const w = words[0];
        return (BANK_ACRONYMS.has(w.toUpperCase()) ? w : w.slice(0, 2)).toUpperCase().slice(0, 3);
    }
    return words.map((w) => w[0]).join("").toUpperCase().slice(0, 3);
}

/**
 * ak-9i7a (contract ak-d06w): the statement categories the BE Statements list
 * returns. Any of them is a statement; other explicit categories (investment
 * confirmations, not_financial, …) belong to other views.
 */
export const STATEMENT_CATEGORIES: ReadonlySet<string> = new Set([
    "bank_statement",
    "brokerage_statement",
    "nps_statement",
    "epf_passbook",
]);

/** The FileDetails fields the Statements visibility rule reads. */
export interface StatementRecordLike {
    bank?: string | null;
    category?: string | null;
    statementCount?: number | null;
    items_extracted?: number | null;
}

/**
 * Statements view visibility (ak-5aw4). Decided by WHAT THE RECORD IS, not by
 * a bank-id list (review MAJOR: prod has rows stamped "UNKNOWN", pre-ak-iu8i,
 * and legacy ids like "HDFC", that carry real transactions):
 * 1. a statement category (STATEMENT_CATEGORIES) → shown, whatever the bank id.
 * 2. any OTHER explicit category (investment, not_financial, …) → hidden;
 *    those records belong to other views.
 * 3. no category → SHOWN (ak-9i7a: fail-visible). A record the classifier
 *    never labelled may be a real statement; hiding it silently loses it,
 *    showing it costs one extra card.
 */
// `_beBanks` is kept for API stability (callers pass the opted banks); since
// the fail-visible rule it no longer changes the result. The leading
// underscore exempts it from tsc's noUnusedParameters (TS6133).
// eslint-disable-next-line @typescript-eslint/no-unused-vars
export function isStatementRecord(rec: StatementRecordLike, _beBanks: readonly string[]): boolean {
    const category = rec.category ?? null;
    if (category && STATEMENT_CATEGORIES.has(category)) return true;
    return !category;
}
