/**
 * Dedicated result view for Secret Leaks: severity counters, Active-in-HEAD vs git-history
 * triage, file/rule grouping, search, per-rule remediation, and one-click false-positive
 * allowlist re-run.
 */
import { useMemo, useState } from "react";
import { useNavigate } from "react-router";
import { Block } from "../../components/Block";
import { Button } from "../../components/Button";
import { Icon } from "../../components/Icon";
import { ExportButtons, GenericResult, ResultFooter, ResultLayout, StatusBanner } from "../GenericResult";
import type { ResultViewProps } from "../registry";
import styles from "./secrets.module.css";
import {
  asSecretsData,
  escapeRegex,
  remediationFor,
  type SecretLeaksData,
  type SecretMatch,
  type Severity,
} from "./types";

type ScopeFilter = "all" | "active" | "history";
type GroupBy = "file" | "rule" | "flat";

function isActive(m: SecretMatch): boolean {
  return m.source === "workspace" || m.in_head === true;
}

function MatchRow({ match, onIgnore }: { match: SecretMatch; onIgnore: (match: SecretMatch) => void }) {
  const active = isActive(match);
  const loc = match.line ? `${match.file_path}:${match.line}` : match.file_path;
  const advice = remediationFor(match.rule_id, match.source);
  return (
    <li className={styles.row}>
      <div className={styles.rowTop}>
        <span className="tag" data-tone={match.severity === "high" ? "red" : undefined}>
          {match.severity}
        </span>
        <span className={styles.ruleName}>{match.rule_name}</span>
        <span className="tag" data-tone={active ? "red" : "blue"}>
          {active ? "Active in HEAD" : "History only"}
        </span>
        {match.entropy != null && (
          <span className={styles.entropy} title="Shannon entropy">
            H={match.entropy.toFixed(2)}
          </span>
        )}
      </div>
      <div className={styles.rowMeta}>
        <code className={styles.loc}>{loc}</code>
        {match.commit_sha && <span className={styles.commit}>commit {match.commit_sha.slice(0, 10)}</span>}
      </div>
      <div className={styles.previewRow}>
        <code className={styles.preview}>{match.redacted_preview}</code>
        <Button
          variant="text"
          size="s"
          onClick={() => onIgnore(match)}
          title="Open Secret Leaks with this path added to allowlist_patterns"
        >
          Allowlist &amp; re-run
        </Button>
      </div>
      <p className={styles.remediation}>{advice}</p>
    </li>
  );
}

