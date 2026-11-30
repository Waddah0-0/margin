/**
 * Bridge to the Windows desktop shell (pywebview). Every helper degrades cleanly in a
 * normal browser so the web UI stays identical outside the desktop app.
 */
import { useEffect, useState } from "react";

export interface PickedFile {
  path: string;
  name: string;
  size: number;
}

interface PyWebViewApi {
  pick_folder?: () => Promise<string | null>;
  pick_file?: (extensions?: string[] | null) => Promise<PickedFile | null>;
  save_run_file?: (runId: string, filename: string) => Promise<string | null>;
  save_text_file?: (defaultName: string, content: string) => Promise<string | null>;
  open_run_folder?: (runId: string) => Promise<boolean>;
  open_external?: (url: string) => Promise<boolean>;
  set_title_bar_theme?: (dark: boolean) => Promise<boolean>;
}

declare global {
  interface Window {
    pywebview?: {
      api?: PyWebViewApi;
    };
  }
}

let desktopFlag = false;
const listeners = new Set<() => void>();

function notify() {
  for (const fn of listeners) fn();
}

export function getBridge(): PyWebViewApi | null {
  if (typeof window === "undefined") return null;
  return window.pywebview?.api ?? null;
}

export function isDesktop(): boolean {
  return desktopFlag || getBridge() !== null;
}

export function setDesktopMode(active: boolean): void {
  if (desktopFlag === active) return;
  desktopFlag = active;
  notify();
}

export function useDesktop(): boolean {
  const [desktop, setDesktop] = useState(isDesktop);
  useEffect(() => {
    const sync = () => setDesktop(isDesktop());
    listeners.add(sync);
    window.addEventListener("pywebviewready", sync);
    sync();
    return () => {
      listeners.delete(sync);
      window.removeEventListener("pywebviewready", sync);
    };
  }, []);
  return desktop;
}

export async function pickFolder(): Promise<string | null> {
  const api = getBridge();
  if (!api?.pick_folder) return null;
  return api.pick_folder();
}

export async function pickFile(extensions?: string[]): Promise<PickedFile | null> {
  const api = getBridge();
  if (!api?.pick_file) return null;
  return api.pick_file(extensions ?? null);
}

export async function saveRunFile(runId: string, filename: string): Promise<string | null> {
  const api = getBridge();
  if (!api?.save_run_file) return null;
  return api.save_run_file(runId, filename);
}

export async function saveTextFile(defaultName: string, content: string): Promise<string | null> {
  const api = getBridge();
  if (!api?.save_text_file) return null;
  return api.save_text_file(defaultName, content);
}

export async function openRunFolder(runId: string): Promise<boolean> {
  const api = getBridge();
  if (!api?.open_run_folder) return false;
  return api.open_run_folder(runId);
}

export function openExternal(url: string): boolean {
  const api = getBridge();
  if (api?.open_external) {
    void api.open_external(url);
    return true;
  }
  return false;
}

export function syncTitleBarTheme(theme: "system" | "light" | "dark"): void {
  const api = getBridge();
  if (!api?.set_title_bar_theme) return;
  const dark =
    theme === "dark" ||
    (theme === "system" &&
      typeof window !== "undefined" &&
      window.matchMedia?.("(prefers-color-scheme: dark)").matches);
  void api.set_title_bar_theme(dark);
}
