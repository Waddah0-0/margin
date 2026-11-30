import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter, RouterProvider } from "react-router";
import { describe, expect, it } from "vitest";
import type { AgentResult, RunView } from "../../api/client";
import { SecretsResult } from "./SecretsResult";

const data = {
  target: "C:/demo",
  total_matches: 2,
  counts_by_severity: { high: 1, medium: 1, low: 0 },
  workspace_matches: 1,
  git_history_matches: 1,
  files_scanned: 42,
  commits_scanned: 15,
  rules_triggered: ["aws_access_key", "generic_secret"],
  matches: [
    {
      rule_id: "aws_access_key",
      rule_name: "AWS Access Key ID",
      severity: "high",
      source: "workspace",
      file_path: "src/config.py",
      line: 12,
      in_head: true,
      redacted_preview: "AKIA************MPLE",
      entropy: 4.1,
    },
    {
      rule_id: "generic_secret",
      rule_name: "Generic Secret",
      severity: "medium",
      source: "git_history",
      file_path: ".env.old",
      line: 3,
      commit_sha: "abcdef1234567890",
      in_head: false,
      redacted_preview: "sec_************9999",
      entropy: 3.8,
    },
  ],
};

const result: AgentResult = {
  agent_id: "secret-leaks",
  agent_version: "0.1.0",
  status: "ok",
  summary: "Found 2 possible secrets.",
  findings: [],
  warnings: [],
  data,
  error: null,
  metadata: {
    duration_s: 0.4,
    model: null,
    usage: { llm_calls: 0, input_tokens: 0, output_tokens: 0, cost_usd: 0 },
    started_at: null,
    finished_at: null,
    extra: {},
  },
};

const run: RunView = {
  run_id: "sec123456789",
  agent_id: "secret-leaks",
  status: "done",
  queue_position: null,
  last_event: 0,
  progress: null,
  created_at: "2026-12-01T00:00:00Z",
  started_at: "2026-12-01T00:00:00Z",
  finished_at: "2026-12-01T00:00:01Z",
  result,
  input: { target: "C:/demo" },
  files: [
    { name: "secrets.sarif.json", size: 512 },
    { name: "secrets.csv", size: 256 },
    { name: "secrets.report.html", size: 2048 },
  ],
};

function renderSecrets(customResult: AgentResult = result) {
  const router = createMemoryRouter(
    [
      { path: "/", element: <SecretsResult run={run} result={customResult} /> },
      { path: "/agents/secret-leaks", element: <p>secret-leaks form</p> },
    ],
    { initialEntries: ["/"] },
  );
  return render(<RouterProvider router={router} />);
}

describe("SecretsResult", () => {
  it("shows severity counts, active/history filters, remediation, and allowlist action", async () => {
    const user = userEvent.setup();
    renderSecrets();

    expect(screen.getByText("AWS Access Key ID")).toBeTruthy();
    expect(screen.getByText("Generic Secret")).toBeTruthy();
    expect(screen.getByText(/Deactivate and delete this IAM access key/)).toBeTruthy();

    // Filter to History only
    await user.click(screen.getByRole("button", { name: "History only" }));
    expect(screen.queryByText("AWS Access Key ID")).toBeNull();
    expect(screen.getByText("Generic Secret")).toBeTruthy();

    // Filter back to All and click Allowlist & re-run
    await user.click(screen.getByRole("button", { name: "All" }));
    const ignoreButtons = screen.getAllByRole("button", { name: /Allowlist & re-run/i });
    await user.click(ignoreButtons[0] as HTMLElement);
    expect(await screen.findByText("secret-leaks form")).toBeTruthy();
  });

  it("shows clean zero-state banner when no secrets were found", () => {
    renderSecrets({
      ...result,
      data: {
        ...data,
        total_matches: 0,
        counts_by_severity: { high: 0, medium: 0, low: 0 },
        workspace_matches: 0,
        git_history_matches: 0,
        matches: [],
      },
    });
    expect(screen.getByText("No leaked secrets detected")).toBeTruthy();
  });
});
