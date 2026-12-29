import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SettingsPage } from "./SettingsPage";

function renderSettings() {
  const requests: string[] = [];
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    const request = input as Request;
    const path = new URL(request.url).pathname;
    requests.push(`${request.method} ${path}`);
    if (request.method === "PUT") return Response.json({ detail: "Save failed" }, { status: 400 });
    if (path.endsWith("/models")) return Response.json({ models: ["small"] });
    return Response.json({
      provider: "local",
      local_base_url: "http://localhost:11434",
      max_cost_usd: 1,
      saving_enabled: true,
      providers: [
        {
          id: "local",
          on_device: true,
          model: "small",
          default_model: "small",
          key_set: true,
          key_source: "saved",
          key_hint: "1234",
        },
      ],
    });
  });
  render(<SettingsPage />);
  return requests;
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("Model settings", () => {
  it("does not test the old connection if saving fails", async () => {
    const user = userEvent.setup();
    const requests = renderSettings();
    await user.type(await screen.findByLabelText("Model name"), "-new");
    await user.click(screen.getByRole("button", { name: "Save & test Local" }));
    expect((await screen.findByRole("alert")).textContent).toContain("Save failed");
    expect(requests).toContain("PUT /settings/llm");
    expect(requests).not.toContain("POST /settings/llm/test");
    await user.click(screen.getByText("Discard changes"));
    expect((screen.getByLabelText("Model name") as HTMLInputElement).value).toBe("small");
  });

  it("keeps a saved key when replacement text is cleared and lets users undo explicit removal", async () => {
    const user = userEvent.setup();
    renderSettings();
    const input = await screen.findByLabelText("Local key");
    const save = screen.getByRole("button", { name: "Save" }) as HTMLButtonElement;
    await user.type(input, "replacement");
    expect(save.disabled).toBe(false);
    await user.clear(input);
    expect(save.disabled).toBe(true);
    await user.click(screen.getByText("Remove saved key"));
    expect(save.disabled).toBe(false);
    await user.click(screen.getByText("Undo key removal"));
    expect(save.disabled).toBe(true);
  });
});
