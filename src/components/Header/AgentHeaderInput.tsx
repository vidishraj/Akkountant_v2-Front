import { useState, useRef, useEffect } from "react";
import { AgentType } from "../../services/agentService";
import { useAgentChatBridge } from "../../contexts/AgentChatBridgeContext";
import styles from "./Header.module.scss";

const PLACEHOLDER: Record<AgentType, string> = {
  transaction: "Ask about transactions...",
  investment: "Ask about investments...",
  freelance: "Ask about freelance...",
  main: "Ask the Assistant...",
};

interface AgentHeaderInputProps {
  agentType: AgentType;
}

const AgentHeaderInput = ({ agentType }: AgentHeaderInputProps) => {
  const [text, setText] = useState("");
  const [showDropdown, setShowDropdown] = useState(false);
  const { setCommand, conversationsFor } = useAgentChatBridge();
  const wrapperRef = useRef<HTMLDivElement>(null);

  // Show only conversations for the agent currently mounted in the page
  // (ak-8yzz: the bridge keeps one list per agent type).
  const visibleConversations = conversationsFor(agentType);

  // Close dropdown on outside click
  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (
        wrapperRef.current &&
        !wrapperRef.current.contains(e.target as Node)
      ) {
        setShowDropdown(false);
      }
    };
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  const handleFocus = () => {
    if (visibleConversations.length > 0) {
      setShowDropdown(true);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter" && text.trim()) {
      e.preventDefault();
      setCommand({
        type: "send_message",
        payload: text.trim(),
        timestamp: Date.now(),
        target: agentType,
      });
      setText("");
      setShowDropdown(false);
    }
  };

  const handleConversationClick = (id: number) => {
    setCommand({
      type: "load_conversation",
      // The command bridge carries a string payload — stringify the numeric
      // server id; the drawer parses it back with Number().
      payload: String(id),
      timestamp: Date.now(),
      target: agentType,
    });
    setShowDropdown(false);
  };

  return (
    <div className={styles.headerInput} ref={wrapperRef}>
      {/* ak-c2f9 (A7): design sparkle inside the ask input. */}
      <i className={`ph ph-sparkle ${styles.headerInputIcon}`} aria-hidden="true"/>
      <input
        className={styles.headerInputField}
        type="text"
        value={text}
        onChange={(e) => setText(e.target.value)}
        onFocus={handleFocus}
        onKeyDown={handleKeyDown}
        placeholder={PLACEHOLDER[agentType]}
      />
      {showDropdown && visibleConversations.length > 0 && (
        <div className={styles.dropdown}>
          {visibleConversations.map((conv) => (
            <div
              key={conv.id}
              className={styles.dropdownItem}
              onMouseDown={() => handleConversationClick(conv.id)}
            >
              {conv.title}
            </div>
          ))}
        </div>
      )}
    </div>
  );
};

export default AgentHeaderInput;
