/**
 * Local copies of the two number formatters used across the app's dashboard
 * surfaces. Duplicated (not imported from GlobalSummary) because that file
 * has ongoing polish work (ak-xob) and pulling the exports would couple this
 * new page to that in-flight refactor. Both helpers are trivial enough that
 * the duplication is preferable to premature centralization.
 *
 * If either helper drifts in a way that matters — units, locale, precision —
 * fold both call-sites into a shared utils module after ak-xob lands.
 */

/**
 * ak-glom: app-wide "Hide amounts". While masked, formatCurrency /
 * formatCompact return MONEY_DIGITS_MASK instead of the figure, so every
 * surface formatting money through them is covered at once. Set only by
 * contexts/PrivacyContext (synchronously in its render). The *Raw variants
 * ignore the mask, for the few places that must show the real value
 * (e.g. an input's editable value).
 */
let moneyMasked = false;
export const MONEY_DIGITS_MASK = "••••";
export function setMoneyMasked(v: boolean): void {
  moneyMasked = v;
}
export function isMoneyMasked(): boolean {
  return moneyMasked;
}

/**
 * IN-locale currency formatting with 2 fractional digits, comma-grouped.
 * Used for tooltip "true value" reveals on the stat tiles and anywhere the
 * page wants the un-compacted number.
 */
export const formatCurrencyRaw = (value: number): string =>
  value.toLocaleString("en-IN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
export const formatCurrency = (value: number): string =>
  moneyMasked ? MONEY_DIGITS_MASK : formatCurrencyRaw(value);

/**
 * Compact human formatting — 12,345 → 12.3K; 1,234,567 → 12.35L (Indian
 * lakh); 100,000,000 → 10.00Cr. Falls back to fixed(2) below 1K so a small
 * hero number doesn't lose its cents. Used on tile faces where horizontal
 * space is constrained (especially on mobile).
 */
export const formatCompactRaw = (value: number): string => {
  const abs = Math.abs(value);
  if (abs >= 1_00_00_000) return (value / 1_00_00_000).toFixed(2) + "Cr";
  if (abs >= 1_00_000) return (value / 1_00_000).toFixed(2) + "L";
  if (abs >= 1_000) return (value / 1_000).toFixed(1) + "K";
  return value.toFixed(2);
};
export const formatCompact = (value: number): string =>
  moneyMasked ? MONEY_DIGITS_MASK : formatCompactRaw(value);

/**
 * ak-glom (review M3): a signed rupee amount. While amounts are hidden the
 * SIGN goes too ("₹••••", not "+₹••••"): the sign alone reveals direction.
 * Pair with moneyColor / moneyTone, which also drop the gain/loss colour.
 */
export function signedMoney(value: number, opts: {compact?: boolean} = {}): string {
  if (moneyMasked) return `₹${MONEY_DIGITS_MASK}`;
  const body = opts.compact ? formatCompactRaw(Math.abs(value)) : formatCurrencyRaw(Math.abs(value));
  return `${value >= 0 ? "+" : "−"}₹${body}`;
}

/** n.toFixed(digits), or the mask while hidden (for views that format with toFixed). */
export function moneyFixed(value: number, digits = 2): string {
  return moneyMasked ? MONEY_DIGITS_MASK : value.toFixed(digits);
}

/** Gain / loss colour for a signed amount, or undefined (inherit) while hidden. */
export function moneyColor(value: number, gain: string, loss: string): string | undefined {
  if (moneyMasked) return undefined;
  return value >= 0 ? gain : loss;
}

/** ak-71dv slice 3 (L10/D16): design `col(v)` zero colour (neutral-500). */
export const MONEY_NEUTRAL = "var(--color-neutral-500)";

/** Below half a paisa the amount renders as ₹0.00, so it reads as zero. */
const isZeroMoney = (value: number): boolean => Math.abs(value) < 0.005;
const isKnownMoney = (value: number | null | undefined): value is number =>
  typeof value === "number" && Number.isFinite(value);

/**
 * ak-71dv slice 3 (L10/D16): design `sinr` with an unknown state. Not loaded
 * / unknown → "—"; zero → "₹0.00" with no sign; otherwise signedMoney.
 * Display only: the value is never changed. "—" is shown even while amounts
 * are hidden (it carries no figure).
 */
export function signedMoneyOrDash(value: number | null | undefined, opts: {compact?: boolean} = {}): string {
  if (!isKnownMoney(value)) return "—";
  if (moneyMasked) return `₹${MONEY_DIGITS_MASK}`;
  if (isZeroMoney(value)) return `₹${opts.compact ? formatCompactRaw(0) : formatCurrencyRaw(0)}`;
  return signedMoney(value, opts);
}

/**
 * ak-71dv slice 3 (L10/D16): design `col(v)`: gain / loss, neutral for zero
 * or unknown; undefined (inherit) while amounts are hidden.
 */
export function moneyColorOrNeutral(value: number | null | undefined, gain: string, loss: string): string | undefined {
  if (moneyMasked) return undefined;
  if (!isKnownMoney(value) || isZeroMoney(value)) return MONEY_NEUTRAL;
  return value > 0 ? gain : loss;
}

/** "gain" / "loss" for class-based colouring, or null while hidden. */
export function moneyTone(value: number): "gain" | "loss" | null {
  if (moneyMasked) return null;
  return value >= 0 ? "gain" : "loss";
}

const DAY_NAMES = [
    "Sunday", "Monday", "Tuesday", "Wednesday",
    "Thursday", "Friday", "Saturday",
];
const MONTH_NAMES = [
    "Jan", "Feb", "Mar", "Apr", "May", "Jun",
    "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
];

/**
 * YYYY-MM-DD → "Thursday, Nov 12" via UTC parts so the BE-sent IST calendar
 * date doesn't drift under a west-of-IST viewer's local tz.
 */
export function formatDigestDateLabel(iso: string): string {
    const [y, m, d] = iso.split("-").map(Number);
    if (!y || !m || !d) return iso;
    const date = new Date(Date.UTC(y, m - 1, d));
    return `${DAY_NAMES[date.getUTCDay()]}, ${MONTH_NAMES[m - 1]} ${d}`;
}

/**
 * ak-e5a6 (W12): the digest text can carry the agent's
 * "[Personal use — not investment advice]" disclaimer inline or as its own
 * paragraph. The page header already shows that line, so drop it from the
 * narrative: every BRACKETED occurrence anywhere, plus any paragraph that is
 * only the disclaimer (Home's ak-f9kg rule). Unbracketed prose that merely
 * mentions "personal use" is left alone. The BE fix is ak-b7vn; this is
 * display-only — Copy digest still copies the raw text.
 */
const DISCLAIMER_BRACKETED = /[ \t]?\[\s*personal use\s*[—–-]+\s*not investment advice\.?\s*\]\.?/gi;
const DISCLAIMER_PARAGRAPH = /^\[?\s*personal use\b.*not investment advice\s*\]?\.?$/i;

export function stripDisclaimer(text: string): string {
    return text
        .replace(DISCLAIMER_BRACKETED, "")
        .split(/\n\s*\n/)
        .filter((para) => !DISCLAIMER_PARAGRAPH.test(para.trim()))
        .join("\n\n")
        .trim();
}

