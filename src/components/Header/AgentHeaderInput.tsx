import { useState, useRef, useEffect } from "react";
import { AgentType } from "../../services/agentService";
import { useAgentChatBridge } from "../../contexts/AgentChatBridgeContext";
import { useAmountsHidden } from "../../contexts/PrivacyContext";
import { maskAmountsInText } from "../../utils/maskAmounts";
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
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  // fkqi F31: the drawer masks conversation titles under Hide amounts;
  // the header list showed them in clear.
  const { amountsHidden } = useAmountsHidden();
  const titleShown = (t: string): string => (amountsHidden ? maskAmountsInText(t) : t);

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

  // fkqi F48: the list is reachable by keyboard (ArrowDown from the input,
  // ArrowUp/Down between items, Escape closes).
  const focusItem = (index: number) => {
    const items = listRef.current?.querySelectorAll<HTMLButtonElement>("button");
    if (!items || items.length === 0) return;
    items[Math.max(0, Math.min(index, items.length - 1))].focus();
  };

  const handleListKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const items = Array.from(listRef.current?.querySelectorAll<HTMLButtonElement>("button") ?? []);
    const at = items.indexOf(document.activeElement as HTMLButtonElement);
    if (e.key === "ArrowDown") {
      e.preventDefault();
      focusItem(at + 1);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      if (at <= 0) inputRef.current?.focus();
      else focusItem(at - 1);
    } else if (e.key === "Escape") {
      e.preventDefault();
      setShowDropdown(false);
      inputRef.current?.focus();
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Escape" && showDropdown) {
      e.preventDefault();
      setShowDropdown(false);
      return;
    }
    if (e.key === "ArrowDown" && showDropdown && visibleConversations.length > 0) {
      e.preventDefault();
      focusItem(0);
      return;
    }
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
        ref={inputRef}
        className={styles.headerInputField}
        type="text"
        value={text}
        onChange={(e) => setText(e.target.value)}
        onFocus={handleFocus}
        onKeyDown={handleKeyDown}
        placeholder={PLACEHOLDER[agentType]}
      />
      {showDropdown && visibleConversations.length > 0 && (
        <div className={styles.dropdown} ref={listRef} role="group" aria-label="Recent conversations" onKeyDown={handleListKeyDown}>
          {visibleConversations.map((conv) => (
            <button
              type="button"
              key={conv.id}
              className={styles.dropdownItem}
              onClick={() => handleConversationClick(conv.id)}
            >
              {titleShown(conv.title)}
            </button>
          ))}
        </div>
      )}
    </div>
  );
};

export default AgentHeaderInput;
