import { type FormEvent, type KeyboardEvent, useEffect, useId, useMemo, useRef, useState } from "react";
import { Link, useNavigate } from "react-router";
import { type AgentInfo, startRun, uploadFile } from "../api/client";
import { buildPayload, fieldsFromSchema } from "../form/schema";
import { getBridge, pickFile, pickFolder, useDesktop } from "../lib/desktop";
import { agentDisplay } from "./agentDisplay";
import { Button } from "./Button";
import { Icon } from "./Icon";
import styles from "./Launcher.module.css";

const LAST_AGENT_KEY = "margin:last-agent";

function readLastAgent(): string | null {
  try {
    return localStorage.getItem(LAST_AGENT_KEY);
  } catch {
    return null;
  }
}

function saveLastAgent(id: string) {
  try {
    localStorage.setItem(LAST_AGENT_KEY, id);
  } catch {
    // private mode: the launcher just starts on the first agent next time
  }
}

function AgentPicker({
  agents,
  agent,
  gitAvailable,
  disabled,
  onSelect,
}: {
  agents: AgentInfo[];
  agent: AgentInfo;
  gitAvailable: boolean;
  disabled: boolean;
  onSelect: (id: string) => void;
}) {
  const id = useId();
  const picker = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    const node = menu.current;
    if (!open || !node) return;
    const place = () => {
      const rect = picker.current?.getBoundingClientRect();
      if (!rect) return;
      const above = rect.top - 12;
      const below = window.innerHeight - rect.bottom - 12;
      const up = below < 260 && above > below;
      node.style.maxHeight = `${Math.min(440, up ? above : below)}px`;
      node.style.top = up ? "auto" : `${rect.bottom + 6}px`;
      node.style.bottom = up ? `${window.innerHeight - rect.top + 6}px` : "auto";
      node.style.left = `${Math.max(8, Math.min(rect.left, window.innerWidth - node.offsetWidth - 14))}px`;
    };
    place();
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place);
    return () => {
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place);
    };
  }, [open]);

  const move = (event: KeyboardEvent) => {
    if (event.key === "Tab") {
      menu.current?.hidePopover();
      picker.current?.focus();
      return;
    }
    const options = Array.from(menu.current?.querySelectorAll<HTMLButtonElement>("button:enabled") ?? []);
    const at =
      document.activeElement instanceof HTMLButtonElement ? options.indexOf(document.activeElement) : -1;
    const positions: Record<string, number> = {
      ArrowDown: (at + 1) % options.length,
      ArrowUp: (at + options.length - 1) % options.length,
      Home: 0,
      End: options.length - 1,
    };
    const next = positions[event.key];
    if (next !== undefined) {
      event.preventDefault();
      options[next]?.focus();
    }
  };

  return (
    <div className={styles.field}>
      <span>Agent</span>
      <button
        type="button"
        className={styles.pick}
        ref={picker}
        disabled={disabled}
        popoverTarget={id}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={id}
        aria-label={`Agent: ${agent.name}`}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown" || e.key === "ArrowUp") {
            e.preventDefault();
            if (open) {
              menu.current?.querySelector<HTMLButtonElement>('[aria-selected="true"]:enabled')?.focus();
              move(e);
            } else menu.current?.showPopover();
          }
        }}
      >
        <Icon name={agentDisplay(agent).icon} size={21} />
        <span>{agent.name}</span>
        <Icon name="dropdown" size={16} />
      </button>
      <div
        ref={menu}
        id={id}
        popover="auto"
        role="listbox"
        aria-label="Agent"
        className={styles.menu}
        onBeforeToggle={(e) => setOpen(e.newState === "open")}
        onToggle={(e) => {
          if (e.newState === "open" && document.activeElement === picker.current) {
            const option = menu.current?.querySelector<HTMLButtonElement>('[aria-selected="true"]:enabled');
            option?.focus({ preventScroll: true });
            option?.scrollIntoView({ block: "nearest" });
          }
        }}
        onKeyDown={move}
      >
        {agents.map((item) => {
          const unavailable = item.requires_git && !gitAvailable;
          const display = agentDisplay(item);
          return (
            <button
              key={item.id}
              type="button"
              role="option"
              tabIndex={-1}
              disabled={unavailable}
              aria-selected={item.id === agent.id}
              className={styles.option}
              onClick={() => {
                menu.current?.hidePopover();
                onSelect(item.id);
                picker.current?.focus();
              }}
            >
              <Icon name={display.icon} size={20} />
              <span className={styles.optionText}>
                <span>
                  {item.name}{" "}
                  {unavailable && (
                    <span className="tag" data-tone="red">
                      Needs Git
                    </span>
                  )}
                </span>
                <span className={styles.optionAbout}>{display.summary}</span>
              </span>
              {item.id === agent.id && <Icon name="check" size={17} />}
            </button>
          );
        })}
      </div>
    </div>
  );
}

