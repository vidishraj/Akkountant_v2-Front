import React, {Component, lazy, Suspense} from "react";
import {handleChunkError, isChunkLoadError, reloadIfReachable} from "../../utils/chunkReload.ts";
import {useAgentChatBridge} from "../../contexts/AgentChatBridgeContext.tsx";

/**
 * ak-glom: the assistant drawer (AgentChat: markdown, attachments, confirm
 * cards, streaming) is large and only needed once a page with it mounts, so
 * it ships as its own chunk. A prompt dispatched before the chunk arrives is
 * not lost: AgentChatBridgeContext holds the command until the drawer mounts
 * and consumes it.
 *
 * Review M5 / m1 / m5: a local boundary so a failed drawer (e.g. an old tab
 * after a deploy) never takes the page down. A chunk failure auto-reloads
 * once when that is safe (guarded); otherwise a small note offers Retry and,
 * for a chunk failure, a manual Reload. The boundary resets when the drawer is
 * asked to open again (a new bridge command), so it isn't stuck failed.
 */
const AgentChat = lazy(() => import("./AgentChat.tsx"));

type Props = React.ComponentProps<typeof AgentChat>;

interface BoundaryProps {
    children: React.ReactNode;
    /** Changes when the drawer is asked to open again → reset. */
    resetKey: unknown;
}

class ChatBoundary extends Component<BoundaryProps, {error: Error | null}> {
    state: {error: Error | null} = {error: null};

    static getDerivedStateFromError(error: Error): {error: Error} {
        return {error};
    }

    componentDidCatch(error: Error): void {
        console.error("Assistant drawer failed to load:", error.message);
        handleChunkError(error);
    }

    componentDidUpdate(prev: BoundaryProps): void {
        if (this.state.error && prev.resetKey !== this.props.resetKey) this.setState({error: null});
    }

    render() {
        const {error} = this.state;
        if (!error) return this.props.children;
        const chunk = isChunkLoadError(error);
        return (
            <div role="status" style={{
                position: "fixed", right: 16, bottom: 16, zIndex: 50, display: "flex", gap: 8, alignItems: "center",
                padding: "8px 12px", borderRadius: "var(--radius-sm)", background: "var(--color-surface)",
                color: "var(--color-neutral-300)", fontSize: 12.5, boxShadow: "inset 0 0 0 1px var(--color-neutral-800)",
            }}>
                <span>The assistant didn't load.</span>
                <button type="button" className="btn btn-ghost" onClick={() => this.setState({error: null})}>Retry</button>
                {chunk && (
                    <button type="button" className="btn btn-secondary" onClick={() => void reloadIfReachable()}>Reload page</button>
                )}
            </div>
        );
    }
}

const LazyAgentChat: React.FC<Props> = (props) => {
    const {command} = useAgentChatBridge();
    return (
        <ChatBoundary resetKey={command}>
            <Suspense fallback={null}>
                <AgentChat {...props}/>
            </Suspense>
        </ChatBoundary>
    );
};

export default LazyAgentChat;