function SecretsView({ run, result, data }: ResultViewProps & { data: SecretLeaksData }) {
  const navigate = useNavigate();
  const [sevFilter, setSevFilter] = useState<Severity | "all">("all");
  const [scopeFilter, setScopeFilter] = useState<ScopeFilter>("all");
  const [groupBy, setGroupBy] = useState<GroupBy>("file");
  const [query, setQuery] = useState("");

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return data.matches.filter((m) => {
      if (sevFilter !== "all" && m.severity !== sevFilter) return false;
      if (scopeFilter === "active" && !isActive(m)) return false;
      if (scopeFilter === "history" && isActive(m)) return false;
      if (q) {
        const hay =
          `${m.file_path} ${m.rule_name} ${m.rule_id} ${m.redacted_preview} ${m.commit_sha ?? ""}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [data.matches, sevFilter, scopeFilter, query]);

  const groups = useMemo(() => {
    if (groupBy === "flat") return [["All findings", filtered] as const];
    const map = new Map<string, SecretMatch[]>();
    for (const m of filtered) {
      const key = groupBy === "file" ? m.file_path : m.rule_name;
      const list = map.get(key) ?? [];
      list.push(m);
      map.set(key, list);
    }
    return [...map.entries()];
  }, [filtered, groupBy]);

  const handleIgnore = (match: SecretMatch) => {
    const existing = Array.isArray(run.input?.allowlist_patterns)
      ? (run.input.allowlist_patterns as string[])
      : [];
    const pattern = escapeRegex(match.file_path);
    const nextAllowlist = existing.includes(pattern) ? existing : [...existing, pattern];
    navigate("/agents/secret-leaks", {
      state: { ...(run.input ?? {}), allowlist_patterns: nextAllowlist },
      viewTransition: true,
    });
  };

  const high = data.counts_by_severity.high ?? 0;
  const medium = data.counts_by_severity.medium ?? 0;
  const low = data.counts_by_severity.low ?? 0;
  const activeCount = data.matches.filter(isActive).length;
  const historyOnlyCount = data.matches.length - activeCount;

  return (
    <ResultLayout>
      <StatusBanner result={result} />

      <Block
        label="Summary"
        tone={high > 0 ? "red" : data.total_matches === 0 ? "blue" : undefined}
        note={
          <>
            <span>{data.files_scanned.toLocaleString("en-US")} files scanned</span>
            <span>{data.commits_scanned.toLocaleString("en-US")} commits scanned</span>
          </>
        }
      >
        {data.total_matches === 0 ? (
          <div className={styles.cleanState}>
            <Icon name="check" size={18} />
            <div>
              <p className={styles.cleanTitle}>No leaked secrets detected</p>
              <p className={styles.cleanSub}>
                Checked {data.files_scanned.toLocaleString("en-US")} files
                {data.commits_scanned > 0
                  ? ` and ${data.commits_scanned.toLocaleString("en-US")} commits`
                  : ""}{" "}
                in <code>{data.target}</code>.
              </p>
            </div>
          </div>
        ) : (
          <>
            <dl className={styles.metrics}>
              <div data-tone={high > 0 ? "red" : undefined}>
                <dt>High</dt>
                <dd>{high}</dd>
              </div>
              <div>
                <dt>Medium</dt>
                <dd>{medium}</dd>
              </div>
              <div>
                <dt>Low</dt>
                <dd>{low}</dd>
              </div>
              <div data-tone={activeCount > 0 ? "red" : undefined}>
                <dt>Active in HEAD</dt>
                <dd>{activeCount}</dd>
              </div>
              <div>
                <dt>History only</dt>
                <dd>{historyOnlyCount}</dd>
              </div>
            </dl>
            <p className={styles.noteLine}>
              Previews are always redacted. Rotate exposed credentials even if they only appear in git
              history.
            </p>
          </>
        )}
        <ExportButtons run={run} result={result} />
      </Block>

      {data.matches.length > 0 && (
        <Block
          label="Findings"
          count={filtered.length}
          note={
            filtered.length === data.matches.length
              ? `${data.rules_triggered.length} rules triggered`
              : `Showing ${filtered.length} of ${data.matches.length}`
          }
        >
          <div className={styles.toolbar}>
            <input
              type="search"
              className={styles.search}
              value={query}
              placeholder="Search files, rules, commits, or previews…"
              aria-label="Search secret findings"
              onChange={(e) => setQuery(e.target.value)}
            />
            <div className={styles.segmented}>
              {(["all", "high", "medium", "low"] as const).map((sev) => (
                <button
                  key={sev}
                  type="button"
                  aria-pressed={sevFilter === sev}
                  onClick={() => setSevFilter(sev)}
                >
                  {sev === "all" ? "All severities" : sev}
                </button>
              ))}
            </div>
            <div className={styles.segmented}>
              {(
                [
                  ["all", "All"],
                  ["active", "Active in HEAD"],
                  ["history", "History only"],
                ] as const
              ).map(([scope, label]) => (
                <button
                  key={scope}
                  type="button"
                  aria-pressed={scopeFilter === scope}
                  onClick={() => setScopeFilter(scope)}
                >
                  {label}
                </button>
              ))}
            </div>
            <div className={styles.segmented}>
              {(
                [
                  ["file", "By file"],
                  ["rule", "By rule"],
                  ["flat", "Flat"],
                ] as const
              ).map(([mode, label]) => (
                <button
                  key={mode}
                  type="button"
                  aria-pressed={groupBy === mode}
                  onClick={() => setGroupBy(mode)}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          {filtered.length === 0 ? (
            <p className={styles.empty}>No findings match the current filters.</p>
          ) : (
            <div className={styles.groups}>
              {groups.map(([groupName, items]) => (
                <section key={groupName} className={styles.group}>
                  {groupBy !== "flat" && (
                    <h3 className={styles.groupHead}>
                      <code>{groupName}</code>
                      <span>{items.length}</span>
                    </h3>
                  )}
                  <ul className={styles.list}>
                    {items.map((m) => (
                      <MatchRow
                        key={`${m.rule_id}-${m.file_path}-${m.line ?? "x"}-${m.commit_sha ?? "ws"}-${m.redacted_preview}`}
                        match={m}
                        onIgnore={handleIgnore}
                      />
                    ))}
                  </ul>
                </section>
              ))}
            </div>
          )}
        </Block>
      )}

      <ResultFooter result={result} />
    </ResultLayout>
  );
}

export function SecretsResult(props: ResultViewProps) {
  const data = props.result.status === "error" ? null : asSecretsData(props.result.data);
  if (!data) return <GenericResult {...props} />;
  return <SecretsView {...props} data={data} />;
}
