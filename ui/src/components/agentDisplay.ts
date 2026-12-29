import type { AgentInfo } from "../api/client";
import type { IconName } from "./icons";

// Short descriptions for the launcher and index. The agent page always shows the full spec.
const builtins = new Map<string, { icon: IconName; input: string; summary: string }>([
  [
    "ai-code-detector",
    {
      icon: "code",
      input: "Repository",
      summary: "Estimate AI involvement in a codebase and inspect the evidence on both sides.",
    },
  ],
  [
    "commit-graph",
    {
      icon: "branch",
      input: "Repository",
      summary: "Explore a repository’s history, key commits, and frequently changed files.",
    },
  ],
  [
    "data-storyteller",
    {
      icon: "chart",
      input: "Dataset",
      summary: "Clean a dataset, review each change, and explore the results in charts.",
    },
  ],
  [
    "echo",
    {
      icon: "chat",
      input: "Text",
      summary: "Send a message and get it back to check that runs are working.",
    },
  ],
  [
    "fine-print",
    {
      icon: "file",
      input: "Document",
      summary: "Read contracts, leases, and policies with plain-English notes in the margin.",
    },
  ],
  [
    "secret-leaks",
    {
      icon: "shield",
      input: "Files or repository",
      summary: "Find exposed credentials in files and Git history with redacted previews.",
    },
  ],
]);

export function agentDisplay(agent: AgentInfo) {
  return builtins.get(agent.id) ?? { icon: "agent" as const, input: undefined, summary: agent.description };
}
