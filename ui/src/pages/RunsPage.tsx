import { useAgents, useRuns } from "../api/hooks";
import { Block, ListHead } from "../components/Block";
import { LinkButton } from "../components/Button";
import { ListTools, useListFilter } from "../components/ListTools";
import { PageLoading } from "../components/Loading";
import { PageHead } from "../components/PageHead";
import { RunList } from "../components/RunList";
import { EmptyState, ErrorState } from "../components/States";
import { usePageTitle } from "../lib/title";
import styles from "./pages.module.css";

export function RunsPage() {
  usePageTitle("Runs");
  const runs = useRuns(100);
  const agents = useAgents();
  const search = useListFilter();
  const index = new Map(agents.data?.agents.map((agent) => [agent.id, agent]));
  const filtered = (runs.data ?? []).filter((run) => {
    const agent = index.get(run.agent_id);
    const input = agent?.primary_input ? run.input?.[agent.primary_input] : undefined;
    const status =
      run.status === "done" && run.result && run.result.status !== "ok" ? run.result.status : run.status;
    return (
      (!search.filter || search.filter === status) &&
      search.matches(
        run.run_id,
        run.agent_id,
        agent?.name,
        typeof input === "string" ? input : undefined,
        run.result?.summary,
        run.progress?.message,
      )
    );
  });

  return (
    <>
      <PageHead
        title="Runs"
        lede="Follow active runs and review recent results. Export any result you want to keep."
      />

      {runs.loading && !runs.data && <PageLoading label="Loading runs" />}
      {runs.error && <ErrorState error={runs.error} onRetry={runs.reload} />}

      {runs.data && runs.data.length === 0 && (
        <EmptyState
          title="No runs yet"
          action={
            <LinkButton variant="filled" to="/agents" icon="play" viewTransition>
              Run an agent
            </LinkButton>
          }
        >
          <p>Start one from an agent's page and it will show up here.</p>
        </EmptyState>
      )}

      {runs.data && runs.data.length > 0 && (
        <section className={styles.section}>
          <ListHead label="Log" count={filtered.length} />
          <Block rule={false} className={styles.filters}>
            <ListTools
              state={search}
              placeholder="Search runs, inputs, and summaries"
              label="Run status"
              options={{
                "": "All statuses",
                running: "Running",
                queued: "Queued",
                waiting: "Needs your answer",
                done: "Done",
                error: "Failed",
                partial: "Partial",
                cancelled: "Cancelled",
              }}
              refresh={runs.reload}
              loading={runs.loading}
              count={filtered.length}
            />
          </Block>
          <RunList runs={filtered} agents={agents.data?.agents ?? []} />
        </section>
      )}
    </>
  );
}
