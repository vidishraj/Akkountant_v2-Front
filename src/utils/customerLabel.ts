// ak-8kb3 (cgxj F6/F10): how a customer reads in the invoice customer picker.
// The company is dropped when it only repeats the name ("Acme (Acme)"), and
// `full` is the whole text for a tooltip / accessible name when it's cut.
export interface CustomerLabel {
    name: string;
    company: string | null;
    full: string;
}

const norm = (s: string): string => s.trim().replace(/\s+/g, " ").toLowerCase();

export function customerLabel(c: {name?: string | null; company?: string | null}): CustomerLabel {
    const name = (c.name || "").trim() || "Customer";
    const rawCompany = (c.company || "").trim();
    const repeats = !rawCompany || norm(rawCompany) === norm(name)
        || norm(name).includes(norm(rawCompany)) || norm(rawCompany).includes(norm(name));
    const company = repeats ? null : rawCompany;
    return {name, company, full: company ? `${name} · ${company}` : name};
}