export function Launcher({ agents, gitAvailable = true }: { agents: AgentInfo[]; gitAvailable?: boolean }) {
  const navigate = useNavigate();
  const desktop = useDesktop();
  const [agentId, setAgentId] = useState(readLastAgent);
  const [inputs, setInputs] = useState<Record<string, string>>({});
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [progress, setProgress] = useState<number>();
  const controller = useRef<AbortController | null>(null);
  const target = useRef<HTMLInputElement>(null);
  const file = useRef<HTMLInputElement>(null);
  const id = useId();
  const available = (a: AgentInfo) => !a.requires_git || gitAvailable;
  const agent = agents.find((a) => a.id === agentId && available(a)) ?? agents.find(available) ?? agents[0];
  const fields = useMemo(
    () => (agent ? fieldsFromSchema(agent.input_schema, agent.primary_input) : []),
    [agent],
  );
  useEffect(() => () => controller.current?.abort(), []);
  if (!agent) return null;
  const primary = fields.find((f) => f.primary);
  const quick =
    primary &&
    (primary.kind === "file" || primary.kind === "text") &&
    !fields.some((f) => f.required && !f.primary);
  const takesFile = quick && primary.kind === "file";
  const canBrowse = desktop && primary?.name === "target";
  const input = inputs[agent.id] ?? "";
  const locked = busy || progress !== undefined;
  const update = (value: string) => {
    setInputs((prev) => ({ ...prev, [agent.id]: value }));
    setError(undefined);
  };

  const upload = async (chosen: File) => {
    if (locked || !available(agent)) return;
    const request = new AbortController();
    update("");
    controller.current = request;
    setProgress(0);
    try {
      const saved = await uploadFile(chosen, setProgress, request.signal);
      update(saved.path);
    } catch (err) {
      if (!request.signal.aborted) setError((err as Error).message);
    } finally {
      setProgress(undefined);
    }
  };

  const choose = async () => {
    if (!getBridge()?.pick_file) return file.current?.click();
    try {
      const picked = await pickFile(primary?.accept);
      if (picked) update(picked.path);
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (locked || !available(agent)) return;
    if (!quick) return void navigate(`/agents/${agent.id}`, { viewTransition: true });
    if (takesFile && !input) return void choose();
    const { payload, errors } = buildPayload([primary], { [primary.name]: input });
    if (errors[primary.name] || !input.trim()) {
      setError(
        input.trim()
          ? errors[primary.name]
          : primary.name === "target"
            ? "Enter a GitHub URL or local path."
            : `Enter ${primary.label.toLowerCase()} to start the run.`,
      );
      target.current?.focus();
      return;
    }
    setBusy(true);
    setError(undefined);
    try {
      const runId = await startRun(agent.id, payload);
      saveLastAgent(agent.id);
      navigate(`/runs/${runId}`, { viewTransition: true });
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  };

  return (
    <form
      className={styles.form}
      data-simple={!quick || undefined}
      onSubmit={submit}
      onDragOver={(e) => {
        if (!takesFile) return;
        e.preventDefault();
        if (!locked) setDragging(true);
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragging(false);
      }}
      onDrop={(e) => {
        if (!takesFile) return;
        e.preventDefault();
        setDragging(false);
        const chosen = e.dataTransfer.files[0];
        if (chosen) void upload(chosen);
      }}
    >
      <AgentPicker
        agents={agents}
        agent={agent}
        gitAvailable={gitAvailable}
        disabled={locked}
        onSelect={(next) => {
          setAgentId(next);
          saveLastAgent(next);
          setError(undefined);
        }}
      />
      {quick && (
        <div className={styles.field}>
          <label htmlFor={id}>
            {primary.name === "target" && primary.description?.includes("GitHub")
              ? "GitHub URL or local path"
              : primary.label}
          </label>
          {takesFile ? (
            <div className={styles.box} data-file data-dragging={dragging || undefined}>
              <input
                hidden
                ref={file}
                type="file"
                accept={primary.accept?.join(",")}
                onChange={(e) => {
                  const chosen = e.target.files?.[0];
                  if (chosen) void upload(chosen);
                  e.target.value = "";
                }}
              />
              <button id={id} type="button" className={styles.file} disabled={locked} onClick={choose}>
                <Icon name={input ? "file" : "upload"} size={18} />
                <span>
                  {progress !== undefined
                    ? `Uploading… ${Math.round(progress * 100)}%`
                    : dragging
                      ? "Drop it here"
                      : input
                        ? input.split(/[\\/]/).pop()
                        : "Choose or drop a file"}
                </span>
              </button>
              {(input || progress !== undefined) && (
                <button
                  className={styles.inline}
                  disabled={busy}
                  type="button"
                  aria-label={progress !== undefined ? "Cancel upload" : "Remove file"}
                  onClick={() => (progress !== undefined ? controller.current?.abort() : update(""))}
                >
                  <Icon name="close" />
                </button>
              )}
            </div>
          ) : (
            <div className={styles.box} data-error={Boolean(error)}>
              <input
                id={id}
                ref={target}
                spellCheck={false}
                autoComplete="off"
                value={input}
                disabled={locked}
                onChange={(e) => update(e.target.value)}
                placeholder={primary.placeholder ?? primary.label}
                aria-invalid={Boolean(error)}
                aria-describedby={error ? `${id}-error` : undefined}
              />
              {canBrowse && (
                <button
                  className={styles.inline}
                  type="button"
                  disabled={locked}
                  title="Choose a local folder"
                  onClick={async () => {
                    try {
                      const path = await pickFolder();
                      if (path) update(path);
                    } catch (err) {
                      setError((err as Error).message);
                    }
                  }}
                >
                  <Icon name="folder" size={20} />
                </button>
              )}
            </div>
          )}
        </div>
      )}
      <Button
        type="submit"
        size="l"
        className={styles.go}
        icon={busy ? "spinner" : takesFile && !input ? "upload" : quick ? "play" : "forward"}
        disabled={locked || !available(agent)}
      >
        {busy ? "Starting…" : takesFile && !input ? "Choose file" : quick ? "Run" : "Open form"}
      </Button>
      <div className={styles.below}>
        {quick && (
          <Link
            to={`/agents/${agent.id}`}
            state={input.trim() ? { [primary.name]: input.trim() } : undefined}
            aria-disabled={locked}
            onClick={(event) => {
              if (locked) event.preventDefault();
            }}
            viewTransition
          >
            <Icon name="options" size={16} />
            More options
          </Link>
        )}
        {error && (
          <span role="alert" id={`${id}-error`}>
            {error}
          </span>
        )}
        {!quick && <span>Open the full form to configure this agent.</span>}
        {takesFile && !error && <span>{primary.description}</span>}
      </div>
    </form>
  );
}
