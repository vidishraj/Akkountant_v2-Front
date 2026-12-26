import {formatCurrency, isMoneyMasked} from "../WealthDigest/formatters.ts";
import type {KiteAlert, KiteGtt} from "../../utils/interfaces.ts";

/**
 * Rupee amount for the Stocks rail. ak-mfse: the sign goes before the rupee
 * ("−₹1,200.00", as signedMoney does), and Hide amounts hides the sign too.
 */
export const inr = (v: number | null | undefined): string => {
    if (v === null || v === undefined || !Number.isFinite(v)) return "—";
    const sign = v < 0 && !isMoneyMasked() ? "−" : "";
    return `${sign}₹${formatCurrency(Math.abs(v))}`;
};

const plainNumber = (v: number): string => {
    const sign = v < 0 ? "−" : "";
    return `${sign}${Math.abs(v).toLocaleString("en-IN", {maximumFractionDigits: 2})}`;
};

/**
 * ak-mfse: a price alert's threshold in the unit of what it watches. Only
 * price attributes (LastTradedPrice, OpenPrice, …) are rupees; a percentage
 * attribute gets "%", and volume / quantity / open interest is a plain count.
 */
export function alertThreshold(a: Pick<KiteAlert, "lhs_attribute" | "rhs_constant" | "rhs_tradingsymbol">): string {
    if (typeof a.rhs_constant !== "number" || !Number.isFinite(a.rhs_constant)) return a.rhs_tradingsymbol || "—";
    const attr = a.lhs_attribute ?? "";
    const v = a.rhs_constant;
    if (/percent|pct/i.test(attr)) return `${plainNumber(v)}%`;
    if (/price/i.test(attr)) return inr(v);
    return plainNumber(v);
}

/** ak-mfse: a stable list key without the array index. */
export function gttKey(g: KiteGtt): string {
    if (g.id !== undefined && g.id !== null) return `gtt-${g.id}`;
    const vals = (g.condition?.trigger_values ?? []).join(",");
    return `gtt-${g.condition?.exchange ?? ""}:${g.condition?.tradingsymbol ?? ""}:${g.orders?.[0]?.transaction_type ?? ""}:${vals}`;
}

/** ak-mfse: a stable list key without the array index. */
export function alertKey(a: KiteAlert): string {
    if (a.uuid) return `alert-${a.uuid}`;
    return `alert-${a.lhs_exchange ?? ""}:${a.lhs_tradingsymbol ?? a.name ?? ""}:${a.lhs_attribute ?? ""}:${a.operator ?? ""}:${a.rhs_constant ?? a.rhs_tradingsymbol ?? ""}`;
}
