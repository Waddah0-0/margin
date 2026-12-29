/**
 * Quick-jump command palette (Ctrl+K): jump to any agent, recent run, page, or theme
 * toggle without reaching for the mouse.
 */
import { type KeyboardEvent, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router";
import { useAgents, useRuns } from "../api/hooks";
import { shortId } from "../lib/format";
import { clearSection } from "../lib/navigation";
import { agentDisplay } from "./agentDisplay";
import styles from "./CommandPalette.module.css";
import { Icon } from "./Icon";
import type { IconName } from "./icons";
import { runLook } from "./StatusChip";

interface CommandItem {
  id: string;
  group: string;
  label: string;
  detail?: string;
  icon: IconName;
  run: () => void;
}

export function CommandPalette({ onClose, onCycleTheme }: { onClose: () => void; onCycleTheme: () => void }) {
  const navigate = useNavigate();
  const agents = useAgents();
  const runs = useRuns(6);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const dialog = useRef<HTMLDialogElement>(null);
  const selected = useRef<HTMLButtonElement>(null);
  const listId = useId();

  useLayoutEffect(() => {
    const node = dialog.current;
    node?.showModal();
    return () => node?.close();
  }, []);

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
        icon: agentDisplay(agent).icon,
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

    for (const run of runs.data ?? []) {
      const agent = agents.data?.agents.find((a) => a.id === run.agent_id);
      const target = agent?.primary_input ? run.input?.[agent.primary_input] : undefined;
      list.push({
        id: `run:${run.run_id}`,
        group: "Recent runs",
        label: `${agent?.name ?? run.agent_id} · ${typeof target === "string" ? target : shortId(run.run_id)}`,
        detail: `${runLook(run).label} · ${shortId(run.run_id)}`,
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
        item.id.toLowerCase().includes(q) ||
        (item.detail?.toLowerCase().includes(q) ?? false) ||
        item.group.toLowerCase().includes(q),
    );
  }, [items, query]);

  const index = active < filtered.length ? active : 0;
  const activeId = filtered[index]?.id;
  useLayoutEffect(() => {
    if (activeId) selected.current?.scrollIntoView({ block: "nearest" });
  }, [activeId]);

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.nativeEvent.isComposing) return;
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
      filtered[index]?.run();
    }
  };

  return (
    <dialog
      ref={dialog}
      className={styles.dialog}
      aria-label="Quick jump"
      onCancel={onClose}
      onPointerDown={(event) => {
        if (event.target === dialog.current) onClose();
      }}
    >
      <div className={styles.searchRow}>
        <Icon name="search" size={16} className={styles.searchIcon} />
        <input
          autoFocus
          role="combobox"
          onKeyDown={onKeyDown}
          aria-autocomplete="list"
          aria-controls={listId}
          aria-expanded="true"
          aria-activedescendant={activeId ? `${listId}-${index}` : undefined}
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
        <button type="button" className={styles.kbd} onClick={onClose} aria-label="Close quick jump">
          Esc
        </button>
      </div>
      <div className={styles.list} role="listbox" id={listId} aria-label="Commands">
        {filtered.length === 0 ? (
          <p className={styles.empty}>No matches for “{query}”.</p>
        ) : (
          filtered.map((item, idx) => (
            <button
              key={item.id}
              type="button"
              role="option"
              ref={idx === index ? selected : undefined}
              id={`${listId}-${idx}`}
              tabIndex={-1}
              aria-selected={idx === index}
              className={styles.item}
              data-active={idx === index || undefined}
              onMouseMove={() => setActive(idx)}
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
    </dialog>
  );
}
