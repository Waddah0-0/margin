import { type FormEvent, type KeyboardEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router";
import { type AgentInfo, ApiError, startRun } from "../api/client";
import { Block } from "../components/Block";
import { Button } from "../components/Button";
import { CopyButton } from "../components/CopyButton";
import { Icon } from "../components/Icon";
import { clearDraft, loadDraft, saveDraft } from "../lib/drafts";
import { FieldInput } from "./Fields";
import { ModelChoice, type RunModel } from "./ModelChoice";
import styles from "./SchemaForm.module.css";
import {
  buildPayload,
  cliCommand,
  type FormValue,
  type FormValues,
  fieldsFromSchema,
  initialValues,
} from "./schema";

/** The input form for any agent, generated from its JSON schema. */
export function SchemaForm({
  agent,
  initial,
  disabledReason,
}: {
  agent: AgentInfo;
  initial?: FormValues;
  disabledReason?: string;
}) {
  const navigate = useNavigate();
  const fields = useMemo(() => fieldsFromSchema(agent.input_schema, agent.primary_input), [agent]);
  const defaults = useMemo(() => initialValues(fields), [fields]);
  const formRef = useRef<HTMLFormElement>(null);

  const [values, setValues] = useState<FormValues>(() => {
    if (initial) return { ...defaults, ...initial };
    const draft = loadDraft(agent.id);
    return draft ? { ...defaults, ...draft.values } : defaults;
  });
  const [revision, setRevision] = useState(0);
  const [touched, setTouched] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [serverError, setServerError] = useState<string>();
  const [runModel, setRunModel] = useState<RunModel | null>(() => {
    if (initial) return null;
    return loadDraft(agent.id)?.runModel ?? null;
  });
  const chooseModel = useCallback((m: RunModel | null) => setRunModel(m), []);

  // Persist unsaved edits so navigating to Settings and back restores the exact form state.
  useEffect(() => {
    const isDefault = runModel === null && JSON.stringify(values) === JSON.stringify(defaults);
    if (isDefault) clearDraft(agent.id);
    else saveDraft(agent.id, { values, runModel });
  }, [agent.id, values, runModel, defaults]);

  const { payload, errors } = buildPayload(fields, values);
  const shownErrors = touched ? errors : {};
  const main = fields.filter((f) => f.primary || f.required || f.prominent);
  const extra = fields.filter((f) => !f.primary && !f.required && !f.prominent);
  const changedExtra = extra.filter((f) => f.name in payload || f.name in errors).length;
  const more = useRef<HTMLDetailsElement>(null);
  const command = cliCommand(agent.id, fields, payload, runModel);

  const set = (name: string) => (value: FormValue) => {
    setValues((v) => ({ ...v, [name]: value }));
    setServerError(undefined);
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (submitting || disabledReason) return;
    setTouched(true);
    if (Object.keys(errors).length) {
      if (more.current && extra.some((field) => field.name in errors)) more.current.open = true;
      requestAnimationFrame(() => {
        const invalid = formRef.current?.querySelector<HTMLElement>('[aria-invalid="true"]');
        invalid?.focus();
        invalid?.scrollIntoView?.({ block: "center" });
      });
      return;
    }
    setSubmitting(true);
    setServerError(undefined);
    try {
      const runId = await startRun(agent.id, payload, runModel);
      navigate(`/runs/${runId}`, { viewTransition: true });
    } catch (err) {
      setServerError(err instanceof ApiError ? err.message : (err as Error).message);
      setSubmitting(false);
    }
  };

  const onFormKeyDown = (e: KeyboardEvent<HTMLFormElement>) => {
    if ((e.ctrlKey || e.metaKey) && e.key === "Enter" && !submitting && !disabledReason) {
      e.preventDefault();
      formRef.current?.requestSubmit();
    }
  };

  const reset = () => {
    clearDraft(agent.id);
    setRevision((current) => current + 1);
    setValues(defaults);
    setRunModel(null);
    setTouched(false);
    setServerError(undefined);
  };

  return (
    <form ref={formRef} onSubmit={submit} onKeyDown={onFormKeyDown} noValidate>
      {main.length > 0 && (
        <Block label="Input">
          <div className={styles.fields}>
            {main.map((field, i) => (
              <FieldInput
                key={
                  field.kind === "file" || field.kind === "list" ? `${field.name}-${revision}` : field.name
                }
                field={field}
                value={values[field.name] ?? null}
                error={shownErrors[field.name]}
                onChange={set(field.name)}
                autoFocus={i === 0}
              />
            ))}
          </div>
        </Block>
      )}

      {extra.length > 0 && (
        <Block
          label="Options"
          count={extra.length}
          note={changedExtra ? `${changedExtra} changed` : "All at their defaults"}
        >
          <details ref={more} className={styles.more} open={changedExtra > 0 || undefined}>
            <summary className={styles.summary}>
              <Icon name="chevronRight" size={14} className={styles.chevron} />
              <span>More options</span>
            </summary>
            <div className={`${styles.fields} ${styles.extra}`}>
              {extra.map((field) => (
                <FieldInput
                  key={
                    field.kind === "file" || field.kind === "list" ? `${field.name}-${revision}` : field.name
                  }
                  field={field}
                  value={values[field.name] ?? null}
                  error={shownErrors[field.name]}
                  onChange={set(field.name)}
                />
              ))}
            </div>
          </details>
        </Block>
      )}

      {agent.uses_llm && (
        <Block label="Model">
          <ModelChoice key={revision} value={runModel} onChange={chooseModel} />
        </Block>
      )}

      <Block>
        {serverError && (
          <p className={styles.error} role="alert">
            <Icon name="error" size={16} />
            <span>{serverError}</span>
          </p>
        )}
        <div className={styles.actions}>
          <Button
            type="submit"
            size="l"
            icon={submitting ? "spinner" : "play"}
            disabled={submitting || Boolean(disabledReason)}
            title={disabledReason ?? "Run (Ctrl+Enter)"}
          >
            {submitting ? "Starting" : "Run"}
          </Button>
          <span className={styles.shortcut}>
            <kbd>Ctrl</kbd> + <kbd>Enter</kbd>
          </span>
          <Button variant="text" onClick={reset} disabled={submitting}>
            Reset
          </Button>
        </div>
      </Block>

      <Block label="Command line" note="The same run, from a terminal">
        <div className={styles.cli}>
          <code className={styles.cliCode}>{command}</code>
          <CopyButton text={command} label="Copy command" />
        </div>
      </Block>
    </form>
  );
}
