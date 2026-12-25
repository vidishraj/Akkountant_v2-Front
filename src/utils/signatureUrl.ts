import type {Signature} from "./interfaces";

/**
 * A stored signature as an image data URL (BE may send raw base64).
 * "" when the record carries no image data (ak-ds0q: the upload response
 * omits it, include_data=False), so callers never throw on a metadata-only
 * record.
 */
export const signatureDataUrl = (signature: Pick<Signature, "signature_data"> | null | undefined): string => {
    const data = signature?.signature_data;
    if (typeof data !== "string" || data.length === 0) return "";
    if (data.startsWith("data:")) return data;
    const mime = data.startsWith("/9j/") ? "image/jpeg" : "image/png";
    return `data:${mime};base64,${data}`;
};

/**
 * ak-ds0q (audit ak-5pas): the upload response is {signature: {id, name, …}}
 * WITHOUT image data, so the just-uploaded signature is picked from the
 * refreshed list (which includes data) by id. "" when it isn't there.
 */
export const uploadedSignatureUrl = (
    list: readonly Signature[],
    uploaded: {id?: string | number} | null | undefined,
): string => {
    if (uploaded?.id === undefined || uploaded.id === null) return "";
    const match = list.find((s) => String(s.id) === String(uploaded.id));
    return signatureDataUrl(match);
};

/**
 * ak-texp (audit ak-38wg P1): the jsPDF image format of a signature data URL.
 * The PDF builder forced 'PNG' for every signature (a JPEG one failed to
 * embed). null when the URL isn't an image type jsPDF can embed.
 */
export const signatureImageFormat = (url: string | null | undefined): "PNG" | "JPEG" | "WEBP" | null => {
    const m = /^data:image\/([a-z+.-]+)[;,]/i.exec(url ?? "");
    if (!m) return null;
    const t = m[1].toLowerCase();
    if (t === "png") return "PNG";
    if (t === "jpeg" || t === "jpg") return "JPEG";
    if (t === "webp") return "WEBP";
    return null;
};
