import { Link } from "react-router";
import { useAgents, useRuns } from "../api/hooks";
import { AgentIndex } from "../components/AgentIndex";
import { Block, ListHead } from "../components/Block";
import { GitMissingBanner } from "../components/GitMissingBanner";
import { Icon } from "../components/Icon";
import { Launcher } from "../components/Launcher";
import { LoadingIndicator } from "../components/Loading";
import { PaperSketch } from "../components/PaperSketch";
import { RunList } from "../components/RunList";
import { EmptyState, ErrorState } from "../components/States";
import styles from "./pages.module.css";

export function HomePage() {
  const agents = useAgents();
  const runs = useRuns(6);
  const list = agents.data?.agents ?? [];
  const gitAvailable = agents.data?.git_available ?? true;
  const showGitWarning = !gitAvailable && list.some((a) => a.requires_git);
  const loading = agents.loading && !agents.data;

  return (
    <>
      {showGitWarning && <GitMissingBanner />}

      {(loading || list.length > 0) && (
        <Block rule={false} label="Workspace" level={0} className={styles.launch}>
          <div className={styles.intro}>
            <div>
              <h1>
                Run an <em>agent</em>
              </h1>
              <p>Every finding comes with evidence you can check.</p>
            </div>
            <PaperSketch />
          </div>
          {loading ? (
            <LoadingIndicator label="Loading agents" />
          ) : (
            <Launcher agents={list} gitAvailable={gitAvailable} />
          )}
        </Block>
      )}

      {agents.error && (
        <ErrorState
          error={agents.error}
          onRetry={() => {
            agents.reload();
            if (runs.error) runs.reload();
          }}
        />
      )}

      {agents.data && list.length === 0 && (
        <EmptyState title="No agents installed">
          <p>
            Agents are Python packages registered under the <code>margin.agents</code> entry point. Install
            one alongside the API and it shows up here.
          </p>
        </EmptyState>
      )}

      {list.length > 0 && (
        <section className={styles.section}>
          <ListHead label="Agents" count={list.length}>
            <Link to="/agents" className="link" viewTransition>
              All agents <Icon name="forward" size={15} />
            </Link>
          </ListHead>
          <AgentIndex compact agents={list} gitAvailable={gitAvailable} />
        </section>
      )}

      {runs.error && !agents.error && <ErrorState error={runs.error} onRetry={runs.reload} />}

      {runs.data && runs.data.length > 0 && (
        <section className={styles.section}>
          <ListHead label="Recent runs">
            <Link to="/runs" className="link" viewTransition>
              All runs <Icon name="forward" size={15} />
            </Link>
          </ListHead>
          <RunList runs={runs.data} agents={list} />
        </section>
      )}
    </>
  );
}
