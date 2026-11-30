import { type CSSProperties, type ReactNode, useState } from "react";
import {
  type AgentResult,
  type Answer,
  type Evidence,
  type Finding,
  type RunView,
  runFileUrl,
} from "../api/client";
import { Block } from "../components/Block";
import { AnchorButton, Button } from "../components/Button";
import { Icon } from "../components/Icon";
import { openRunFolder, saveRunFile, saveTextFile, useDesktop } from "../lib/desktop";
import { download, duration, fileSize } from "../lib/format";
import styles from "./GenericResult.module.css";
import { JsonTree } from "./JsonTree";
import { toMarkdown } from "./markdown";
import type { ResultViewProps } from "./registry";

/*
 * The generic viewer is built from pieces that custom views reuse: the status banner, the
 * export buttons, finding rows, warnings, run details and the raw JSON.
 */

function ScoreMeter({ value }: { value: number }) {
  const unit = value >= 0 && value <= 1;
  return (
    <span className={styles.score} title={`Score ${value}`}>
      {unit && (
        <span className={styles.meter} style={{ "--v": value } as CSSProperties}>
          <span />
        </span>
      )}
      <span className={styles.scoreText}>{unit ? value.toFixed(2) : value}</span>
    </span>
  );
}

/**
 * A weight in [-1, 1] as a bar growing from the centre: right and red when it counts for,
 * left and blue when it counts against.
 */
export function WeightBar({ weight }: { weight: number }) {
  const clamped = Math.max(-1, Math.min(1, weight));
  return (
    <span
      className={styles.weight}
      data-sign={clamped >= 0 ? "pos" : "neg"}
      style={{ "--w": Math.abs(clamped) } as CSSProperties}
      title={`Weight ${weight >= 0 ? "+" : ""}${weight.toFixed(2)}`}
    >
      <span className={styles.weightBar} />
      <span className={styles.weightText}>
        {weight >= 0 ? "+" : "−"}
        {Math.abs(weight).toFixed(2)}
      </span>
    </span>
  );
}

export function EvidenceRow({ evidence }: { evidence: Evidence }) {
  return (
    <li className={styles.evidence}>
      <span className={styles.kind}>{evidence.kind}</span>
      <div className={styles.evidenceBody}>
        {evidence.location && <code className={styles.location}>{evidence.location}</code>}
        <p>{evidence.detail}</p>
      </div>
      {evidence.weight !== null && evidence.weight !== undefined && <WeightBar weight={evidence.weight} />}
    </li>
  );
}

export function FindingCard({ finding, open }: { finding: Finding; open: boolean }) {
  const evidence = finding.evidence ?? [];
  return (
    <details className={styles.finding} open={open || undefined}>
      <summary className={styles.findingHead} data-static={evidence.length === 0 || undefined}>
        <div className={styles.findingTitle}>
          <h3>{finding.title}</h3>
          <p>{finding.summary}</p>
        </div>
        {finding.severity_or_score !== null && finding.severity_or_score !== undefined && (
          <ScoreMeter value={finding.severity_or_score} />
        )}
        {evidence.length > 0 && (
          <span className={styles.evidenceCount}>
            {evidence.length} {evidence.length === 1 ? "piece" : "pieces"} of evidence
            <Icon name="chevronRight" size={12} className={styles.chevron} />
          </span>
        )}
      </summary>
      {evidence.length > 0 && (
        <ul className={styles.evidenceList}>
          {evidence.map((ev, i) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: a fixed list that never reorders
            <EvidenceRow key={`${ev.kind}-${ev.location}-${i}`} evidence={ev} />
          ))}
        </ul>
      )}
    </details>
  );
}

const BANNER = {
  partial: {
    title: "Partial result",
    text: "Some of the work was skipped. The warnings below say what.",
  },
  error: { title: "The run failed", text: "" },
} as const;

