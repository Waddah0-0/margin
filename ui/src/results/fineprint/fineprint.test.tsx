import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter, RouterProvider } from "react-router";
import { describe, expect, it } from "vitest";
import type { AgentResult, RunView } from "../../api/client";
import { FinePrintResult } from "./FinePrintResult";
import { highlightQuotes } from "./types";

const data = {
  document: {
    filename: "lease.pdf",
    file_format: "PDF",
    pages: 3,
    word_count: 850,
    paragraph_count: 3,
    char_count: 5100,
    reading_minutes: 4,
    detected_type: "lease",
    doc_type: "lease",
    party_side: "tenant",
    party_side_label: "Tenant / renter",
    priorities: ["money", "renewal"],
    parties: ["Oakwood LLC", "Sam Lee"],
  },
  caveat: "Plain-English reading aid, not legal advice.",
  summary_headline: "Reviewed lease.pdf for the tenant / renter: flagged 1 high-risk clause.",
  risk_counts: { high: 1, medium: 0, low: 0, checked: 1 },
  clauses: [
    {
      id: "C001",
      index: 1,
      section: "1. Rent & Renewal",
      page: 1,
      paragraph: 1,
      location: "p. 1, ¶1",
      text: "Monthly rent is $2,200. This lease automatically renews unless Tenant gives 60 days' written notice.",
      is_heading: false,
    },
    {
      id: "C002",
      index: 2,
      section: "2. Deposit",
      page: 1,
      paragraph: 2,
      location: "p. 1, ¶2",
      text: "Security deposit shall be returned within 21 days with an itemized list of deductions.",
      is_heading: false,
    },
    {
      id: "C003",
      index: 3,
      section: "3. Quiet Enjoyment",
      page: 2,
      paragraph: 3,
      location: "p. 2, ¶3",
      text: "Tenant is entitled to quiet enjoyment of the premises.",
      is_heading: false,
    },
  ],
  notes: [
    {
      id: "N01",
      rule_id: "auto_renewal",
      category: "renewal",
      severity: "high",
      tone: "red",
      title: "Automatic renewal",
      margin_tag: "Auto-renews",
      clause_id: "C001",
      location: "p. 1, ¶1",
      section: "1. Rent & Renewal",
      quote: "This lease automatically renews unless Tenant gives 60 days' written notice.",
      explanation: "The lease renews on its own unless you cancel in writing ahead of time.",
      why_it_matters: "Missing the 60-day window locks you into another term.",
      suggested_question: "Can we switch renewal to month-to-month?",
      source: "rule",
      priority_match: true,
    },
    {
      id: "N02",
      rule_id: "deposit_return_window",
      category: "rights",
      severity: "ok",
      tone: "blue",
      title: "Security deposit return deadline",
      margin_tag: "Deposit return",
      clause_id: "C002",
      location: "p. 1, ¶2",
      section: "2. Deposit",
      quote: "Security deposit shall be returned within 21 days with an itemized list of deductions.",
      explanation: "Sets a 21-day deadline to return your deposit with an itemized list.",
      why_it_matters: "Good tenant protection—take move-in photos.",
      suggested_question: null,
      source: "rule",
      priority_match: false,
    },
  ],
  key_terms: [
    {
      id: "T01",
      kind: "money",
      label: "Amount (1. Rent & Renewal)",
      value: "$2,200",
      clause_id: "C001",
      location: "p. 1, ¶1",
      section: "1. Rent & Renewal",
      context: "Monthly rent is $2,200.",
    },
    {
      id: "T02",
      kind: "notice",
      label: "Notice window (1. Rent & Renewal)",
      value: "60 days' written notice",
      clause_id: "C001",
      location: "p. 1, ¶1",
      section: "1. Rent & Renewal",
      context: "unless Tenant gives 60 days' written notice.",
    },
  ],
  missing_protections: [
    {
      id: "M01",
      category: "rights",
      title: "No notice requirement for landlord entry",
      detail: "Does not specify 24 hours' advance notice for non-emergency visits.",
      suggested_question: "Can we add 24 hours' advance written notice for non-emergency entry?",
    },
  ],
  checklist: [
    {
      id: "Q01",
      priority: "high",
      topic: "Automatic renewal",
      question: "Can we switch renewal to month-to-month?",
      clause_id: "C001",
      location: "p. 1, ¶1",
    },
    {
      id: "Q02",
      priority: "medium",
      topic: "No notice requirement for landlord entry",
      question: "Can we add 24 hours' advance written notice for non-emergency entry?",
      clause_id: null,
      location: null,
    },
  ],
  writer_mode: "template",
};

