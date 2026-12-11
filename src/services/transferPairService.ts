import axios from './AxiosConfig.tsx';
import {queueRequest} from './AxiosQueueManager.tsx';

/**
 * ak-bgbh: client for the ak-2oln transfer-pair review API (backend2
 * contract, 2026-12-11 08:52Z, copied onto bead ak-2oln).
 *
 *   GET  /transferPairs/pending?limit&offset
 *        → {total, counts, items[{id, status, kind, tier, evidence, dayGap,
 *           createdAt, debit{referenceID, bank, date, amount, details},
 *           credit{…}}]}
 *   POST /transferPairs/<id>/confirm → linked + transferGroupId
 *        (409 NOT_PENDING | LEG_ALREADY_PAIRED | LEG_CHANGED)
 *   POST /transferPairs/<id>/reject  → rejected
 *   POST /transferPairs/<id>/unlink  → rejected   (409 NOT_LINKED)
 *   POST /transferPairs/manual {debitRef, creditRef} → 201
 *        (400 INVALID_PAIR, 409 LEG_ALREADY_PAIRED | LEG_PENDING_REVIEW)
 *   Errors: {error, error_code}
 *
 * Every call is uncached: review state changes under the user.
 */

export interface TransferLeg {
    referenceID: string;
    bank: string;
    date: string;
    /** Ledger amount (gt utils/txnDirection: > 0 money out, < 0 money in). */
    amount: number | string;
    details: string;
}

export type TransferPairStatus = "suggested" | "linked" | "rejected";

export interface TransferPair {
    id: number;
    status: TransferPairStatus | string;
    kind: string | null;
    /** Confidence band (number). Shown as "Tier N". */
    tier: number | null;
    evidence: unknown;
    dayGap: number | null;
    createdAt: string | null;
    debit: TransferLeg;
    credit: TransferLeg;
}

export interface PendingTransferPairs {
    total: number;
    /** Progress counts by status (e.g. {suggested, linked, rejected}). */
    counts: Record<string, number>;
    items: TransferPair[];
}

// Error helpers are pure (utils/transferPairs, covered by its .check.ts);
// re-exported here for the components.
export {
    TRANSFER_ERROR_TEXT,
    TRANSFER_RELOAD_CODES,
    transferErrorCode,
    transferErrorStatus,
    transferErrorText,
    type TransferPairErrorCode,
} from "../utils/transferPairs.ts";
import {transferErrorCode} from "../utils/transferPairs.ts";

function asNumber(v: unknown): number {
    const n = Number(v);
    return Number.isFinite(n) ? n : 0;
}

export async function fetchPendingTransferPairs(limit = 50, offset = 0): Promise<PendingTransferPairs> {
    const res = await queueRequest(() =>
        axios.get('/transferPairs/pending', {params: {limit, offset}, cache: false}),
    );
    const body = (res?.data ?? {}) as Partial<PendingTransferPairs>;
    const counts: Record<string, number> = {};
    if (body.counts && typeof body.counts === "object") {
        for (const [k, v] of Object.entries(body.counts)) counts[k] = asNumber(v);
    }
    return {
        total: asNumber(body.total),
        counts,
        items: Array.isArray(body.items) ? body.items : [],
    };
}

export async function confirmTransferPair(id: number): Promise<{status: string; transferGroupId?: string | number}> {
    const res = await queueRequest(() => axios.post(`/transferPairs/${id}/confirm`, {}, {cache: false}));
    return res.data;
}

export async function rejectTransferPair(id: number): Promise<{status: string}> {
    const res = await queueRequest(() => axios.post(`/transferPairs/${id}/reject`, {}, {cache: false}));
    return res.data;
}

export async function unlinkTransferPair(id: number): Promise<{status: string}> {
    const res = await queueRequest(() => axios.post(`/transferPairs/${id}/unlink`, {}, {cache: false}));
    return res.data;
}

export async function linkTransferManually(debitRef: string, creditRef: string): Promise<unknown> {
    const res = await queueRequest(() =>
        axios.post('/transferPairs/manual', {debitRef, creditRef}, {cache: false}),
    );
    return res.data;
}

// ── ak-2oln follow-up (backend2 answers, on the bead) ───────────────────────

/** One link touching a transaction (GET /transferPairs/byRef/<ref>). */
export interface TransferLinkForRef {
    id: number;
    status: TransferPairStatus | string;
    role: "debit" | "credit" | string;
    counterpartyRef: string;
    counterpartyBank: string;
    kind: string | null;
    tier: number | null;
    evidence: unknown;
    /** Only when linked, else null. */
    transferGroupId: string | number | null;
}

/**
 * Links for one ledger row, sorted linked → suggested → rejected (normally
 * at most one non-rejected). [] when the row is unknown (404) so the drawer
 * simply shows no transfer section.
 */
export async function fetchTransferLinksForRef(referenceID: string): Promise<TransferLinkForRef[]> {
    try {
        const res = await queueRequest(() =>
            axios.get(`/transferPairs/byRef/${encodeURIComponent(referenceID)}`, {cache: false}),
        );
        const items = (res?.data as {items?: unknown})?.items;
        return Array.isArray(items) ? (items as TransferLinkForRef[]) : [];
    } catch (e) {
        // Unknown ref (NOT_FOUND) → no links. A missing route (404, no
        // code) or any other failure is surfaced by the caller.
        if (transferErrorCode(e) === "NOT_FOUND") return [];
        throw e;
    }
}

/** A possible other leg for a manual link, pre-oriented by the BE. */
export interface TransferCandidate extends TransferLeg {
    dayGap: number | null;
    debitRef: string;
    creditRef: string;
}

/**
 * Opposite-sign, other-instrument, same-amount rows within ±days that
 * aren't already paired or under review (card debits never qualify).
 */
export async function fetchTransferCandidates(referenceID: string, days = 7): Promise<TransferCandidate[]> {
    const res = await queueRequest(() =>
        axios.get('/transferPairs/candidates', {params: {ref: referenceID, days}, cache: false}),
    );
    const items = (res?.data as {items?: unknown})?.items;
    return Array.isArray(items) ? (items as TransferCandidate[]) : [];
}
