import type {ConfirmPreview, ConfirmPreviewField, OutcomeStatus} from "../../services/agentService";

/**
 * ak-10f2: display formatting for the ak-2ye9 confirm preview. The BE sends
 * raw values (exactly what the write will store); everything here is
 * presentation only — nothing is recomputed.
 */

const MONEY_KEYS = new Set(["amount", "employee_amount", "employer_amount"]);

const inr = (n: number, maxDigits = 2): string =>
    `₹${n.toLocaleString("en-IN", {minimumFractionDigits: 2, maximumFractionDigits: maxDigits})}`;

export interface PreviewRow {
    key: string;
    label: string;
    value: string;
    /** Extra note under the value (computed NAV, unreadable date). */
    note?: string;
    warn?: boolean;
}

export function formatPreviewField(f: ConfirmPreviewField): PreviewRow {
    const v = f.value;
    let value: string;
    if (Array.isArray(v)) {
        value = v.join(", ");
    } else if (typeof v === "boolean") {
        value = v ? "Yes" : "No";
    } else if (typeof v === "number" && Number.isFinite(v)) {
        if (MONEY_KEYS.has(f.key)) value = inr(v);
        // NAV is stored unrounded (amount ÷ units); show up to 4 dp.
        else if (f.key === "nav") value = inr(v, 4);
        else if (f.key === "units") value = v.toLocaleString("en-IN", {maximumFractionDigits: 6});
        else value = String(v);
    } else {
        value = String(v ?? "");
    }

    const row: PreviewRow = {key: f.key, label: f.label, value};
    if (f.derived) {
        row.label = `${f.label} (computed)`;
        row.note = "Worked out as amount ÷ units — this is the price that will be stored.";
    }
    if (f.unparsed) {
        row.warn = true;
        row.note = "This date can't be read, so the save will be rejected. Ask the assistant to fix it.";
    }
    return row;
}

/** Verb for the confirm button + "You confirmed …" line. */
export function opVerb(preview: ConfirmPreview | undefined, destructive: boolean): string {
    switch (preview?.op) {
        case "insert":
            return "insert";
        case "delete":
        case "delete_all":
            return "delete";
        case "update":
            return "update";
        case "sync":
            return "sync";
        case "scan":
            return "scan";
        default:
            return destructive ? "delete" : "apply";
    }
}

export const OUTCOME_ICON: Record<OutcomeStatus, string> = {
    recorded: "ph-fill ph-check-circle",
    failed: "ph-fill ph-warning-circle",
    not_executed: "ph ph-prohibit",
    cancelled: "ph ph-prohibit",
};

/**
 * Note shown above a confirm card for the BE gate `reason`, or null.
 * - args_changed_since_confirm (ak-10f2): nothing applied, details changed.
 * - web_fetch_prior_in_turn: a write after a web fetch in the same turn.
 * - attachment_in_turn (ak-0uex): a write in a turn that carried an
 *   attachment; attachment text is untrusted, so every write asks first.
 */
export function confirmReasonNote(reason: string | undefined): {icon: string; text: string} | null {
    switch (reason) {
        case "args_changed_since_confirm":
            return {
                icon: "ph ph-arrows-clockwise",
                text: "The details changed since you confirmed, so nothing was applied. Review the new details.",
            };
        case "web_fetch_prior_in_turn":
            return {
                icon: "ph ph-globe",
                text: "This change follows a web lookup in this reply. Check the details before applying.",
            };
        case "attachment_in_turn":
            return {
                icon: "ph ph-paperclip",
                text: "This change comes from an attached file. Check the details before applying.",
            };
        default:
            return null;
    }
}
