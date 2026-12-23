import {useEffect, useRef} from "react";
import {useAgentChatBridge} from "../contexts/AgentChatBridgeContext.tsx";

/**
 * ak-sd3k (BE ak-ajn2 S3): run `refresh` when the app-wide main Assistant
 * reports writes (its done.mutations), as the page's own drawer does via
 * onMutation. The latest `refresh` is always used; the subscription lives as
 * long as the page.
 */
export function useMainAssistantMutations(refresh: (mutations: string[]) => void): void {
    const {mainMutations} = useAgentChatBridge();
    const latest = useRef(refresh);
    useEffect(() => {
        latest.current = refresh;
    }, [refresh]);
    useEffect(() => mainMutations.subscribe((m) => latest.current(m)), [mainMutations]);
}
