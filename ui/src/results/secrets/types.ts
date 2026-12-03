/**
 * The Secret Leaks agent's `data` (SecretLeaksOutput), as its result view uses it.
 */
export type Severity = "high" | "medium" | "low";
export type FindingSource = "workspace" | "git_history";

export interface SecretMatch {
  rule_id: string;
  rule_name: string;
  severity: Severity;
  source: FindingSource;
  file_path: string;
  line?: number | null;
  commit_sha?: string | null;
  in_head?: boolean | null;
  redacted_preview: string;
  entropy?: number | null;
}

export interface SecretLeaksData {
  target: string;
  total_matches: number;
  counts_by_severity: Record<Severity, number>;
  workspace_matches: number;
  git_history_matches: number;
  files_scanned: number;
  commits_scanned: number;
  rules_triggered: string[];
  matches: SecretMatch[];
  files?: string[];
}

export function asSecretsData(data: unknown): SecretLeaksData | null {
  if (!data || typeof data !== "object") return null;
  const d = data as Partial<SecretLeaksData>;
  if (typeof d.total_matches !== "number" || !Array.isArray(d.matches)) return null;
  if (!d.counts_by_severity || typeof d.counts_by_severity !== "object") return null;
  return d as SecretLeaksData;
}

export function remediationFor(ruleId: string, source: FindingSource): string {
  const r = ruleId.toLowerCase();
  let base: string;
  if (r.includes("aws")) {
    base = "Deactivate and delete this IAM access key in AWS, then issue a replacement.";
  } else if (r.includes("github") || r.includes("ghp") || r.includes("gho")) {
    base = "Revoke this token in GitHub Settings → Developer settings and generate a new one.";
  } else if (r.includes("gitlab")) {
    base = "Revoke this personal access token in GitLab Preferences → Access Tokens.";
  } else if (r.includes("pypi")) {
    base = "Remove this API token in PyPI Account Settings and create a new scoped token.";
  } else if (r.includes("npm")) {
    base = "Revoke this access token in npm Access Tokens and generate a replacement.";
  } else if (r.includes("huggingface")) {
    base = "Revoke this token in Hugging Face Settings → Access Tokens.";
  } else if (r.includes("slack_webhook")) {
    base = "Revoke and regenerate this incoming webhook URL in your Slack app settings.";
  } else if (r.includes("stripe_webhook")) {
    base = "Roll this webhook signing secret in the Stripe Developers → Webhooks dashboard.";
  } else if (r.includes("sendgrid")) {
    base = "Delete this key in SendGrid Settings → API Keys and issue a new one.";
  } else if (r.includes("openai") || r.includes("anthropic") || r.includes("stripe") || r.includes("slack")) {
    base = "Revoke this API key in the provider dashboard and load the replacement from an env var.";
  } else if (r.includes("pem") || r.includes("private_key")) {
    base = "Revoke the associated certificate or SSH key and generate a fresh keypair.";
  } else if (r.includes("db") || r.includes("postgres") || r.includes("mysql") || r.includes("mongo")) {
    base = "Rotate the database credentials immediately and inject the connection string via env vars.";
  } else {
    base = "Rotate the credential immediately and move it into environment variables or a secret manager.";
  }
  if (source === "git_history") {
    return `${base} Rewrite git history (for example with git filter-repo) before force-pushing if the repo is shared.`;
  }
  return base;
}

/** Escape a literal string so it can be appended safely to `allowlist_patterns`. */
export function escapeRegex(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
