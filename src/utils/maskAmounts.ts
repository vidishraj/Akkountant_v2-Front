// ak-3qom: "Hide amounts" for free text (Wealth Digest lede / action and
// watch-item titles + details, assistant prompt memos). Replaces money
// amounts with a mask; leaves percentages, dates, years and small counts
// alone so the sentence still reads.
//
// Masked (each WITH its sign, which would reveal direction):
// 1. a currency marker + a number: ₹ Rs Rs. INR USD EUR GBP $ € £ ¥ C$ A$ US$,
//    any spacing, the sign before or after the marker, comma OR space
//    grouping, a bare decimal (".50"), a K/L/Cr/lakh/crore/mn/bn suffix and
//    an Indian "/-": "₹29,72,531.65", "Rs. 1.2L", "−₹450", "₹ 1 200",
//    "C$12.50", "Rs. 500/-", "₹.50";
// 1b. any number + "/-" with no marker: "paid 500/-", "1,500/-";
// 2. a number + a currency word: "1200 rupees", "5,000 USD", "45 INR";
// 3. any number with a size suffix, currency or not: "1.2L", "1.2 lakh",
//    "5 crore", "12.5K", "3 mn" (an unsigned purity K before gold / carat /
//    karat / kt, "18K gold", stays: ak-beju);
// 4. a comma-grouped number: "29,72,531.65", "-1,23,456.00", "1,200";
// 5. a bare number of 5+ digits: "spent 45000" (4-digit years stay).
// Never masked: "4.1%", "1,200%", "2026", "Oct 31", "12 holdings", "3x", and
// digits inside an identifier ("INV-00123", "HDFC0001234"), and (rule 5's
// whole digit runs only) a labelled reference or unit count ("Folio
// 12345678", "Ref No 123456", "Order ID 98765", "12345 units").
//
// Pure + deterministic; never logs. Input over MAX chars is truncated
// first, like maskAccountIds, so the work is bounded.

export const MONEY_MASK = "₹ ••••";
const MAX = 2000;

const SIGN = "[-−+]?";
// Start of a numeric token: not inside a word, number, path or identifier.
const NB = "(?<![\\w.,/₹$€£¥-])";
const SUFFIX_WORDS = "(?:crores?|lakhs?|cr|l|k|mn|bn)";
const SUFFIX = `(?:\\s?${SUFFIX_WORDS}\\b)?`;
const NOT_PCT = "(?![\\d,]|\\.\\d|\\s?%)";
const MARKERS = "(?:₹|\\bRs\\.?|\\bINR|\\bUSD|\\bEUR|\\bGBP|US\\$|\\bC\\$|\\bA\\$|\\$|€|£|¥)";
// After a marker: grouped with commas or single spaces, or plain, or ".50".
const CUR_NUM = "(?:\\d{1,3}(?:[ ,]\\d{2,3})+(?![\\d,])|\\d+)(?:\\.\\d+)?|\\.\\d+";
const NUM = "\\d[\\d,]*(?:\\.\\d+)?";
// Gold purities (karat), matched as the WHOLE number: the K must follow directly.
const PURITY = "(?:9|10|14|18|20|22|23|24)";

// ak-93a3 (3qom m2): a whole digit run (5+ digits, no comma, no decimal)
// that is a reference, not money: right after a folio / ref / UTR / RRN
// label, after "order / txn / transaction" + an id word ("order no", "txn
// id"), or a unit count ("12345 units", "units: 12345"). Only rule 5's
// whole-number form honours this. Anything comma-grouped or with decimals is
// money-shaped and still masks ("Txn 2,500.00", "order 12,500", "Transaction
// 3200.00"), as does a currency marker or word. Account numbers are NOT
// exempt, and neither is a bare "#" ("A/c #…", "Acct#…"): masking them is
// the safe side, and chat relies on this function alone.
const ID_LABEL = "(?:(?:folio|ref|reference|utr|rrn)\\.?(?:\\s?(?:no\\.?|number|id))?|(?:order|txn|transaction)\\s?(?:no\\.?|number|id))";
const NOT_ID_BEFORE = `(?<!\\b${ID_LABEL}\\s?[:#]?\\s?)(?<!\\bunits?\\s?:?\\s?)`;
const WHOLE_END = "(?![\\d,]|\\.\\d|\\s?%)";
const NOT_UNITS_AFTER = "(?!\\s?units?\\b)";

