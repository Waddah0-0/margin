/**
 * Quick-jump command palette (Ctrl+K): jump to any agent, recent run, page, or theme
 * toggle without reaching for the mouse. Styled in the margin aesthetic: 2px corners,
 * hairline rules, zero decoration.
 */
import { type KeyboardEvent, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router";
import { useAgents, useRuns } from "../api/hooks";
import { clearSection } from "../lib/navigation";
import styles from "./CommandPalette.module.css";
import { Icon } from "./Icon";
import type { IconName } from "./icons";

interface CommandItem {
  id: string;
  group: string;
  label: string;
  detail?: string;
  icon: IconName;
  run: () => void;
}

export function CommandPalette({
  open,
  onClose,
  onCycleTheme,
}: {
  open: boolean;
  onClose: () => void;
  onCycleTheme: () => void;
}) {
  const navigate = useNavigate();
  const agents = useAgents();
  const runs = useRuns();
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (open) {
      setQuery("");
      setActive(0);
      requestAnimationFrame(() => inputRef.current?.focus());
    }
  }, [open]);

  const items = useMemo<CommandItem[]>(() => {
    const go = (to: string, clear?: "agents" | "runs") => () => {
      if (clear) clearSection(clear);
      onClose();
      navigate(to, { viewTransition: true });
    };

    const list: CommandItem[] = [];
    for (const agent of agents.data?.agents ?? []) {
      list.push({
        id: `agent:${agent.id}`,
        group: "Agents",
        label: agent.name,
        detail: agent.id,
        icon: "play",
        run: go(`/agents/${agent.id}`),
      });
    }

    list.push(
      {
        id: "nav:agents",
        group: "Go to",
        label: "All agents",
        detail: "/agents",
        icon: "options",
        run: go("/agents", "agents"),
      },
      {
        id: "nav:runs",
        group: "Go to",
        label: "All runs",
        detail: "/runs",
        icon: "history",
        run: go("/runs", "runs"),
      },
      {
        id: "nav:settings",
        group: "Go to",
        label: "Settings",
        detail: "Ctrl+,",
        icon: "model",
        run: go("/settings"),
      },
      {
        id: "nav:home",
        group: "Go to",
        label: "Home",
        detail: "/",
        icon: "enter",
        run: go("/"),
      },
      {
        id: "action:theme",
        group: "Actions",
        label: "Switch colour theme",
        detail: "system / light / dark",
        icon: "systemTheme",
        run: () => {
          onCycleTheme();
          onClose();
        },
      },
    );

    for (const run of (runs.data ?? []).slice(0, 6)) {
      const target = Object.values(run.input ?? {}).find((v) => typeof v === "string");
      list.push({
        id: `run:${run.run_id}`,
        group: "Recent runs",
        label: `${run.agent_id}${target ? ` · ${String(target)}` : ""}`,
        detail: run.status,
        icon: "history",
        run: go(`/runs/${run.run_id}`),
      });
    }
    return list;
  }, [agents.data, runs.data, navigate, onClose, onCycleTheme]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return items;
    return items.filter(
      (item) =>
        item.label.toLowerCase().includes(q) ||
        (item.detail?.toLowerCase().includes(q) ?? false) ||
        item.group.toLowerCase().includes(q),
    );
  }, [items, query]);

  if (!open) return null;

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === "Escape") {
      e.preventDefault();
      onClose();
    } else if (e.key === "ArrowDown") {
      e.preventDefault();
      setActive((i) => (filtered.length ? (i + 1) % filtered.length : 0));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActive((i) => (filtered.length ? (i - 1 + filtered.length) % filtered.length : 0));
    } else if (e.key === "Enter") {
      e.preventDefault();
      filtered[active]?.run();
    }
  };

  return (
    <div className={styles.backdrop}>
      <button
        type="button"
        className={styles.scrim}
        aria-label="Close quick jump"
        tabIndex={-1}
        onClick={onClose}
      />
      <div
        className={styles.dialog}
        role="dialog"
        aria-modal="true"
        aria-label="Quick jump"
        onKeyDown={onKeyDown}
      >
        <div className={styles.searchRow}>
          <Icon name="search" size={16} className={styles.searchIcon} />
          <input
            ref={inputRef}
            className={styles.input}
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setActive(0);
            }}
            placeholder="Jump to an agent, run, or page…"
            aria-label="Jump to an agent, run, or page"
            spellCheck={false}
          />
          <kbd className={styles.kbd}>Esc</kbd>
        </div>
        <div className={styles.list} role="listbox">
          {filtered.length === 0 ? (
            <p className={styles.empty}>No matches for “{query}”.</p>
          ) : (
            filtered.map((item, idx) => (
              <button
                key={item.id}
                type="button"
                role="option"
                aria-selected={idx === active}
                className={styles.item}
                data-active={idx === active || undefined}
                onMouseEnter={() => setActive(idx)}
                onClick={item.run}
              >
                <span className={styles.group}>{item.group}</span>
                <Icon name={item.icon} size={14} className={styles.itemIcon} />
                <span className={styles.label}>{item.label}</span>
                {item.detail && <span className={styles.detail}>{item.detail}</span>}
              </button>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
