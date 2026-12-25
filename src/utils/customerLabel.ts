// ak-8kb3 (cgxj F6/F10): how a customer reads in the invoice customer picker.
// The company is dropped when the name already says it ("Acme (Acme)"), and
// `full` is the whole text for a tooltip / accessible name when it's cut.
export interface CustomerLabel {
    name: string;
    company: string | null;
    full: string;
}

const norm = (s: string): string => s.trim().replace(/\s+/g, " ").toLowerCase();
const escapeRe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** `whole` contains `part` as whole words (not inside a longer word). */
const hasWholeWords = (whole: string, part: string): boolean =>
    new RegExp(`(?<![\\p{L}\\p{N}])${escapeRe(part)}(?![\\p{L}\\p{N}])`, "u").test(whole);

export function customerLabel(c: {name?: string | null; company?: string | null}): CustomerLabel {
    const name = (c.name || "").trim() || "Customer";
    const rawCompany = (c.company || "").trim();
    // ak-8kb3 m2: drop only on equality, or when the NAME already carries the
    // company as whole words ("Acme Ltd (Berlin)" / "Acme Ltd"). A company that
    // merely contains the name ("Jo" / "Jo Studios") is new information: keep it.
    const repeats = !rawCompany || norm(rawCompany) === norm(name)
        || hasWholeWords(norm(name), norm(rawCompany));
    const company = repeats ? null : rawCompany;
    return {name, company, full: company ? `${name} · ${company}` : name};
}
