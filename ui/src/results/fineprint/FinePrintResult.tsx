/**
 * Dedicated result view for Fine Print: plain-English margin notes anchored to exact
 * verbatim quotes in the document, extracted dates & figures, missing protections, and
 * an interactive pre-signing question checklist.
 */
import { useMemo, useState } from "react";
import { Block } from "../../components/Block";
import { Button } from "../../components/Button";
import { CopyButton } from "../../components/CopyButton";
import { Icon } from "../../components/Icon";
import { ExportButtons, GenericResult, ResultFooter, ResultLayout, StatusBanner } from "../GenericResult";
import type { ResultViewProps } from "../registry";
import styles from "./fineprint.module.css";
import {
  asFinePrintData,
  type Clause,
  type FinePrintData,
  formatChecklistForCopy,
  highlightQuotes,
  type MarginNote,
  type TermKind,
} from "./types";

type ToneFilter = "all" | "red" | "blue";
type ViewMode = "document" | "notes";

function severityTag(note: MarginNote): { label: string; tone?: "red" | "blue" } {
  if (note.tone === "blue") return { label: "checked", tone: "blue" };
  return { label: note.severity, tone: note.severity === "high" ? "red" : undefined };
}

function ClauseText({ clause, notes }: { clause: Clause; notes: MarginNote[] }) {
  if (clause.is_heading && notes.length === 0) {
    return <h3 className={styles.clauseHeadingText}>{clause.text}</h3>;
  }
  const segments = highlightQuotes(clause.text, notes);
  return (
    <p className={styles.clauseText}>
      {segments.map((seg) =>
        seg.tone === "red" ? (
          <mark key={`${clause.id}-${seg.offset}`} className={styles.markRed}>
            {seg.text}
          </mark>
        ) : seg.tone === "blue" ? (
          <mark key={`${clause.id}-${seg.offset}`} className={styles.markBlue}>
            {seg.text}
          </mark>
        ) : (
          <span key={`${clause.id}-${seg.offset}`}>{seg.text}</span>
        ),
      )}
    </p>
  );
}

function SideNote({ note }: { note: MarginNote }) {
  const sev = severityTag(note);
  return (
    <div className={styles.sideNote}>
      <div className={styles.noteTop}>
        <span className="tag" data-tone={note.tone === "blue" ? "blue" : "red"}>
          {note.margin_tag}
        </span>
        <span className="tag" data-tone={sev.tone}>
          {sev.label}
        </span>
        {note.source === "model" && <span className="tag">model</span>}
      </div>
      <div className={styles.noteTitle}>{note.title}</div>
      <p className={styles.noteBody}>{note.explanation}</p>
      <p className={styles.noteWhy}>{note.why_it_matters}</p>
      {note.suggested_question && (
        <div className={styles.askBox}>
          <div className={styles.askLabel}>
            <span>Ask before signing</span>
            <CopyButton text={note.suggested_question} label="Copy" />
          </div>
          <span>{note.suggested_question}</span>
        </div>
      )}
    </div>
  );
}

