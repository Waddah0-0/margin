/**
 * Per-agent unsaved form drafts, kept in localStorage so switching to Settings or another
 * page never loses the URL, file path, options or model override the user already entered.
 */
import type { RunModel } from "../form/ModelChoice";
import type { FormValues } from "../form/schema";

export interface AgentDraft {
  values: FormValues;
  runModel?: RunModel | null;
}

const PREFIX = "margin.draft.";

export function loadDraft(agentId: string): AgentDraft | null {
  try {
    const raw = localStorage.getItem(`${PREFIX}${agentId}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object") return null;
    const record = parsed as Record<string, unknown>;
    if (!record.values || typeof record.values !== "object") return null;
    return {
      values: record.values as FormValues,
      runModel: (record.runModel as RunModel | null | undefined) ?? null,
    };
  } catch {
    return null;
  }
}

export function saveDraft(agentId: string, draft: AgentDraft): void {
  try {
    localStorage.setItem(`${PREFIX}${agentId}`, JSON.stringify(draft));
  } catch {
    // storage unavailable or quota exceeded
  }
}

export function clearDraft(agentId: string): void {
  try {
    localStorage.removeItem(`${PREFIX}${agentId}`);
  } catch {
    // ignore
  }
}
