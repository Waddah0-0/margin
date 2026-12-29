/**
 * The frame around every page: back/forward navigation, the name and section tabs at the
 * top (remembering your last open agent/run, with double-click returning to the list),
 * quick-jump palette, and a quiet status line at the bottom.
 */
import { type MouseEvent, useCallback, useEffect, useState } from "react";
import { NavLink, useLocation, useNavigate } from "react-router";
import { API_LABEL, API_URL, api, call } from "../api/client";
import { useLoad } from "../api/hooks";
import { openExternal, setDesktopMode, useDesktop } from "../lib/desktop";
import {
  clearSection,
  hasRememberedSubroute,
  type Section,
  sectionTarget,
  useNavigationHistory,
} from "../lib/navigation";
import { useTheme } from "../lib/theme";
import { CommandPalette } from "./CommandPalette";
import { Icon } from "./Icon";
import styles from "./Shell.module.css";
import { UpdateButton } from "./UpdateButton";

const THEME_ICON = { system: "systemTheme", light: "lightMode", dark: "darkMode" } as const;
const THEME_LABEL = { system: "Theme: system", light: "Theme: light", dark: "Theme: dark" } as const;

function ExternalLink({
  href,
  className,
  children,
}: {
  href: string;
  className?: string;
  children: React.ReactNode;
}) {
  const onClick = (e: MouseEvent<HTMLAnchorElement>) => {
    if (openExternal(href)) e.preventDefault();
  };
  return (
    <a className={className} href={href} target="_blank" rel="noreferrer" onClick={onClick}>
      {children}
    </a>
  );
}