export function StatusBanner({ result }: { result: AgentResult }) {
  if (result.status === "ok") return null;
  const banner = BANNER[result.status];
  return (
    <Block label={banner.title} tone="red">
      <p className={styles.banner} data-status={result.status} role="status">
        {result.status === "error" ? result.error : banner.text}
      </p>
    </Block>
  );
}

export function ExportButtons({ run, result }: { run: RunView; result: AgentResult }) {
  const desktop = useDesktop();
  const [savedKey, setSavedKey] = useState<string | null>(null);
  const base = `${result.agent_id}-${run.run_id.slice(0, 8)}`;
  const files = run.files ?? [];

  const markSaved = (key: string) => {
    setSavedKey(key);
    window.setTimeout(() => setSavedKey((k) => (k === key ? null : k)), 1800);
  };

  const handleSaveRunFile = async (name: string) => {
    const saved = await saveRunFile(run.run_id, name);
    if (saved) markSaved(`file:${name}`);
  };

  const handleSaveText = async (key: string, filename: string, content: string, mime: string) => {
    if (desktop && window.pywebview?.api?.save_text_file) {
      const saved = await saveTextFile(filename, content);
      if (saved) markSaved(key);
      return;
    }
    download(filename, content, mime);
  };

  return (
    <div className={styles.exports}>
      {/* files the run wrote (a cleaned table, ...) come first: they are the run's own output */}
      {files.map((f) =>
        desktop && window.pywebview?.api?.save_run_file ? (
          <Button
            key={f.name}
            variant="outlined"
            size="s"
            icon={savedKey === `file:${f.name}` ? "check" : "download"}
            onClick={() => void handleSaveRunFile(f.name)}
            title={`Save ${f.name} (${fileSize(f.size)})`}
          >
            {savedKey === `file:${f.name}` ? "Saved" : f.name}
          </Button>
        ) : (
          <AnchorButton
            key={f.name}
            variant="outlined"
            size="s"
            icon="download"
            href={runFileUrl(run.run_id, f.name)}
            download={f.name}
            title={`${f.name}, ${fileSize(f.size)}`}
          >
            {f.name}
          </AnchorButton>
        ),
      )}
      {desktop && files.length > 0 && (
        <Button
          variant="outlined"
          size="s"
          icon="folder"
          onClick={() => void openRunFolder(run.run_id)}
          title="Open output folder in Explorer"
        >
          Open folder
        </Button>
      )}
      <Button
        variant="outlined"
        size="s"
        icon={savedKey === "json" ? "check" : "download"}
        onClick={() =>
          void handleSaveText(
            "json",
            `${base}.json`,
            `${JSON.stringify(result, null, 2)}\n`,
            "application/json",
          )
        }
      >
        {savedKey === "json" ? "Saved" : "JSON"}
      </Button>
      <Button
        variant="outlined"
        size="s"
        icon={savedKey === "md" ? "check" : "download"}
        onClick={() => void handleSaveText("md", `${base}.md`, toMarkdown(result), "text/markdown")}
      >
        {savedKey === "md" ? "Saved" : "Markdown"}
      </Button>
      <Button
        variant="text"
        size="s"
        icon="copy"
        onClick={() => navigator.clipboard?.writeText(toMarkdown(result))}
      >
        Copy as Markdown
      </Button>
    </div>
  );
}

/** A part of a result: its title in the margin, its content beside it. */
export function Section({
  title,
  count,
  note,
  children,
}: {
  title: string;
  count?: number;
  note?: ReactNode;
  children: ReactNode;
}) {
  return (
    <Block label={title} count={count} note={note}>
      {children}
    </Block>
  );
}

export function FindingList({ findings }: { findings: Finding[] }) {
  return (
    <div className={styles.findings}>
      {findings.map((f, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: a fixed list that never reorders
        <FindingCard key={`${f.title}-${i}`} finding={f} open={findings.length <= 2} />
      ))}
    </div>
  );
}

