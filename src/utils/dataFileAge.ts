/**
 * How stale a data file is, for the Data file timestamps dialog: null while
 * it is fresh (updated within `freshDays`), else a short "not updated in …"
 * note. A source six months old used to look the same as one from today.
 */
const DAY_MS = 24 * 60 * 60 * 1000;

export function dataFileAgeNote(raw: string, now: number, freshDays = 7): string | null {
    const t = new Date(raw).getTime();
    if (!Number.isFinite(t)) return null;
    const days = Math.floor((now - t) / DAY_MS);
    if (days <= freshDays) return null;
    if (days < 60) return `not updated in ${days} days`;
    const months = Math.floor(days / 30);
    if (months < 24) return `not updated in ${months} months`;
    return `not updated in ${Math.floor(days / 365)} years`;
}
