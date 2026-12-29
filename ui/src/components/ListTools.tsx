import { useState } from "react";
import { Icon } from "./Icon";
import styles from "./ListTools.module.css";

export function useListFilter() {
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState("");
  const search = query.trim().toLowerCase();
  return {
    query,
    setQuery,
    filter,
    setFilter,
    matches: (...values: (string | undefined | null)[]) =>
      !search || values.some((value) => value?.toLowerCase().includes(search)),
    clear: () => {
      setQuery("");
      setFilter("");
    },
  };
}

export function ListTools({
  state,
  placeholder,
  label,
  options,
  refresh,
  loading,
  count,
}: {
  state: ReturnType<typeof useListFilter>;
  placeholder: string;
  label: string;
  options: Record<string, string>;
  refresh: () => void;
  loading: boolean;
  count: number;
}) {
  return (
    <>
      <div className={styles.tools}>
        <label className={styles.search}>
          <Icon name="search" size={18} />
          <input
            type="search"
            aria-label={placeholder}
            placeholder={placeholder}
            value={state.query}
            onChange={(e) => state.setQuery(e.target.value)}
          />
        </label>
        <select aria-label={label} value={state.filter} onChange={(e) => state.setFilter(e.target.value)}>
          {Object.entries(options).map(([value, name]) => (
            <option key={value} value={value}>
              {name}
            </option>
          ))}
        </select>
        <button
          type="button"
          disabled={loading}
          aria-label="Refresh list"
          title="Refresh list"
          onClick={refresh}
        >
          <Icon name={loading ? "spinner" : "refresh"} size={17} />
        </button>
      </div>
      <p role="status" className={count ? "visually-hidden" : styles.empty}>
        {count ? (
          `${count} ${count === 1 ? "match" : "matches"}`
        ) : (
          <>
            No matches.{" "}
            <button className="link" type="button" onClick={state.clear}>
              Clear filters
            </button>
          </>
        )}
      </p>
    </>
  );
}
