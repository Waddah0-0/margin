import { useAgents } from "../api/hooks";
import { AgentIndex } from "../components/AgentIndex";
import { Block, ListHead } from "../components/Block";
import { GitMissingBanner } from "../components/GitMissingBanner";
import { ListTools, useListFilter } from "../components/ListTools";
import { PageLoading } from "../components/Loading";
import { PageHead } from "../components/PageHead";
import { EmptyState, ErrorState } from "../components/States";
import { usePageTitle } from "../lib/title";
import styles from "./pages.module.css";

export function AgentsPage() {
  usePageTitle("Agents");
  const agents = useAgents();
  const list = agents.data?.agents ?? [];
  const gitAvailable = agents.data?.git_available ?? true;
  const showGitWarning = !gitAvailable && list.some((a) => a.requires_git);
  const search = useListFilter();
  const filtered = list.filter(
    (agent) =>
      (!search.filter || (agent.uses_llm ? "model" : "standalone") === search.filter) &&
      search.matches(agent.id, agent.name, agent.description, agent.primary_input),
  );
  const failed = Object.entries(agents.data?.load_errors ?? {});

  return (
    <>
      <PageHead
        title="Agents"
        lede="Choose an agent to see its inputs, adjust the options, and start a run."
      />

      {showGitWarning && <GitMissingBanner />}

      {agents.loading && !agents.data && <PageLoading label="Loading agents" />}
      {agents.error && <ErrorState error={agents.error} onRetry={agents.reload} />}

      {failed.length > 0 && (
        <Block label="Failed to load" count={failed.length} tone="red">
          <ul className={styles.loadErrors} role="alert">
            {failed.map(([id, reason]) => (
              <li key={id}>
                <code>{id}</code>
                <span>{reason}</span>
              </li>
            ))}
          </ul>
        </Block>
      )}

      {agents.data && list.length === 0 && (
        <EmptyState title="No agents installed">
          <p>
            Agents are Python packages registered under the <code>margin.agents</code> entry point.
          </p>
        </EmptyState>
      )}

      {list.length > 0 && (
        <section className={styles.section}>
          <ListHead label="Installed" count={filtered.length} />
          <Block rule={false} className={styles.filters}>
            <ListTools
              state={search}
              placeholder="Search agents"
              label="Model usage"
              options={{ "": "All agents", model: "Uses a model", standalone: "No model" }}
              refresh={agents.reload}
              loading={agents.loading}
              count={filtered.length}
            />
          </Block>
          <AgentIndex agents={filtered} gitAvailable={gitAvailable} />
        </section>
      )}
    </>
  );
}
