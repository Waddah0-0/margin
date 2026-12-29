import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useLiveRun } from "./hooks";

class Stream extends EventTarget {
  static current: Stream;
  constructor() {
    super();
    Stream.current = this;
  }
  close = vi.fn();
  emit(name: string, id: number, data: unknown) {
    this.dispatchEvent(new MessageEvent(name, { lastEventId: String(id), data: JSON.stringify(data) }));
  }
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("Run event replay", () => {
  it("records old stages without rolling progress back or re-fetching an existing result", async () => {
    vi.stubGlobal("EventSource", Stream);
    const snapshot = {
      run_id: "example",
      status: "done",
      last_event: 4,
      progress: { message: "Finished" },
      result: { summary: "Final" },
    };
    const fetch = vi.spyOn(globalThis, "fetch").mockResolvedValue(Response.json(snapshot));
    const { result } = renderHook(() => useLiveRun("example"));
    await waitFor(() => expect(result.current.run?.status).toBe("done"));
    act(() => {
      Stream.current.emit("progress", 2, { message: "Loading" });
      Stream.current.emit("result", 4, { status: "done", result: null });
    });
    expect(result.current.timeline).toEqual([{ message: "Loading" }]);
    expect(result.current.run).toEqual(snapshot);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(Stream.current.close).toHaveBeenCalled();
  });
  it("loads the final view after a live result so downloads become available", async () => {
    vi.stubGlobal("EventSource", Stream);
    vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(Response.json({ status: "running", last_event: 1 }))
      .mockResolvedValueOnce(Response.json({ status: "done", last_event: 3, files: [{ name: "out.csv" }] }));
    const { result } = renderHook(() => useLiveRun("active"));
    await waitFor(() => expect(result.current.run?.status).toBe("running"));
    act(() => Stream.current.emit("result", 3, { status: "done", result: { summary: "Done" } }));
    await waitFor(() => expect(result.current.run?.files?.[0]?.name).toBe("out.csv"));
  });
});
