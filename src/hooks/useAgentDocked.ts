import {useEffect, useState} from "react";

/** The class AgentChat puts on <body> while an assistant drawer is docked. */
export const AGENT_DOCKED_CLASS = "agent-docked";

const read = (): boolean =>
    typeof document !== "undefined" && document.body.classList.contains(AGENT_DOCKED_CLASS);

/**
 * cgxj T9 review m1: true while the assistant is docked beside the page
 * (AgentChat toggles `body.agent-docked`). Pages with their own docked
 * panel use it so the two never share the right edge.
 */
export function useAgentDocked(): boolean {
    const [docked, setDocked] = useState<boolean>(read);
    useEffect(() => {
        const sync = () => setDocked(read());
        sync();
        const mo = new MutationObserver(sync);
        mo.observe(document.body, {attributes: true, attributeFilter: ["class"]});
        return () => mo.disconnect();
    }, []);
    return docked;
}
