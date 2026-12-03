/**
 * The Fine Print agent's `data` (FinePrintOutput), as its result view uses it.
 */
export type DocType = "employment" | "lease" | "freelance" | "nda" | "saas" | "general";
export type Severity = "high" | "medium" | "low" | "ok";
export type Tone = "red" | "blue" | "neutral";
export type TermKind = "money" | "date" | "duration" | "notice" | "percentage" | "jurisdiction";

export interface DocumentMeta {
  filename: string;
  file_format: string;
  pages?: number | null;
  word_count: number;
  paragraph_count: number;
  char_count: number;
  reading_minutes: number;
  detected_type: DocType;
  doc_type: DocType;
  party_side: string;
  party_side_label: string;
  priorities?: string[];
  parties?: string[];
}

export interface Clause {
  id: string;
  index: number;
  section?: string | null;
  page?: number | null;
  paragraph: number;
  location: string;
  text: string;
  is_heading?: boolean;
}

export interface KeyTerm {
  id: string;
  kind: TermKind;
  label: string;
  value: string;
  clause_id: string;
  location: string;
  section?: string | null;
  context: string;
}

export interface MarginNote {
  id: string;
  rule_id: string;
  category: string;
  severity: Severity;
  tone: Tone;
  title: string;
  margin_tag: string;
  clause_id: string;
  location: string;
  section?: string | null;
  quote: string;
  explanation: string;
  why_it_matters: string;
  suggested_question?: string | null;
  source?: "rule" | "model";
  priority_match?: boolean;
}

export interface MissingProtection {
  id: string;
  category: string;
  title: string;
  detail: string;
  suggested_question: string;
}

export interface NegotiationItem {
  id: string;
  priority: "high" | "medium";
  topic: string;
  question: string;
  clause_id?: string | null;
  location?: string | null;
}

export interface FinePrintData {
  document: DocumentMeta;
  caveat: string;
  summary_headline: string;
  risk_counts: Record<string, number>;
  clauses: Clause[];
  notes: MarginNote[];
  key_terms: KeyTerm[];
  missing_protections: MissingProtection[];
  checklist: NegotiationItem[];
  writer_mode?: "model" | "template";
  files?: string[];
}

export function asFinePrintData(data: unknown): FinePrintData | null {
  if (!data || typeof data !== "object") return null;
  const d = data as Partial<FinePrintData>;
  if (!d.document || typeof d.document !== "object") return null;
  if (!Array.isArray(d.clauses) || !Array.isArray(d.notes)) return null;
  if (!d.risk_counts || typeof d.risk_counts !== "object") return null;
  return {
    ...d,
    key_terms: Array.isArray(d.key_terms) ? d.key_terms : [],
    missing_protections: Array.isArray(d.missing_protections) ? d.missing_protections : [],
    checklist: Array.isArray(d.checklist) ? d.checklist : [],
    caveat: typeof d.caveat === "string" ? d.caveat : "",
    summary_headline: typeof d.summary_headline === "string" ? d.summary_headline : "",
  } as FinePrintData;
}

export interface TextSegment {
  offset: number;
  text: string;
  tone?: "red" | "blue";
}

/**
 * Split clause text into plain and highlighted segments matching exact verbatim note quotes.
 * Overlapping quotes prefer red (flagged) over blue (checked).
 */
export function highlightQuotes(text: string, notes: MarginNote[]): TextSegment[] {
  const ranges: { start: number; end: number; tone: "red" | "blue" }[] = [];
  for (const n of notes) {
    if (!n.quote) continue;
    const idx = text.indexOf(n.quote);
    if (idx === -1) continue;
    ranges.push({
      start: idx,
      end: idx + n.quote.length,
      tone: n.tone === "blue" ? "blue" : "red",
    });
  }
  if (ranges.length === 0) return [{ offset: 0, text }];

  ranges.sort((a, b) => a.start - b.start || (a.tone === "red" ? -1 : 1));
  const merged: { start: number; end: number; tone: "red" | "blue" }[] = [];
  for (const r of ranges) {
    const prev = merged[merged.length - 1];
    if (!prev || r.start >= prev.end) {
      merged.push({ ...r });
    } else {
      prev.end = Math.max(prev.end, r.end);
      if (r.tone === "red") prev.tone = "red";
    }
  }

  const out: TextSegment[] = [];
  let cursor = 0;
  for (const r of merged) {
    if (r.start > cursor) out.push({ offset: cursor, text: text.slice(cursor, r.start) });
    out.push({ offset: r.start, text: text.slice(r.start, r.end), tone: r.tone });
    cursor = r.end;
  }
  if (cursor < text.length) out.push({ offset: cursor, text: text.slice(cursor) });
  return out;
}

export function formatChecklistForCopy(data: FinePrintData): string {
  const lines = [
    `Questions before signing ${data.document.filename} (${data.document.party_side_label}):`,
    "",
  ];
  for (const item of data.checklist) {
    const loc = item.location ? ` (${item.location})` : "";
    lines.push(`- ${item.topic}${loc}: ${item.question}`);
  }
  return lines.join("\n");
}
