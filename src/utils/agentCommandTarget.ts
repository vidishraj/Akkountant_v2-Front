// ak-8yzz: which assistant drawer takes a bridge command.
//
// The main Assistant (agent_type "main") is mounted app-wide, beside the
// domain page's own drawer (Investments / Transactions / Freelance). Commands
// on the AgentChatBridge carry an optional `target`:
//  - target set   → only the drawer of that agent type takes it;
//  - target unset → the PAGE's drawer takes it (every pre-ak-8yzz caller), never main.
// A drawer leaves a command that isn't for it on the bridge (it doesn't
// clear it), so the right drawer still gets it when it mounts. Pure, so it
// can be checked.
import type {AgentType} from "../services/agentService";

export const MAIN_AGENT: AgentType = "main";

export function commandIsFor(target: AgentType | undefined, agentType: AgentType): boolean {
    return target ? target === agentType : agentType !== MAIN_AGENT;
}
