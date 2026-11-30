/**
 * Follow-up Data Chat on a finished Data Storyteller run: ask plain-English questions or
 * read-only SQL against the cleaned CSV (evaluated in DuckDB) and get verified answers
 * with inline charts and tables.
 */
import { type FormEvent, type KeyboardEvent, useMemo, useState } from "react";
import { ApiError, api, call, type RunView } from "../../api/client";
import { Block } from "../../components/Block";
import { Button } from "../../components/Button";
import { Icon } from "../../components/Icon";
import { ChartFigure } from "./charts";
import styles from "./DataChat.module.css";
import type { Chart, StorytellerData } from "./types";

interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  sql?: string | null;
  columns?: string[];
  rows?: unknown[][];
  rowCount?: number;
  chart?: Chart | null;
  model?: string | null;
}

function starterQuestions(data: StorytellerData): string[] {
  const usable = data.columns.filter((c) => !c.personal);
  const measure =
    usable.find((c) => c.role === "measure" && c.aggregation === "sum") ??
    usable.find((c) => c.role === "measure");
  const category = usable.find((c) => c.role === "category" && c.distinct >= 2 && c.distinct <= 30);
  const dateCol = usable.find((c) => c.role === "time");

  const prompts: string[] = [];
  if (measure && category) {
    prompts.push(`Top 10 ${category.name} by ${measure.name}`);
  }
  if (measure && dateCol) {
    prompts.push(`Show ${measure.name} trend over time`);
  }
  if (category && !measure) {
    prompts.push(`Count rows by ${category.name}`);
  }
  if (usable.some((c) => c.missing > 0)) {
    prompts.push("Which columns have missing values?");
  }
  if (measure) {
    prompts.push(`Summarize ${measure.name} (total, average, min, max)`);
  }
  return prompts.slice(0, 4);
}

export function DataChat({ run, data }: { run: RunView; data: StorytellerData }) {
  const hasCleanCsv = (run.files ?? []).some((f) => f.name.endsWith(".clean.csv"));
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string>();
  const starters = useMemo(() => starterQuestions(data), [data]);

  if (!hasCleanCsv) return null;

  const send = async (text: string) => {
    const trimmed = text.trim();
    if (!trimmed || sending) return;
    setError(undefined);
    setDraft("");
    const userMsg: ChatMessage = { id: `u-${Date.now()}`, role: "user", content: trimmed };
    const nextHistory = [...messages, userMsg];
    setMessages(nextHistory);
    setSending(true);
    try {
      const res = await call(
        api.POST("/runs/{run_id}/chat", {
          params: { path: { run_id: run.run_id } },
          body: {
            message: trimmed,
            history: messages.slice(-10).map((m) => ({ role: m.role, content: m.content })),
          },
        }),
      );
      const chart: Chart | null = res.chart
        ? {
            kind: res.chart.kind,
            title: res.chart.title,
            fact_id: res.chart.fact_id ?? "",
            format: res.chart.format ?? "number",
            unit: res.chart.unit ?? null,
            points: res.chart.points,
            note: res.chart.note ?? null,
          }
        : null;
      setMessages((prev) => [
        ...prev,
        {
          id: `a-${Date.now()}`,
          role: "assistant",
          content: res.reply,
          sql: res.sql,
          columns: res.columns,
          rows: res.rows,
          rowCount: res.row_count,
          chart,
          model: res.model,
        },
      ]);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : (err as Error).message);
    } finally {
      setSending(false);
    }
  };

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    void send(draft);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      void send(draft);
    }
  };

  return (
    <Block
      label="Ask the data"
      note={
        <>
          <p>Computed in DuckDB</p>
          <p>Ask in plain English or SELECT SQL</p>
        </>
      }
    >
      <section className={styles.wrap} aria-label="Ask the data">
        {messages.length === 0 && starters.length > 0 && (
          <div className={styles.starters}>
            <p className={styles.hint}>Try a question to explore, slice, or chart the cleaned table:</p>
            <div className={styles.chips}>
              {starters.map((prompt) => (
                <button
                  key={prompt}
                  type="button"
                  className={styles.chip}
                  onClick={() => void send(prompt)}
                  disabled={sending}
                >
                  {prompt}
                </button>
              ))}
            </div>
          </div>
        )}

        {messages.length > 0 && (
          <div className={styles.thread}>
            {messages.map((msg) => (
              <article key={msg.id} className={styles.msg} data-role={msg.role}>
                <header className={styles.msgHead}>
                  <span className={styles.role}>{msg.role === "user" ? "You" : "margin"}</span>
                  {msg.role === "assistant" && (
                    <span className={styles.meta}>{msg.model ? `${msg.model} + DuckDB` : "DuckDB"}</span>
                  )}
                </header>
                <p className={msg.role === "assistant" ? styles.reply : styles.prompt}>{msg.content}</p>
                {msg.chart && (
                  <div className={styles.chartWrap}>
                    <ChartFigure chart={msg.chart} />
                  </div>
                )}
                {msg.columns && msg.columns.length > 0 && msg.rows && msg.rows.length > 0 && (
                  <details className={styles.details} open={!msg.chart || undefined}>
                    <summary>
                      Data table ({msg.rows.length}
                      {msg.rowCount && msg.rowCount > msg.rows.length ? "+" : ""} rows)
                    </summary>
                    <div className={styles.tableWrap}>
                      <table className={styles.table}>
                        <thead>
                          <tr>
                            {msg.columns.map((col) => (
                              <th key={col} scope="col">
                                {col}
                              </th>
                            ))}
                          </tr>
                        </thead>
                        <tbody>
                          {msg.rows.slice(0, 25).map((row, rIdx) => (
                            // biome-ignore lint/suspicious/noArrayIndexKey: static query result rows
                            <tr key={rIdx}>
                              {row.map((cell, cIdx) => (
                                // biome-ignore lint/suspicious/noArrayIndexKey: static query result cells
                                <td key={cIdx}>{cell === null || cell === undefined ? "—" : String(cell)}</td>
                              ))}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </details>
                )}
                {msg.sql && (
                  <details className={styles.details}>
                    <summary>SQL query</summary>
                    <pre className={styles.sql}>{msg.sql}</pre>
                  </details>
                )}
              </article>
            ))}
          </div>
        )}

        {error && (
          <p className={styles.error} role="alert">
            <Icon name="error" size={14} />
            <span>{error}</span>
          </p>
        )}

        <form className={styles.composer} onSubmit={onSubmit}>
          <textarea
            className={styles.input}
            rows={2}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={onKeyDown}
            placeholder="Ask a follow-up question (e.g. 'Top 10 products by profit') or run a SELECT query…"
            aria-label="Ask a question about the cleaned data"
            disabled={sending}
          />
          <div className={styles.composerActions}>
            <Button
              type="submit"
              size="s"
              icon={sending ? "spinner" : "enter"}
              disabled={sending || !draft.trim()}
            >
              {sending ? "Querying" : "Ask"}
            </Button>
            {messages.length > 0 && (
              <Button
                variant="text"
                size="s"
                onClick={() => {
                  setMessages([]);
                  setError(undefined);
                }}
                disabled={sending}
              >
                Clear
              </Button>
            )}
          </div>
        </form>
      </section>
    </Block>
  );
}
