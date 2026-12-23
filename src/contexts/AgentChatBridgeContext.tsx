import React, {
  createContext,
  useState,
  useContext,
  useCallback,
  useRef,
  ReactNode,
} from "react";
import { createMutationBus, MutationBus } from "../utils/mutationBus";
import { CommandLike, isDuplicateSend } from "../utils/commandDedupe";
import { AgentType, Conversation } from "../services/agentService";

interface AgentChatCommand {
  // - send_message: free-text payload; AgentChat opens the drawer + fires the
  //   payload as a user message.
  // - load_conversation: numeric conversation id as a string; AgentChat opens
  //   the drawer + switches to that thread.
  // - open_drawer: opens the drawer without sending or switching. Payload is
  //   ignored. Used by pages that want to trigger the drawer without a
  //   specific message — e.g. the WealthDigest "Ask follow-up" button, which
  //   navigates to a chat-hosting route and asks the drawer to open on
  //   arrival. Prevents the stale-command landmine: without this type, an
  //   Ask-follow-up click on a page that DOESN'T host AgentChat would leave
  //   a send_message command dangling in the bridge until the user's next
  //   navigation to Investments/Transactions/Freelance, at which point the
  //   drawer would spring open unexpectedly.
  // - draft_message (ak-71dv slice 5): opens the drawer and puts the payload
  //   in the input WITHOUT sending, so a suggested prompt waits for Send.
  type: "send_message" | "load_conversation" | "open_drawer" | "draft_message";
  payload: string;
  timestamp: number;
  // ak-8yzz: the agent the command is for. Unset = the page's own drawer
  // (utils/agentCommandTarget.commandIsFor); "main" = the app-wide Assistant.
  target?: AgentType;
}

interface AgentChatBridgeContextType {
  // ── Imperative command bridge (header → drawer) ─────────────────────────
  command: AgentChatCommand | null;
  setCommand: (cmd: AgentChatCommand) => void;
  clearCommand: () => void;

  // ── Shared conversation lists (server-first, ak-5v9) ────────────────────
  // The drawer (AgentChat) owns writes — fetches on mount, mutates on
  // send/delete. The header dropdown (AgentHeaderInput) is a read-only
  // consumer so both surfaces stay in sync without re-fetching twice.
  // ak-8yzz: one list PER agent type — the app-wide main Assistant and the
  // page's drawer are mounted together and must not overwrite each other.
  conversationsFor: (agentType: AgentType) => Conversation[];
  setConversations: (list: Conversation[], agentType: AgentType) => void;
  upsertConversation: (conv: Conversation) => void;
  removeConversation: (id: number) => void;

  // ── ak-8yzz: one drawer open at a time ──────────────────────────────────
  // A drawer that opens claims this; any other open drawer closes itself.
  openAgent: AgentType | null;
  setOpenAgent: (agentType: AgentType | null) => void;

  // ── ak-sd3k: main Assistant writes → the mounted page refreshes ─────────
  // MainAssistant publishes its done.mutations; domain pages subscribe via
  // useMainAssistantMutations.
  mainMutations: MutationBus;
}

const EMPTY: Conversation[] = [];

const AgentChatBridgeContext = createContext<
  AgentChatBridgeContextType | undefined
>(undefined);

interface AgentChatBridgeProviderProps {
  children: ReactNode;
}

const AgentChatBridgeProvider: React.FC<AgentChatBridgeProviderProps> = ({
  children,
}) => {
  const [command, setCommandState] = useState<AgentChatCommand | null>(null);
  const [lists, setLists] = useState<Partial<Record<AgentType, Conversation[]>>>({});
  const [openAgent, setOpenAgent] = useState<AgentType | null>(null);
  // Stable for the provider's lifetime (a ref, so no re-render on publish).
  const mainMutations = useRef<MutationBus>(createMutationBus()).current;

  // ak-y35w: drop an identical send_message arriving within the dedupe
  // window (human double-tap on a dispatchAgent caller). Timed with the
  // bridge's own clock, not the caller's timestamp.
  const lastSend = useRef<CommandLike | null>(null);
  const setCommand = useCallback((cmd: AgentChatCommand) => {
    const received: CommandLike = { type: cmd.type, payload: cmd.payload, timestamp: Date.now(), target: cmd.target };
    if (isDuplicateSend(lastSend.current, received)) return;
    if (cmd.type === "send_message") lastSend.current = received;
    setCommandState(cmd);
  }, []);
  const clearCommand = useCallback(() => setCommandState(null), []);

  const setConversations = useCallback(
    (list: Conversation[], agentType: AgentType) => {
      setLists((prev) => ({ ...prev, [agentType]: list }));
    },
    []
  );

  const upsertConversation = useCallback((conv: Conversation) => {
    setLists((prev) => {
      const list = prev[conv.agent_type] ?? [];
      // Reorder so the touched conversation moves to the top (matches the
      // server's updated_at DESC ordering after the next refetch).
      return { ...prev, [conv.agent_type]: [conv, ...list.filter((c) => c.id !== conv.id)] };
    });
  }, []);

  const removeConversation = useCallback((id: number) => {
    setLists((prev) => {
      const next: Partial<Record<AgentType, Conversation[]>> = {};
      for (const [k, list] of Object.entries(prev) as [AgentType, Conversation[]][]) {
        next[k] = list.filter((c) => c.id !== id);
      }
      return next;
    });
  }, []);

  const conversationsFor = useCallback((agentType: AgentType) => lists[agentType] ?? EMPTY, [lists]);

  return (
    <AgentChatBridgeContext.Provider
      value={{
        command,
        setCommand,
        clearCommand,
        conversationsFor,
        setConversations,
        upsertConversation,
        removeConversation,
        openAgent,
        setOpenAgent,
        mainMutations,
      }}
    >
      {children}
    </AgentChatBridgeContext.Provider>
  );
};

const useAgentChatBridge = (): AgentChatBridgeContextType => {
  const context = useContext(AgentChatBridgeContext);
  if (!context) {
    throw new Error(
      "useAgentChatBridge must be used within an AgentChatBridgeProvider"
    );
  }
  return context;
};

export { AgentChatBridgeProvider, useAgentChatBridge };
