// Checks for cgxj T9: the assistant docks beside the page from 1100px (was
// 1280), and the page lane (index.css) switches at the same width. No runner:
//   npx esbuild src/components/AgentChat/agentDock.check.ts --bundle --platform=node --format=esm \
//     --outfile=/tmp/agentDock.check.mjs && node /tmp/agentDock.check.mjs
// Run from the repo root.
import {readFileSync} from "node:fs";

let failures = 0;
const check = (label: string, ok: boolean, detail = ""): void => {
    if (ok) { console.log(`ok   ${label}`); return; }
    failures += 1;
    console.log(`FAIL ${label}${detail ? `\n${detail}` : ""}`);
};
const read = (p: string): string => readFileSync(p, "utf8");

const tsx = read("src/components/AgentChat/AgentChat.tsx");
const css = read("src/index.css");
const scss = read("src/components/AgentChat/AgentChat.module.scss");

const dock = Number(/const DOCK_MIN_WIDTH = (\d+);/.exec(tsx)?.[1]);
check("drawer docks from 1100px", dock === 1100, String(dock));
check("dock query is built from DOCK_MIN_WIDTH", tsx.includes("const DOCK_QUERY = `(min-width: ${DOCK_MIN_WIDTH}px)`;"));

const lane = /@media \(min-width: (\d+)px\) \{\s*body\.agent-docked \.layout > \.content \{[^}]*padding-right: (\d+)px/.exec(css);
check("page lane switches at the dock width", Number(lane?.[1]) === dock, lane?.[1]);
const panel = Number(/\.drawerDocked \{[^}]*width: (\d+)px;/.exec(scss)?.[1]);
check("lane fits the docked panel", Number(lane?.[2]) === panel, `${lane?.[2]} vs ${panel}`);

// The widths the Overseer decided on: 1024 overlay, 1100/1180/1280 docked;
// at 1180 the page keeps ~800px (the 768-1000 layouts already cover that).
const docks = (w: number): boolean => w >= dock;
check("1024 stays an overlay", !docks(1024));
check("1100, 1180 and 1280 dock", docks(1100) && docks(1180) && docks(1280));
check("1180 leaves ~800px of page", 1180 - panel >= 790 && 1180 - panel <= 800, String(1180 - panel));
check("no stale 1280 dock width in the dock rules",
    !/DOCK_QUERY = "\(min-width: 1280px\)"/.test(tsx) && !/@media \(min-width: 1280px\) \{\s*body\.agent-docked/.test(css));

// Review m1: the docked transaction detail never shares the right edge with
// the docked assistant (overlay while the assistant is docked; closes when it docks).
const txn = read("src/pages/Transactions/Transactions.tsx");
const hook = read("src/hooks/useAgentDocked.ts");
check("useAgentDocked watches body.agent-docked", hook.includes('AGENT_DOCKED_CLASS = "agent-docked"') && hook.includes("MutationObserver"));
check("useAgentDocked disconnects its observer on unmount", /return \(\) => mo\.disconnect\(\);/.test(hook));
check("AgentChat toggles the same class", /classList\.add\("agent-docked"\)/.test(tsx));
check("detail docks only while the assistant is not docked", txn.includes("const detailDocks = isWide && !agentDocked;") && txn.includes("docked={detailDocks}"));
check("page lane only for a docked detail", txn.includes("const detailDocked = detailDocks && detailTx !== null;"));
check("a docked detail closes when the assistant docks",
    /if \(agentDocked && detailWasDockedRef\.current\) setDetailTx\(null\);/.test(txn));

const txCss = read("src/pages/Transactions/Transaction.module.scss");
check("Transactions rail drops below the ledger while the assistant is docked (<=1480px)",
    /@media \(max-width: 1480px\) \{\s*:global\(body\.agent-docked\) \.page \{\s*\.pageBody \{\s*grid-template-columns: minmax\(0, 1fr\);/.test(txCss));

if (failures) {
    console.log(`\n${failures} check(s) failed`);
    process.exit(1);
}
console.log("\nall T9 dock checks passed");
