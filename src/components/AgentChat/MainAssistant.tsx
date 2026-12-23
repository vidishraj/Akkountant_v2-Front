import {useEffect, useState} from "react";
import LazyAgentChat from "./LazyAgentChat.tsx";
import {useAgentChatBridge} from "../../contexts/AgentChatBridgeContext.tsx";
import {useAuth} from "../../contexts/AuthContext.tsx";
import {MAIN_AGENT} from "../../utils/agentCommandTarget.ts";

/**
 * ak-8yzz (BE ak-ajn2 S1): the app-wide main Assistant drawer — opened by the
 * Home omni bar and the header "Assistant" button on every page (bridge
 * commands with target "main"). It sits beside a domain page's own drawer;
 * only one is open at a time (AgentChatBridge openAgent).
 *
 * Not mounted until the first command for it, and only when signed in: no
 * chunk download and no conversation fetch for a session that never opens it.
 * Once mounted it stays mounted across pages, so the thread survives
 * navigation.
 *
 * ak-sd3k (BE ak-ajn2 S3): main can write now (every write behind a confirm
 * card). Its done.mutations go to the bridge's mainMutations bus, and the
 * mounted domain page (Transactions / Investments / Freelance) refreshes as
 * it does for its own drawer. Attachments are off for main in the FE
 * until the Overseer enables them (attachmentPolicy).
 *
 * ak-6rh5: signing out disarms it, so the next user session starts unmounted
 * (no chunk, no conversation fetch) until the Assistant is opened again.
 */
const MainAssistant = () => {
    const {currentUser} = useAuth();
    const {command, mainMutations} = useAgentChatBridge();
    const [armed, setArmed] = useState(false);

    useEffect(() => {
        if (command?.target === MAIN_AGENT) setArmed(true);
    }, [command]);
    useEffect(() => {
        if (!currentUser) setArmed(false);
    }, [currentUser]);

    if (!currentUser || !armed) return null;
    return <LazyAgentChat agentType={MAIN_AGENT} onMutation={mainMutations.publish}/>;
};

export default MainAssistant;
