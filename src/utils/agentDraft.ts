/**
 * ak-71dv slice 5 (Overseer decision): tapping a suggested prompt — Home,
 * Digest, Investments, +Add, Transactions chips — puts the text in the
 * Assistant's input and waits. Nothing is sent until the user presses Send.
 *
 * `draftCommand` builds the bridge command for prompts that open an
 * Assistant drawer. Surfaces that have their own inline Assistant input
 * (the Home and Transactions omni bars) fill that input instead.
 */
import type {AgentType} from "../services/agentService";

export interface DraftCommand {
    type: "draft_message";
    payload: string;
    timestamp: number;
    target?: AgentType;
}

export function draftCommand(payload: string, target?: AgentType): DraftCommand {
    const cmd: DraftCommand = {type: "draft_message", payload, timestamp: Date.now()};
    if (target) cmd.target = target;
    return cmd;
}
