import type {Signature} from "./interfaces";

/** A stored signature as an image data URL (BE may send raw base64). */
export const signatureDataUrl = (signature: Signature): string => {
    if (signature.signature_data.startsWith("data:")) return signature.signature_data;
    const mime = signature.signature_data.startsWith("/9j/") ? "image/jpeg" : "image/png";
    return `data:${mime};base64,${signature.signature_data}`;
};
