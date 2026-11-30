/**
 * App-level navigation memory:
 * - Tracks back/forward availability across routes (essential in desktop WebView2 where
 *   there is no browser toolbar).
 * - Remembers the last visited agent (/agents/:id) and run (/runs/:id), so returning to
 *   Agents from Settings brings you back to the agent you were configuring, while
 *   double-clicking Agents returns to the /agents menu.
 */
import { useEffect, useState } from "react";
import { useLocation, useNavigationType } from "react-router";

export type Section = "agents" | "runs";

const STORAGE_PREFIX = "margin.section.";
const memory: Record<Section, string | null> = { agents: null, runs: null };

function readSection(section: Section): string | null {
  if (memory[section]) return memory[section];
  try {
    const saved = sessionStorage.getItem(`${STORAGE_PREFIX}${section}`);
    if (saved) memory[section] = saved;
    return saved;
  } catch {
    return memory[section];
  }
}

function writeSection(section: Section, value: string | null): void {
  memory[section] = value;
  try {
    if (value) sessionStorage.setItem(`${STORAGE_PREFIX}${section}`, value);
    else sessionStorage.removeItem(`${STORAGE_PREFIX}${section}`);
  } catch {
    // ignore storage errors
  }
}

export function rememberRoute(pathname: string): void {
  if (pathname === "/agents") {
    writeSection("agents", null);
  } else if (pathname.startsWith("/agents/")) {
    writeSection("agents", pathname);
  } else if (pathname === "/runs") {
    writeSection("runs", null);
  } else if (pathname.startsWith("/runs/")) {
    writeSection("runs", pathname);
  }
}

export function sectionTarget(section: Section): string {
  return readSection(section) ?? `/${section}`;
}

export function hasRememberedSubroute(section: Section): boolean {
  return readSection(section) !== null;
}

export function clearSection(section: Section): void {
  writeSection(section, null);
}

export function resetNavigationMemory(): void {
  writeSection("agents", null);
  writeSection("runs", null);
}

interface HistoryState {
  keys: string[];
  index: number;
}

/** Tracks in-app navigation stack so Back / Forward buttons know when they are active. */
export function useNavigationHistory(): { canGoBack: boolean; canGoForward: boolean } {
  const location = useLocation();
  const navType = useNavigationType();
  const [state, setState] = useState<HistoryState>(() => ({
    keys: [location.key],
    index: 0,
  }));

  useEffect(() => {
    rememberRoute(location.pathname);
  }, [location.pathname]);

  useEffect(() => {
    setState((prev) => {
      if (prev.keys[prev.index] === location.key) return prev;
      if (navType === "PUSH") {
        const next = prev.keys.slice(0, prev.index + 1);
        next.push(location.key);
        return { keys: next, index: next.length - 1 };
      }
      if (navType === "REPLACE") {
        const next = [...prev.keys];
        next[prev.index] = location.key;
        return { keys: next, index: prev.index };
      }
      // POP (back or forward)
      const found = prev.keys.lastIndexOf(location.key);
      if (found !== -1) return { keys: prev.keys, index: found };
      return { keys: [location.key], index: 0 };
    });
  }, [location.key, navType]);

  return {
    canGoBack: state.index > 0,
    canGoForward: state.index < state.keys.length - 1,
  };
}