export function TopBar() {
  const [theme, cycleTheme] = useTheme();
  const desktop = useDesktop();
  const navigate = useNavigate();
  const location = useLocation();
  const { canGoBack, canGoForward } = useNavigationHistory();
  const [paletteRoute, setPaletteRoute] = useState<string>();
  const paletteOpen = paletteRoute === location.key;
  useEffect(() => {
    if (!paletteOpen) setPaletteRoute(undefined);
  }, [paletteOpen]);

  const goBack = useCallback(() => {
    if (canGoBack) navigate(-1);
  }, [canGoBack, navigate]);

  const goForward = useCallback(() => {
    if (canGoForward) navigate(1);
  }, [canGoForward, navigate]);

  // Global desktop-grade keyboard & mouse navigation shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setPaletteRoute(paletteOpen ? undefined : location.key);
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key === ",") {
        e.preventDefault();
        setPaletteRoute(undefined);
        navigate("/settings", { viewTransition: true });
        return;
      }
      if (e.altKey && !e.ctrlKey && !e.metaKey && e.key === "ArrowLeft") {
        e.preventDefault();
        goBack();
        return;
      }
      if (e.altKey && !e.ctrlKey && !e.metaKey && e.key === "ArrowRight") {
        e.preventDefault();
        goForward();
      }
    };
    const onMouseUp = (e: globalThis.MouseEvent) => {
      if (e.button === 3) {
        e.preventDefault();
        goBack();
      } else if (e.button === 4) {
        e.preventDefault();
        goForward();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("mouseup", onMouseUp);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("mouseup", onMouseUp);
    };
  }, [goBack, goForward, navigate, paletteOpen, location.key]);

  const openSection = (section: Section) => (e: MouseEvent<HTMLAnchorElement>) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
    const target = sectionTarget(section);
    if (location.pathname === target) return;
    if (target !== `/${section}`) {
      e.preventDefault();
      navigate(target, { viewTransition: true });
    }
  };

  const resetSection = (section: Section) => () => {
    clearSection(section);
    if (location.pathname !== `/${section}`) {
      navigate(`/${section}`, { viewTransition: true });
    }
  };

  const onAgents = location.pathname === "/agents" || location.pathname.startsWith("/agents/");
  const onRuns = location.pathname === "/runs" || location.pathname.startsWith("/runs/");

  return (
    <>
      <header className={`m-grid ${styles.top}`}>
        <div className={`m-note ${styles.brandCell}`}>
          <NavLink to="/" className={styles.brand} aria-label="margin, home" viewTransition>
            <img alt="" src="/mark.svg" width="27" height="27" />
            margin
          </NavLink>
          <nav className={styles.history} aria-label="History">
            <button
              type="button"
              className={styles.iconBtn}
              onClick={goBack}
              disabled={!canGoBack}
              title="Back (Alt+←)"
              aria-label="Back"
            >
              <Icon name="back" size={15} />
            </button>
            <button
              type="button"
              className={styles.iconBtn}
              onClick={goForward}
              disabled={!canGoForward}
              title="Forward (Alt+→)"
              aria-label="Forward"
            >
              <Icon name="forward" size={15} />
            </button>
          </nav>
        </div>
        <div className={styles.bar}>
          <nav className={styles.nav} aria-label="Main">
            <NavLink to="/" className={styles.item} end viewTransition>
              Home
            </NavLink>
            <NavLink
              to="/agents"
              className={styles.item}
              aria-current={onAgents ? "page" : undefined}
              onClick={openSection("agents")}
              onDoubleClick={resetSection("agents")}
              title={hasRememberedSubroute("agents") ? "Double-click for all agents" : undefined}
              viewTransition
            >
              Agents
            </NavLink>
            <NavLink
              to="/runs"
              className={styles.item}
              aria-current={onRuns ? "page" : undefined}
              onClick={openSection("runs")}
              onDoubleClick={resetSection("runs")}
              title={hasRememberedSubroute("runs") ? "Double-click for all runs" : undefined}
              viewTransition
            >
              Runs
            </NavLink>
            <NavLink to="/settings" className={styles.item} title="Settings (Ctrl+,)" viewTransition>
              Settings
            </NavLink>
          </nav>
          <div className={styles.tools}>
            <button
              type="button"
              className={styles.quickBtn}
              onClick={() => setPaletteRoute(location.key)}
              title="Quick jump (Ctrl+K)"
              aria-label="Quick jump"
            >
              <Icon name="search" size={16} />
              <span className={styles.quickLabel}>Quick jump</span>
              <span className={styles.quickKey}>Ctrl K</span>
            </button>
            <UpdateButton />
            {!desktop && (
              <ExternalLink className={styles.docs} href={`${API_URL}/docs`}>
                API docs
                <Icon name="open" size={12} />
              </ExternalLink>
            )}
            <button type="button" className={styles.iconBtn} onClick={cycleTheme} title={THEME_LABEL[theme]}>
              <Icon name={THEME_ICON[theme]} size={19} />
              <span className="visually-hidden">{THEME_LABEL[theme]}</span>
            </button>
          </div>
        </div>
      </header>
      {paletteOpen && <CommandPalette onClose={() => setPaletteRoute(undefined)} onCycleTheme={cycleTheme} />}
    </>
  );
}

export function Footer() {
  const health = useLoad(() => call(api.GET("/health")));
  const desktop = useDesktop();
  const data = health.data as { version?: string; desktop?: boolean } | undefined;

  useEffect(() => {
    if (data?.desktop) setDesktopMode(true);
  }, [data?.desktop]);

  const { error, reload } = health;
  useEffect(() => {
    if (!error) return;
    const timer = setTimeout(reload, 10000);
    return () => clearTimeout(timer);
  }, [error, reload]);

  const version = data?.version;
  return (
    <footer className={`m-grid ${styles.foot}`}>
      <div className="m-note" />
      <p className={styles.footLine}>
        <span className={styles.api}>
          <span className={styles.signal} data-state={health.error ? "down" : health.data ? "up" : "wait"} />
          {desktop ? (
            health.error ? (
              "Local engine unavailable"
            ) : health.data ? (
              `margin${version ? ` ${version}` : ""} · local engine ready`
            ) : (
              "Starting local engine…"
            )
          ) : (
            <>
              {health.error ? "No answer from the API at " : `margin-api${version ? ` ${version}` : ""} at `}
              <code>{API_LABEL}</code>
            </>
          )}
        </span>
        <ExternalLink className="link" href={`${API_URL}/docs`}>
          API docs
        </ExternalLink>
        <ExternalLink className="link" href="https://github.com/Waddah0-0/margin">
          Source
        </ExternalLink>
      </p>
    </footer>
  );
}
