import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AgentInfo } from "../api/client";
import { Launcher } from "./Launcher";

const agent: AgentInfo = {
  id: "example",
  name: "Example",
  description: "Sample",
  version: "1",
  uses_llm: false,
  requires_git: false,
  primary_input: "message",
  input_schema: { properties: { message: { type: "string", minLength: 3 } }, required: ["message"] },
  output_schema: {},
};

afterEach(() => {
  vi.restoreAllMocks();
  localStorage.clear();
});

describe("Launcher", () => {
  it("validates the same payload as the full form before starting a run", async () => {
    const user = userEvent.setup();
    const fetch = vi.spyOn(globalThis, "fetch").mockResolvedValue(Response.json({ run_id: "example" }));
    render(
      <MemoryRouter>
        <Launcher agents={[agent]} />
      </MemoryRouter>,
    );
    const field = screen.getByRole("textbox");
    await user.type(field, "x{Enter}");
    expect(screen.getByRole("alert").textContent).toContain("At least 3");
    expect(fetch).not.toHaveBeenCalled();
    await user.type(field, "yz{Enter}");
    const request = fetch.mock.calls[0]?.[0] as Request;
    expect(await request.json()).toEqual({ message: "xyz" });
  });
  it("sends agents with multiple required inputs to the full form", () => {
    const multi = {
      ...agent,
      input_schema: {
        properties: { message: { type: "string" }, count: { type: "integer" } },
        required: ["message", "count"],
      },
    };
    render(
      <MemoryRouter>
        <Launcher agents={[multi]} />
      </MemoryRouter>,
    );
    expect(screen.getByRole("button", { name: "Open form" })).toBeTruthy();
    expect(screen.queryByRole("textbox")).toBeNull();
  });
});