const RULES: RegExp[] = [
    // 1. currency marker + number (sign before or after the marker)
    new RegExp(`${SIGN}${MARKERS}\\s*${SIGN}\\s*(?:${CUR_NUM})${SUFFIX}(?:\\/-)?`, "gi"),
    // 1b. ak-93a3 (3qom m1): the Indian "/-" marks money even without a
    //     currency marker ("paid 500/-", "1,500/-"); mask the "/-" with it.
    new RegExp(`${NB}${SIGN}${NUM}\\/-`, "gi"),
    // 2. number + currency word
    new RegExp(`${NB}${SIGN}${NUM}\\s?(?:rupees?|rs\\.?|inr|usd|eur|gbp)\\b`, "gi"),
    // 3. number + size suffix (lakh / crore / mn / bn / L / Cr)
    new RegExp(`${NB}${SIGN}${NUM}\\s?(?:crores?|lakhs?|cr|l|mn|bn)\\b`, "gi"),
    // 3b. number + K, except a real gold purity — ak-beju: an unsigned
    //     9/10/14/18/20/22/23/24 + K followed by gold / carat / karat / kt
    //     ("18K gold", "22K karat"). Any sign, decimal, comma or other
    //     number ("-75K gold", "1.5K gold", "120K gold") is money and masked.
    new RegExp(`${NB}(?!${PURITY}\\s?k\\s*(?:gold|carats?|karats?|kt)\\b)${SIGN}${NUM}\\s?k\\b`, "gi"),
    // 4. comma-grouped number
    new RegExp(`${NB}${SIGN}\\d{1,3}(?:,\\d{2,3})+(?:\\.\\d+)?${NOT_PCT}`, "gi"),
    // 5. bare 5+ digit number. A whole digit run after a reference label or
    //    beside "units" is not money (ak-93a3); a decimal one always masks.
    new RegExp(`${NB}(?:${NOT_ID_BEFORE}${SIGN}\\d{5,}${WHOLE_END}${NOT_UNITS_AFTER}|${SIGN}\\d{5,}\\.\\d+${NOT_PCT})`, "gi"),
    // 6. fkqi F31: a plain money-shaped number, 3+ digits and exactly two
    //    decimals ("Total: 9999.50", "| 3200.00 |"). 3.14 or 12.5 stay.
    new RegExp(`${NB}${SIGN}\\d{3,}\\.\\d{2}${NOT_PCT}`, "gi"),
];

const MASK_RE = MONEY_MASK.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
// "€₹ ••••"-style leftovers and back-to-back masks collapse to one mask.
const COLLAPSE = new RegExp(`(?:${MARKERS}\\s*)?${MASK_RE}(?:\\s*${MASK_RE})*`, "g");

export function maskAmountsInText(text: string | null | undefined, maxLen: number = MAX): string {
    if (!text) return text ?? "";
    let out = text.length > maxLen ? `${text.slice(0, maxLen)}…` : text;
    for (const re of RULES) out = out.replace(re, MONEY_MASK);
    return out.replace(COLLAPSE, MONEY_MASK);
}

// ── ak-2n75: the same masking as character ranges ───────────────────────────
// For text whose characters are spread over several nodes (rendered markdown:
// "₹**4,500**" is "₹" + <strong>"4,500"</strong>), callers need WHERE the
// masks go, not a new string. Same RULES, same order, same collapse; a match
// is overwritten with "•" (what the mask leaves next to its neighbours), so
// later rules see what they see in maskAmountsInText. No truncation here.

const HOLD = "•";
const MARKER_TAIL = new RegExp(`(?:${MARKERS})\\s*$`);

/** [start, end) regions of `text` that maskAmountsInText replaces with one MONEY_MASK each. */
export function maskAmountRegions(text: string): [number, number][] {
    if (!text) return [];
    const hit = new Uint8Array(text.length);
    let work = text;
    for (const re of RULES) {
        work = work.replace(re, (m: string, ...rest: unknown[]) => {
            const off = rest[rest.length - 2] as number;
            hit.fill(1, off, off + m.length);
            return HOLD.repeat(m.length);
        });
    }
    const runs: [number, number][] = [];
    for (let i = 0; i < hit.length; i++) {
        if (!hit[i]) continue;
        let j = i;
        while (j < hit.length && hit[j]) j++;
        runs.push([i, j]);
        i = j;
    }
    // COLLAPSE: an optional marker (+ spaces) before a mask, and masks that
    // are only whitespace apart, become one mask.
    const out: [number, number][] = [];
    let prevEnd = 0;
    for (let k = 0; k < runs.length; k++) {
        let [start, end] = runs[k];
        const tail = MARKER_TAIL.exec(text.slice(prevEnd, start));
        if (tail) start = prevEnd + tail.index;
        while (k + 1 < runs.length && /^\s*$/.test(text.slice(end, runs[k + 1][0]))) end = runs[++k][1];
        out.push([start, end]);
        prevEnd = end;
    }
    return out;
}

/** maskAmountsInText built from maskAmountRegions (no truncation); the regions' reference form. */
export function maskByRegions(text: string): string {
    let out = "";
    let at = 0;
    for (const [s, e] of maskAmountRegions(text)) {
        out += text.slice(at, s) + MONEY_MASK;
        at = e;
    }
    return out + text.slice(at);
}
