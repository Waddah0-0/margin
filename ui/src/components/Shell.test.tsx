import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter, Outlet, RouterProvider } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import { setDesktopMode } from "../lib/desktop";
import { resetNavigationMemory } from "../lib/navigation";
import { TopBar } from "./Shell";

function renderApp(initialPath = "/agents") {
  vi.spyOn(globalThis, "fetch").mockResolvedValue(
    new Response(JSON.stringify({ update_available: false, current_version: "0.1.5", can_install: false }), {
      status: 200,
      headers: { "content-type": "application/json" },
    }),
  );

  const router = createMemoryRouter(
    [
      {
        element: (
          <>
            <TopBar />
            <Outlet />
          </>
        ),
        children: [
          { path: "/", element: <p>home page</p> },
          { path: "/agents", element: <p>agents index</p> },
          { path: "/agents/:agentId", element: <p>agent detail</p> },
          { path: "/runs", element: <p>runs index</p> },
          { path: "/runs/:runId", element: <p>run detail</p> },
          { path: "/settings", element: <p>settings page</p> },
        ],
      },
    ],
    { initialEntries: [initialPath] },
  );
  return { router, ...render(<RouterProvider router={router} />) };
}

afterEach(() => {
  vi.restoreAllMocks();
  resetNavigationMemory();
  setDesktopMode(false);
  sessionStorage.clear();
});

describe("TopBar navigation", () => {
  it("remembers the open agent when visiting Settings and returns to agents index on double-click", async () => {
    const user = userEvent.setup();
    renderApp("/agents/ai-code-detector");

    expect(screen.getByText("agent detail")).toBeTruthy();

    // Go to Settings
    await user.click(screen.getByRole("link", { name: "Settings" }));
    expect(screen.getByText("settings page")).toBeTruthy();

    // Back button is now enabled and returns to the agent detail
    const back = screen.getByRole("button", { name: "Back" });
    expect((back as HTMLButtonElement).disabled).toBe(false);
    await user.click(back);
    expect(screen.getByText("agent detail")).toBeTruthy();

    // Forward returns to Settings
    const forward = screen.getByRole("button", { name: "Forward" });
    expect((forward as HTMLButtonElement).disabled).toBe(false);
    await user.click(forward);
    expect(screen.getByText("settings page")).toBeTruthy();

    // Single-clicking Agents from Settings restores the remembered agent
    await user.click(screen.getByRole("link", { name: "Agents" }));
    expect(screen.getByText("agent detail")).toBeTruthy();

    // Double-clicking Agents returns to the main Agents menu
    await user.dblClick(screen.getByRole("link", { name: "Agents" }));
    expect(screen.getByText("agents index")).toBeTruthy();
  });

  it("hides API docs link in the top bar when running in desktop mode", () => {
    setDesktopMode(true);
    renderApp("/agents");
    expect(screen.queryByRole("link", { name: /API docs/i })).toBeNull();
  });
});
