import {useCallback} from "react";
import {useAmountsHidden} from "../contexts/PrivacyContext";
import {maskAmountsInText} from "../utils/maskAmounts";

/**
 * ak-beju (ak-alg5 W1): free text (AI digest narrative, action / watch /
 * news copy) under the app-wide Hide amounts switch, the same masking Home
 * applies to the digest pulse and top action.
 */
export function useMaskedText(): (text: string) => string {
    const {amountsHidden} = useAmountsHidden();
    return useCallback((text: string) => (amountsHidden ? maskAmountsInText(text) : text), [amountsHidden]);
}
