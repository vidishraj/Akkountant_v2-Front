// ak-woby (ak-yr1w M1): MF / NPS scheme names put what tells near-duplicates
// apart (plan / option / tier) at the END ("… Fund - Direct Plan - Growth"),
// and a 2-line clamp cut exactly that. Split the name so the plan gets its
// own line. Display only; the full name stays in the title / details.

export interface SchemeNameParts {
    base: string;
    plan: string | null;
}

export function splitSchemeName(name: string | null | undefined): SchemeNameParts {
    const full = (name ?? "").trim();
    if (!full) return {base: "", plan: null};
    const dash = full.indexOf(" - ");
    if (dash > 0 && dash < full.length - 3) {
        return {base: full.slice(0, dash).trim(), plan: full.slice(dash + 3).trim() || null};
    }
    // "SBI Small Cap Fund Direct Growth": split before the plan word.
    const m = /\s(Direct|Regular)\b/i.exec(full);
    if (m && m.index > 0) {
        return {base: full.slice(0, m.index).trim(), plan: full.slice(m.index + 1).trim()};
    }
    return {base: full, plan: null};
}

/**
 * ak-woby (ak-yr1w S2): the stock panel caption, "Company · Industry".
 * The BE sends companyName "Unknown" when NSE has no info; that, an empty
 * name, or one equal to the symbol already shown in the title is dropped.
 */
export function stockCaption(
    companyName: string | null | undefined,
    industry: string | null | undefined,
    title: string | null | undefined,
): string {
    const name = (companyName ?? "").trim();
    const ind = (industry ?? "").trim();
    const showName = name && name.toLowerCase() !== "unknown" && name.toLowerCase() !== (title ?? "").trim().toLowerCase();
    return [showName ? name : "", ind && ind.toLowerCase() !== "unknown" ? ind : ""].filter(Boolean).join(" · ");
}