function FinePrintView({ run, result, data }: ResultViewProps & { data: FinePrintData }) {
  const [toneFilter, setToneFilter] = useState<ToneFilter>("all");
  const [viewMode, setViewMode] = useState<ViewMode>("document");
  const [showFullDoc, setShowFullDoc] = useState(false);
  const [query, setQuery] = useState("");
  const [termKind, setTermKind] = useState<TermKind | "all">("all");
  const [showAllTerms, setShowAllTerms] = useState(false);
  const [activeClauseId, setActiveClauseId] = useState<string | null>(null);
  const [checkedIds, setCheckedIds] = useState<Set<string>>(() => new Set());

  const notesByClause = useMemo(() => {
    const map = new Map<string, MarginNote[]>();
    for (const note of data.notes) {
      const list = map.get(note.clause_id) ?? [];
      list.push(note);
      map.set(note.clause_id, list);
    }
    return map;
  }, [data.notes]);

  const filteredNotes = useMemo(() => {
    const q = query.trim().toLowerCase();
    return data.notes.filter((n) => {
      if (toneFilter !== "all" && n.tone !== toneFilter) return false;
      if (q) {
        const hay = `${n.title} ${n.margin_tag} ${n.quote} ${n.explanation} ${n.why_it_matters} ${
          n.section ?? ""
        } ${n.location}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [data.notes, toneFilter, query]);

  const filteredNotesByClause = useMemo(() => {
    const map = new Map<string, MarginNote[]>();
    for (const note of filteredNotes) {
      const list = map.get(note.clause_id) ?? [];
      list.push(note);
      map.set(note.clause_id, list);
    }
    return map;
  }, [filteredNotes]);

  const visibleClauses = useMemo(() => {
    const q = query.trim().toLowerCase();
    return data.clauses.filter((c) => {
      const hasFilteredNote = filteredNotesByClause.has(c.id);
      if (!showFullDoc) {
        if (hasFilteredNote) return true;
        if (activeClauseId === c.id) return true;
        return false;
      }
      if (!q) return true;
      return (
        hasFilteredNote ||
        c.text.toLowerCase().includes(q) ||
        (c.section ?? "").toLowerCase().includes(q) ||
        c.location.toLowerCase().includes(q)
      );
    });
  }, [data.clauses, filteredNotesByClause, showFullDoc, query, activeClauseId]);

  const filteredTerms = useMemo(() => {
    if (termKind === "all") return data.key_terms;
    return data.key_terms.filter((t) => t.kind === termKind);
  }, [data.key_terms, termKind]);

  const shownTerms = showAllTerms ? filteredTerms : filteredTerms.slice(0, 12);

  const jumpToClause = (clauseId: string) => {
    setViewMode("document");
    if (!notesByClause.has(clauseId)) setShowFullDoc(true);
    setActiveClauseId(clauseId);
    window.requestAnimationFrame(() => {
      const el = document.getElementById(`fp-clause-${clauseId}`);
      el?.scrollIntoView({ behavior: "smooth", block: "center" });
    });
  };

  const toggleCheck = (id: string) => {
    setCheckedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const meta = data.document;
  const high = data.risk_counts.high ?? 0;
  const medium = data.risk_counts.medium ?? 0;
  const low = data.risk_counts.low ?? 0;
  const checked = data.risk_counts.checked ?? 0;
  const allQuestionsText = useMemo(() => formatChecklistForCopy(data), [data]);

  return (
    <ResultLayout>
      <StatusBanner result={result} />

      <Block
        label="Summary"
        tone={high > 0 ? "red" : checked > 0 ? "blue" : undefined}
        note={
          <>
            <span>{meta.filename}</span>
            <span>
              {meta.file_format}
              {meta.pages != null ? ` · ${meta.pages} pages` : ""}
            </span>
            <span>
              {meta.word_count.toLocaleString("en-US")} words · ~{meta.reading_minutes} min read
            </span>
            <span>{meta.party_side_label}</span>
          </>
        }
      >
        {data.caveat && (
          <div className={styles.caveat}>
            <Icon name="info" size={16} />
            <span>{data.caveat}</span>
          </div>
        )}

        <p className={styles.headline}>{data.summary_headline}</p>

        <dl className={styles.metrics}>
          <div data-tone={high > 0 ? "red" : undefined}>
            <dt>High risk</dt>
            <dd>{high}</dd>
          </div>
          <div>
            <dt>Medium risk</dt>
            <dd>{medium}</dd>
          </div>
          <div>
            <dt>Minor notes</dt>
            <dd>{low}</dd>
          </div>
          <div data-tone={data.missing_protections.length > 0 ? "red" : undefined}>
            <dt>Not mentioned</dt>
            <dd>{data.missing_protections.length}</dd>
          </div>
          <div data-tone={checked > 0 ? "blue" : undefined}>
            <dt>Checked protections</dt>
            <dd>{checked}</dd>
          </div>
        </dl>

        <ExportButtons run={run} result={result} />
      </Block>

      {data.key_terms.length > 0 && (
        <Block label="Key terms" count={filteredTerms.length} note="Extracted directly from the text">
          <div className={styles.toolbar}>
            <div className={styles.segmented}>
              {(
                [
                  ["all", "All"],
                  ["money", "Money"],
                  ["notice", "Notice"],
                  ["duration", "Duration"],
                  ["date", "Dates"],
                  ["percentage", "Rates"],
                  ["jurisdiction", "Law"],
                ] as const
              ).map(([kind, label]) => (
                <button
                  key={kind}
                  type="button"
                  aria-pressed={termKind === kind}
                  onClick={() => setTermKind(kind)}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          {shownTerms.length === 0 ? (
            <p className={styles.empty}>No extracted terms in this category.</p>
          ) : (
            <ul className={styles.termsList}>
              {shownTerms.map((t) => (
                <li key={t.id} className={styles.termRow}>
                  <span className={styles.termKind}>{t.kind}</span>
                  <span className={styles.termValue}>{t.value}</span>
                  <span className={styles.termContext} title={t.context}>
                    {t.context}
                  </span>
                  <button type="button" className={styles.jumpBtn} onClick={() => jumpToClause(t.clause_id)}>
                    {t.location}
                  </button>
                </li>
              ))}
            </ul>
          )}

          {filteredTerms.length > 12 && (
            <div className={styles.moreToggle}>
              <Button variant="text" size="s" onClick={() => setShowAllTerms((v) => !v)}>
                {showAllTerms ? "Show fewer terms" : `Show all ${filteredTerms.length} terms`}
              </Button>
            </div>
          )}
        </Block>
      )}

      <Block
        label="In the margin"
        count={filteredNotes.length}
        note={
          viewMode === "document"
            ? showFullDoc
              ? `Showing all ${visibleClauses.length} paragraphs`
              : `${visibleClauses.length} annotated paragraphs`
            : `${filteredNotes.length} notes`
        }
      >
        <div className={styles.toolbar}>
          <input
            type="search"
            className={styles.search}
            value={query}
            placeholder="Search clauses, quotes, or notes…"
            aria-label="Search clauses and margin notes"
            onChange={(e) => setQuery(e.target.value)}
          />
          <div className={styles.segmented}>
            {(
              [
                ["all", "All notes"],
                ["red", "Flagged"],
                ["blue", "Checked"],
              ] as const
            ).map(([tone, label]) => (
              <button
                key={tone}
                type="button"
                aria-pressed={toneFilter === tone}
                onClick={() => setToneFilter(tone)}
              >
                {label}
              </button>
            ))}
          </div>
          <div className={styles.segmented}>
            {(
              [
                ["document", "In document"],
                ["notes", "Notes list"],
              ] as const
            ).map(([mode, label]) => (
              <button
                key={mode}
                type="button"
                aria-pressed={viewMode === mode}
                onClick={() => setViewMode(mode)}
              >
                {label}
              </button>
            ))}
          </div>
          {viewMode === "document" && (
            <Button variant="outlined" size="s" onClick={() => setShowFullDoc((v) => !v)}>
              {showFullDoc ? "Annotated only" : `Full text (${data.clauses.length})`}
            </Button>
          )}
        </div>

        {viewMode === "document" ? (
          visibleClauses.length === 0 ? (
            <p className={styles.empty}>No clauses match the current filter.</p>
          ) : (
            <div className={styles.docList}>
              {visibleClauses.map((clause) => {
                const clauseNotes = filteredNotesByClause.get(clause.id) ?? [];
                return (
                  <article
                    key={clause.id}
                    id={`fp-clause-${clause.id}`}
                    className={styles.clauseRow}
                    data-active={activeClauseId === clause.id || undefined}
                  >
                    <div>
                      <div className={styles.clauseHead}>
                        <span className={styles.clauseLoc}>{clause.location}</span>
                        {clause.section && !clause.is_heading && (
                          <span className={styles.clauseSection}>{clause.section}</span>
                        )}
                      </div>
                      <ClauseText clause={clause} notes={clauseNotes} />
                    </div>
                    <aside className={styles.sideNotes} aria-label={`Notes for ${clause.location}`}>
                      {clauseNotes.length > 0 ? (
                        clauseNotes.map((note) => <SideNote key={note.id} note={note} />)
                      ) : (
                        <span className="faint body-s">No notes on this paragraph</span>
                      )}
                    </aside>
                  </article>
                );
              })}
            </div>
          )
        ) : filteredNotes.length === 0 ? (
          <p className={styles.empty}>No notes match the current filter.</p>
        ) : (
          <ul className={styles.notesList}>
            {filteredNotes.map((note) => {
              const sev = severityTag(note);
              return (
                <li
                  key={note.id}
                  className={styles.noteCard}
                  data-tone={note.tone === "blue" ? "blue" : "red"}
                >
                  <div className={styles.noteTop}>
                    <span className="tag" data-tone={note.tone === "blue" ? "blue" : "red"}>
                      {note.margin_tag}
                    </span>
                    <span className="tag" data-tone={sev.tone}>
                      {sev.label}
                    </span>
                    <span className={styles.noteTitle}>{note.title}</span>
                    <button
                      type="button"
                      className={styles.jumpBtn}
                      onClick={() => jumpToClause(note.clause_id)}
                    >
                      {note.location}
                    </button>
                  </div>
                  <blockquote className={styles.quote}>“{note.quote}”</blockquote>
                  <p className={styles.noteBody}>{note.explanation}</p>
                  <p className={styles.noteWhy}>{note.why_it_matters}</p>
                  {note.suggested_question && (
                    <div className={styles.askBox}>
                      <div className={styles.askLabel}>
                        <span>Ask before signing</span>
                        <CopyButton text={note.suggested_question} label="Copy" />
                      </div>
                      <span>{note.suggested_question}</span>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </Block>

      {data.missing_protections.length > 0 && (
        <Block
          label="Not mentioned"
          count={data.missing_protections.length}
          tone="red"
          note={`Expected for a ${meta.doc_type} review`}
        >
          <ul className={styles.missingList}>
            {data.missing_protections.map((miss) => (
              <li key={miss.id} className={styles.missingItem}>
                <div className={styles.noteTitle}>{miss.title}</div>
                <p className={styles.noteBody}>{miss.detail}</p>
                <div className={styles.askBox}>
                  <div className={styles.askLabel}>
                    <span>Suggested question</span>
                    <CopyButton text={miss.suggested_question} label="Copy" />
                  </div>
                  <span>{miss.suggested_question}</span>
                </div>
              </li>
            ))}
          </ul>
        </Block>
      )}

      {data.checklist.length > 0 && (
        <Block label="Before signing" count={data.checklist.length} note="Check off as you get answers">
          <div className={styles.checklistHead}>
            <span className={styles.checklistProgress}>
              {checkedIds.size} of {data.checklist.length} addressed
            </span>
            <CopyButton text={allQuestionsText} label="Copy all questions" />
          </div>
          <ul className={styles.checklist}>
            {data.checklist.map((item) => {
              const done = checkedIds.has(item.id);
              return (
                <li key={item.id} className={styles.checkItem} data-checked={done || undefined}>
                  <input
                    id={`fp-check-${item.id}`}
                    type="checkbox"
                    checked={done}
                    onChange={() => toggleCheck(item.id)}
                  />
                  <label htmlFor={`fp-check-${item.id}`} className={styles.checkBody}>
                    <span className={styles.checkMeta}>
                      <span className="tag" data-tone={item.priority === "high" ? "red" : undefined}>
                        {item.priority}
                      </span>
                      <span className={styles.checkTopic}>{item.topic}</span>
                      {item.location && item.clause_id && (
                        <button
                          type="button"
                          className={styles.jumpBtn}
                          onClick={(e) => {
                            e.preventDefault();
                            jumpToClause(item.clause_id as string);
                          }}
                        >
                          {item.location}
                        </button>
                      )}
                    </span>
                    <span className={styles.checkQuestion}>{item.question}</span>
                  </label>
                </li>
              );
            })}
          </ul>
        </Block>
      )}

      <ResultFooter result={result} />
    </ResultLayout>
  );
}

export function FinePrintResult(props: ResultViewProps) {
  const data = props.result.status === "error" ? null : asFinePrintData(props.result.data);
  if (!data) return <GenericResult {...props} />;
  return <FinePrintView {...props} data={data} />;
}
