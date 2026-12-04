// ak-az5r (FE for ak-7ahz / ak-8gfj): statements the mail run gave up on.
//
// BE facts this mirrors (akkountantV2_back, Personal):
// - After 3 identical failures a statement email gets status
//   'needs_attention' and is no longer retried automatically.
// - The reason code is ak-fc7z's error_message prefix
//   ("unlock_failed: …", "no_rows: …", "ingest_incomplete: …"), also kept in
//   extraction_summary._attempts.reason.
// - GET /statementAttention → {count, by_reason, items[], agedOut:{count, items[]}}.
//   agedOut = failed PDF rows outside the automatic retry window.
// - POST /retryStatementEmail {gmail_id} revives a needs_attention OR an
//   aged-out row: 200 {queued:true}; 409 ALREADY_QUEUED (still inside the
//   window); 409 NOT_NEEDS_ATTENTION; 404 unknown; 400 missing id.
// Pure; no fetching, no logging.

export type StatementReasonCode = "unlock_failed" | "no_rows" | "ingest_incomplete";

export const STATEMENT_REASON_LABEL: Record<StatementReasonCode, string> = {
    unlock_failed: "Password needed",
    no_rows: "No transactions found",
    ingest_incomplete: "Import incomplete",
};

const REASON_HINT: Record<StatementReasonCode, string> = {
    unlock_failed: "The PDF couldn't be opened with your saved password.",
    no_rows: "The PDF was read but had no transactions in it.",
    ingest_incomplete: "Part of the statement couldn't be imported.",
};

const isReasonCode = (v: unknown): v is StatementReasonCode =>
    v === "unlock_failed" || v === "no_rows" || v === "ingest_incomplete";

/** Reason code from a "code: text" message, tolerating a "Needs attention: " lead. */
export function reasonCodeFromText(text: string | null | undefined): StatementReasonCode | null {
    if (!text) return null;
    const m = /^(?:needs attention:\s*)?([a-z_]+):/i.exec(text.trim());
    const code = m ? m[1].toLowerCase() : null;
    return isReasonCode(code) ? code : null;
}

export interface StatementLike {
    status?: string;
    summary_text?: string;
    extraction_summary?: Record<string, unknown> | null;
    processing_type?: "pdf" | "text" | null;
}

/**
 * ak-vheo (BE ak-788j + ak-vheo): a failed TEXT statement email is not in the
 * automatic retry cycle, so it never reaches needs_attention / agedOut; the
 * Retry endpoint accepts it directly. Legacy rows (processing_type null)
 * stay ineligible: their type is unknown.
 */
export function isTextRetryable(rec: StatementLike): boolean {
    return rec.status === "failed" && rec.processing_type === "text";
}

/** The statement's reason code (counter first, then the message prefix). */
export function statementReasonCode(rec: StatementLike): StatementReasonCode | null {
    const attempts = rec.extraction_summary?._attempts as {reason?: unknown} | undefined;
    if (attempts && isReasonCode(attempts.reason)) return attempts.reason;
    return reasonCodeFromText(rec.summary_text);
}

/**
 * Human reason line for a failed / needs_attention statement, or null
 * (other statuses, or a failure without a known reason code; the card then
 * keeps showing the BE's summary text).
 */
export function statementReasonLine(rec: StatementLike, opts: {agedOut?: boolean} = {}): string | null {
    if (rec.status !== "failed" && rec.status !== "needs_attention") return null;
    const code = statementReasonCode(rec);
    if (!code) {
        // ak-vheo: a failed text email keeps the BE's reason text, plus the
        // truth about retries (there is no automatic one).
        if (isTextRetryable(rec)) {
            const why = (rec.summary_text || "").trim() || "Processing failed.";
            return `${why}${/[.!?]$/.test(why) ? "" : "."} Not retried automatically. Use Retry to try again.`;
        }
        return null;
    }
    const tail = rec.status === "needs_attention"
        ? "Stopped retrying after 3 tries."
        : opts.agedOut
            ? "Too old to be retried automatically."
            // ak-jd7i (review): failed TEXT emails are never retried
            // automatically (only PDFs are swept), so don't promise it.
            : isTextRetryable(rec)
                ? "Not retried automatically. Use Retry to try again."
                : "It will be retried on the next mail run.";
    return `${STATEMENT_REASON_LABEL[code]} · ${REASON_HINT[code]} ${tail}`;
}

