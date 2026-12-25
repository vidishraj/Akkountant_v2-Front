// ak-woby (ak-yr1w H2): an account label carries its identifying mask
// ("HDFC Regalia Credit Card ••••3456"), and the row ellipsis cut exactly
// that ("••••345"). Split it so the mask can be a non-shrinking piece.

export interface AccountLabelParts {
    name: string;
    mask: string | null;
    tail: string;
}

// "••••3456", "•••• 3456", "xx3456", "XXXX3456", "****3456".
const MASK_RE = /(?<![\p{L}\p{N}])(?:•{2,}|[xX*]{2,})\s?\d{2,6}/u;

export function splitAccountLabel(label: string): AccountLabelParts {
    const m = MASK_RE.exec(label);
    if (!m) return {name: label, mask: null, tail: ""};
    return {
        name: label.slice(0, m.index).trimEnd(),
        mask: m[0],
        tail: label.slice(m.index + m[0].length).trimStart(),
    };
}