const result: AgentResult = {
  agent_id: "fine-print",
  agent_version: "0.1.0",
  status: "ok",
  summary: data.summary_headline,
  findings: [],
  warnings: [],
  data,
  error: null,
  metadata: {
    duration_s: 0.12,
    model: null,
    usage: { llm_calls: 0, input_tokens: 0, output_tokens: 0, cost_usd: 0 },
    started_at: null,
    finished_at: null,
    extra: {},
  },
};

const run: RunView = {
  run_id: "fp1234567890",
  agent_id: "fine-print",
  status: "done",
  queue_position: null,
  last_event: 0,
  progress: null,
  created_at: "2026-12-01T00:00:00Z",
  started_at: "2026-12-01T00:00:00Z",
  finished_at: "2026-12-01T00:00:01Z",
  result,
  input: { document: "lease.pdf" },
  files: [
    { name: "lease.review.html", size: 4096 },
    { name: "lease.checklist.md", size: 1024 },
    { name: "lease.terms.csv", size: 512 },
  ],
};

function renderFinePrint() {
  const router = createMemoryRouter([{ path: "/", element: <FinePrintResult run={run} result={result} /> }], {
    initialEntries: ["/"],
  });
  return render(<RouterProvider router={router} />);
}

describe("FinePrintResult", () => {
  it("renders caveat, highlighted quotes, key term filters, notes view, and interactive checklist", async () => {
    const user = userEvent.setup();
    renderFinePrint();

    expect(screen.getByText(/Plain-English reading aid/)).toBeTruthy();
    expect(screen.getByText("$2,200")).toBeTruthy();
    expect(screen.getByText("Auto-renews")).toBeTruthy();
    expect(screen.getByText("Deposit return")).toBeTruthy();
    // Unannotated paragraph hidden until Full text is toggled
    expect(screen.queryByText(/quiet enjoyment/)).toBeNull();

    // Toggle full document text
    await user.click(screen.getByRole("button", { name: /Full text \(3\)/ }));
    expect(screen.getByText(/quiet enjoyment/)).toBeTruthy();

    // Filter notes to Checked only
    await user.click(screen.getByRole("button", { name: "Checked" }));
    expect(screen.queryByText("Auto-renews")).toBeNull();
    expect(screen.getByText("Deposit return")).toBeTruthy();

    // Switch to Notes list view
    await user.click(screen.getByRole("button", { name: "All notes" }));
    await user.click(screen.getByRole("button", { name: "Notes list" }));
    expect(screen.getByText("Auto-renews")).toBeTruthy();

    // Interactive checklist tracking
    expect(screen.getByText("0 of 2 addressed")).toBeTruthy();
    const boxes = screen.getAllByRole("checkbox");
    await user.click(boxes[0] as HTMLElement);
    expect(screen.getByText("1 of 2 addressed")).toBeTruthy();
  });

  it("highlights exact verbatim quotes and prefers red on overlap", () => {
    const segs = highlightQuotes("Hello auto renew world", [
      {
        id: "N1",
        rule_id: "r1",
        category: "renewal",
        severity: "ok",
        tone: "blue",
        title: "t",
        margin_tag: "m",
        clause_id: "C1",
        location: "¶1",
        quote: "auto renew",
        explanation: "e",
        why_it_matters: "w",
      },
      {
        id: "N2",
        rule_id: "r2",
        category: "renewal",
        severity: "high",
        tone: "red",
        title: "t2",
        margin_tag: "m2",
        clause_id: "C1",
        location: "¶1",
        quote: "renew world",
        explanation: "e2",
        why_it_matters: "w2",
      },
    ]);
    expect(segs).toEqual([
      { offset: 0, text: "Hello " },
      { offset: 6, text: "auto renew world", tone: "red" },
    ]);
  });
});