/** Statement cards carry fileID "pe_<gmail_id>"; anything else isn't retryable. */
export function gmailIdFromFileId(fileID: string | null | undefined): string | null {
    if (!fileID || !fileID.startsWith("pe_")) return null;
    const id = fileID.slice(3);
    return id ? id : null;
}

// ── GET /statementAttention ────────────────────────────────────────────────

export interface StatementAttentionEntry {
    gmail_id: string;
    subject: string | null;
    sender: string | null;
    category: string | null;
    reason: string | null;
    attempts?: number;
    last_attempt_at: string | null;
    /** BE error_message ("code: text"); used only to recover the reason code. */
    message?: string | null;
}

export interface StatementAttention {
    count: number;
    byReason: Record<string, number>;
    items: StatementAttentionEntry[];
    agedOutCount: number;
    agedOut: StatementAttentionEntry[];
}

const asCount = (v: unknown): number => {
    const n = Number(v);
    return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
};

const asEntries = (v: unknown): StatementAttentionEntry[] =>
    Array.isArray(v)
        ? v.filter((e): e is StatementAttentionEntry =>
            !!e && typeof e === "object" && typeof (e as {gmail_id?: unknown}).gmail_id === "string")
        : [];

/** Normalise the BE payload; null for anything that isn't the contract shape. */
export function normalizeStatementAttention(raw: unknown): StatementAttention | null {
    if (!raw || typeof raw !== "object") return null;
    const r = raw as Record<string, unknown>;
    if (!("count" in r)) return null;
    const byReason: Record<string, number> = {};
    if (r.by_reason && typeof r.by_reason === "object") {
        for (const [k, v] of Object.entries(r.by_reason as Record<string, unknown>)) {
            const n = asCount(v);
            if (n > 0) byReason[k] = n;
        }
    }
    const aged = (r.agedOut && typeof r.agedOut === "object" ? r.agedOut : {}) as Record<string, unknown>;
    return {
        count: asCount(r.count),
        byReason,
        items: asEntries(r.items),
        agedOutCount: asCount(aged.count),
        agedOut: asEntries(aged.items),
    };
}

/** gmail ids the Retry endpoint accepts (needs_attention + aged out). */
export function retryableGmailIds(a: StatementAttention | null): Set<string> {
    const out = new Set<string>();
    if (!a) return out;
    a.items.forEach((i) => out.add(i.gmail_id));
    a.agedOut.forEach((i) => out.add(i.gmail_id));
    return out;
}

const plural = (n: number, one: string, many: string) => (n === 1 ? one : many);

/** "2 need a password · 1 no transactions found" (largest group first). */
export function attentionReasonSummary(byReason: Record<string, number>): string {
    const phrase = (code: string, n: number): string => {
        switch (code) {
            case "unlock_failed":
                return `${n} ${plural(n, "needs", "need")} a password`;
            case "no_rows":
                return `${n} with no transactions found`;
            case "ingest_incomplete":
                return `${n} ${plural(n, "import", "imports")} incomplete`;
            default:
                return `${n} other`;
        }
    };
    return Object.entries(byReason)
        .filter(([, n]) => n > 0)
        .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
        .map(([code, n]) => phrase(code, n))
        .join(" · ");
}

/** Line for statements the automatic retry no longer picks up. */
export function agedOutLine(n: number): string {
    return n === 1
        ? "+ 1 older failed statement (no longer retried)"
        : `+ ${n} older failed statements (no longer retried)`;
}

// ── POST /retryStatementEmail ──────────────────────────────────────────────

export interface RetryOutcome {
    tone: "success" | "info" | "error";
    message: string;
    /** The row's state changed or is already queued: refresh the lists. */
    refresh: boolean;
}

export function retryOutcome(status: number | undefined, body: unknown): RetryOutcome {
    const code = body && typeof body === "object" ? (body as {error_code?: unknown}).error_code : undefined;
    if (status === 200) {
        return {tone: "success", message: "Queued. It will be retried on the next mail run.", refresh: true};
    }
    if (status === 409 && code === "ALREADY_QUEUED") {
        return {tone: "info", message: "Already queued for automatic retry.", refresh: true};
    }
    if (status === 409) {
        return {tone: "info", message: "This statement no longer needs attention.", refresh: true};
    }
    if (status === 404) {
        return {tone: "error", message: "That statement wasn't found. It may have been deleted.", refresh: true};
    }
    return {tone: "error", message: "Couldn't queue the retry. Please try again.", refresh: false};
}