export function WarningList({ warnings }: { warnings: string[] }) {
  return (
    <ul className={styles.warnings}>
      {warnings.map((w, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: a fixed list that never reorders
        <li key={`${i}-${w}`}>{w}</li>
      ))}
    </ul>
  );
}

export function RunDetails({ result }: { result: AgentResult }) {
  const meta = result.metadata;
  const usage = meta?.usage;
  const details: [string, string][] = [];
  if (meta?.duration_s !== null && meta?.duration_s !== undefined)
    details.push(["Duration", duration(meta.duration_s)]);
  if (meta?.model) details.push(["Model", meta.model]);
  if (usage?.llm_calls) {
    details.push(["Model calls", String(usage.llm_calls)]);
    details.push([
      "Tokens in / out",
      `${usage.input_tokens.toLocaleString("en-US")} / ${usage.output_tokens.toLocaleString("en-US")}`,
    ]);
    if (usage.cost_usd) details.push(["Estimated cost", `$${usage.cost_usd.toFixed(4)}`]);
  }
  details.push(["Agent version", result.agent_version]);
  return (
    <dl className={styles.details}>
      {details.map(([label, value]) => (
        <div key={label} className={styles.detail}>
          <dt>{label}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  );
}

export function RawResult({ result }: { result: AgentResult }) {
  return (
    <Block label="Raw result" note="Everything the agent returned, as JSON">
      <details className={styles.raw}>
        <summary className={styles.rawHead}>
          <Icon name="chevronRight" size={14} className={styles.chevron} />
          <span>Show the JSON</span>
        </summary>
        <div className={styles.rawBody}>
          <JsonTree value={result} openDepth={1} />
        </div>
      </details>
    </Block>
  );
}

export const ANSWERED_BY: Record<Answer["source"], string> = {
  user: "You",
  preset: "The run's input",
  default: "Default, not confirmed",
};

/** The questions the agent asked during the run, and how each was answered. */
export function AnswerList({ answers }: { answers: Answer[] }) {
  return (
    <ul className={styles.answers}>
      {answers.map((a) => (
        <li key={a.question_id} className={styles.answer}>
          <span className={styles.asked}>{a.prompt}</span>
          <span className={styles.answered}>
            {a.label}{" "}
            <span className={`tag ${styles.by}`} data-tone={a.source === "default" ? "red" : undefined}>
              {ANSWERED_BY[a.source]}
            </span>
          </span>
        </li>
      ))}
    </ul>
  );
}

/** The closing sections every view ends with: warnings, answers, run details, raw JSON. */
export function ResultFooter({ result }: { result: AgentResult }) {
  const warnings = result.warnings ?? [];
  const answers = result.metadata?.answers ?? [];
  return (
    <>
      {warnings.length > 0 && (
        <Section title="Warnings" count={warnings.length}>
          <WarningList warnings={warnings} />
        </Section>
      )}
      {answers.length > 0 && (
        <Section title="Answers" count={answers.length} note="What the agent asked, and who answered">
          <AnswerList answers={answers} />
        </Section>
      )}
      <Section title="Run details">
        <RunDetails result={result} />
      </Section>
      <RawResult result={result} />
    </>
  );
}

export function ResultLayout({ children }: { children: ReactNode }) {
  return <div className={styles.result}>{children}</div>;
}

/** The viewer every agent gets: summary, findings with evidence, warnings, metadata, raw data. */
export function GenericResult({ run, result }: ResultViewProps) {
  const findings = result.findings ?? [];
  return (
    <ResultLayout>
      <StatusBanner result={result} />
      <Block label="Summary">
        <p className={styles.summaryText}>{result.summary}</p>
        <ExportButtons run={run} result={result} />
      </Block>
      {findings.length > 0 && (
        <Section title="Findings" count={findings.length}>
          <FindingList findings={findings} />
        </Section>
      )}
      <ResultFooter result={result} />
    </ResultLayout>
  );
}
