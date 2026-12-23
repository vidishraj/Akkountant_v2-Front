// ak-zc6n (BE ak-4lb5): the "consult" SSE event — the agent asked another
// agent for data (ask_agent, read-only). Shown as an activity step on the
// reply: "Consulted Transactions · 4.2s", plus a muted note when the other
// agent didn't answer. No question/answer text is carried (the reply says
// what was learned), and ask_agent has no tool_exec, so the raw tool name is
// never shown. Each consult is its own step (two to the same agent = two).

/** One finished activity step on an assistant reply. */
export interface StepItem {
    label: string;
    /** Muted suffix (e.g. "timed out"); absent when the step succeeded. */
    note?: string;
    /** false → shown with a warning icon instead of a check. */
    ok: boolean;
}

/** A step is a legacy plain string (tool label) or a structured item. */
export type Step = string | StepItem;

export interface ConsultEvent {
    agent?: unknown;
    agent_label?: unknown;
    status?: unknown;
    duration_ms?: unknown;
}

const STATUS_NOTE: Record<string, string> = {
    no_answer: "no answer",
    error: "couldn't answer",
    timeout: "timed out",
    limit: "limit reached",
    no_time: "skipped (no time left)",
    // Review minor: BE STATUS_INVALID (the request to the other agent was rejected).
    invalid: "couldn't ask",
    // BE ak-4lb5 addendum: consulting switched off for this reply.
    unavailable: "unavailable",
    // ak-4xcu (BE ak-ajn2 S4 STATUS_NESTED): a consulted agent tried to
    // consult again; the depth guard refused, so nothing was asked.
    nested: "couldn't ask",
};

// ak-4xcu: writes that change only the assistants' saved facts (ak-ajn2 S5),
// never page data, so they don't make the page refetch.
const FACT_ONLY_MUTATIONS = new Set(["remember_fact", "forget_fact"]);

/** The mutations that changed page data (fact-only writes dropped). */
export function pageDataMutations(mutations: readonly string[]): string[] {
    return mutations.filter((m) => !FACT_ONLY_MUTATIONS.has(m));
}

const AGENT_FALLBACK: Record<string, string> = {
    freelance: "Freelance",
    transaction: "Transactions",
    investment: "Investment",
    // ak-8yzz: a domain chat that consulted the main Assistant (BE ak-ajn2 S4).
    main: "Assistant",
};

const text = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v.trim() : null);

/** "4.2s" (1 dp, ≥ 0.1s); null when missing or invalid. */
export function durationLabel(ms: unknown): string | null {
    if (typeof ms !== "number" || !Number.isFinite(ms) || ms < 0) return null;
    return `${Math.max(0.1, Math.round(ms / 100) / 10).toFixed(1)}s`;
}

/** The step for one consult event (BE ak-4lb5 shape; tolerant of gaps). */
export function consultStep(e: ConsultEvent): StepItem {
    const agent = text(e.agent);
    const name = text(e.agent_label) ?? (agent ? AGENT_FALLBACK[agent] ?? agent : "another assistant");
    const dur = durationLabel(e.duration_ms);
    const status = text(e.status) ?? "answered";
    const label = `Consulted ${name}${dur ? ` · ${dur}` : ""}`;
    if (status === "answered") return {label, ok: true};
    return {label, ok: false, note: STATUS_NOTE[status] ?? "didn't complete"};
}

/** Plain text of a step (for aria / masking). */
export function stepText(s: Step): string {
    if (typeof s === "string") return s;
    return s.note ? `${s.label} · ${s.note}` : s.label;
}
