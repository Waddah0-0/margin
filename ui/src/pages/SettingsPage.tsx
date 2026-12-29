/**
 * Settings: which model the agents use. A local server (Ollama, LM Studio, llama.cpp,
 * vLLM), Anthropic or OpenAI; the model, picked from the provider's own live list; keys;
 * and a connection test. Saved on this computer by the API, and applied to the next run.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { useLoad } from "../api/hooks";
import {
  type ConnectionResult,
  fetchLLMSettings,
  fetchModels,
  type LLMSettings,
  type LLMSettingsUpdate,
  LOCAL_SERVERS,
  PROVIDER_NAME,
  type ProviderId,
  type ProviderSettings,
  saveLLMSettings,
  testConnection,
} from "../api/settings";
import { Block } from "../components/Block";
import { Button } from "../components/Button";
import { Icon } from "../components/Icon";
import { PageLoading } from "../components/Loading";
import { PageHead } from "../components/PageHead";
import { ErrorState } from "../components/States";
import { PlainTextField } from "../form/Fields";
import { usePageTitle } from "../lib/title";
import styles from "./SettingsPage.module.css";

/** The host part of a local server address, so presets can keep it (e.g. in Docker). */
function presetHost(url: string): string {
  try {
    const host = new URL(url).hostname;
    return host === "host.docker.internal" ? host : "localhost";
  } catch {
    return "localhost";
  }
}

type SourceName = ProviderSettings["model_source"];

function SourceNote({ source, what }: { source: SourceName; what: string }) {
  if (source === "environment") {
    return (
      <p className={styles.source} data-kind="locked">
        <Icon name="lock" size={14} /> {what} is set by an environment variable, which takes priority over
        what you save here.
      </p>
    );
  }
  if (source === "env_file") {
    return (
      <p className={styles.source}>
        <Icon name="info" size={14} /> {what} comes from your .env file. Saving here overrides it.
      </p>
    );
  }
  return null;
}

interface Draft {
  provider: ProviderId;
  localUrl: string;
  models: Record<ProviderId, string>;
  keys: Partial<Record<ProviderId, string>>; // only what the user typed; never filled from the server
  maxCost: string;
}

function draftFrom(settings: LLMSettings): Draft {
  const models = Object.fromEntries(settings.providers.map((p) => [p.id, p.model])) as Record<
    ProviderId,
    string
  >;
  return {
    provider: settings.provider,
    localUrl: settings.local_base_url,
    models,
    keys: {},
    maxCost: String(settings.max_cost_usd),
  };
}

function changes(settings: LLMSettings, draft: Draft): LLMSettingsUpdate {
  const update: LLMSettingsUpdate = {};
  if (draft.provider !== settings.provider) update.provider = draft.provider;
  if (draft.localUrl.trim() !== settings.local_base_url) update.local_base_url = draft.localUrl.trim();
  const models: Partial<Record<ProviderId, string>> = {};
  for (const p of settings.providers) {
    const value = draft.models[p.id]?.trim() ?? "";
    if (value !== p.model) models[p.id] = value === p.default_model ? "" : value;
  }
  if (Object.keys(models).length) update.models = models;
  const keys = Object.fromEntries(Object.entries(draft.keys).filter(([, v]) => v !== undefined));
  if (Object.keys(keys).length) update.keys = keys;
  const cost = Number(draft.maxCost);
  if (draft.maxCost.trim() && Number.isFinite(cost) && cost !== settings.max_cost_usd)
    update.max_cost_usd = cost;
  return update;
}

/** One provider as a line of the list: its name, the model it would use, where prompts go. */
function ProviderRow({
  provider,
  selected,
  inUse,
  onSelect,
}: {
  provider: ProviderSettings;
  selected: boolean;
  inUse: boolean;
  onSelect: () => void;
}) {
  const ready = !provider.needs_key || provider.key_set;
  return (
    <button type="button" className={styles.provider} aria-pressed={selected} onClick={onSelect}>
      <span className={styles.providerName}>{PROVIDER_NAME[provider.id]}</span>
      <code className={styles.providerModel}>{provider.model}</code>
      <span className={styles.providerNote} data-warn={!ready}>
        {provider.on_device
          ? "Stays on this computer"
          : ready
            ? `Key ${provider.key_hint}`
            : "Needs an API key"}
      </span>
      <span className={styles.providerUse}>
        {inUse && (
          <span className="tag" data-tone="ink">
            In use
          </span>
        )}
      </span>
    </button>
  );
}

function ModelPicker({
  provider,
  value,
  onChange,
  canRefresh,
}: {
  provider: ProviderSettings;
  value: string;
  onChange: (value: string) => void;
  canRefresh: boolean;
}) {
  const [models, setModels] = useState<string[] | null>(null);
  const [error, setError] = useState<string>();
  const [loading, setLoading] = useState(false);
  const listId = `models-${provider.id}`;

  const sequence = useRef(0);
  const load = async () => {
    const request = ++sequence.current;
    setLoading(true);
    setError(undefined);
    try {
      const names = await fetchModels(provider.id);
      if (request === sequence.current) setModels(names);
    } catch (err) {
      if (request !== sequence.current) return;
      setModels(null);
      setError((err as Error).message);
    } finally {
      if (request === sequence.current) setLoading(false);
    }
  };

  // The server lists models for the saved connection only.
  // biome-ignore lint/correctness/useExhaustiveDependencies: fetch on mount and on connection changes only
  useEffect(() => {
    setModels(null);
    setError(undefined);
    setLoading(false);
    if (canRefresh) void load();
    return () => {
      sequence.current++;
    };
  }, [canRefresh, provider.id]);

  return (
    <div className={styles.modelPicker}>
      <PlainTextField
        label="Model name"
        value={value}
        onChange={onChange}
        list={listId}
        support={
          error
            ? undefined
            : models
              ? `${models.length} model${models.length === 1 ? "" : "s"} available. Type to filter, or enter any name. Default: ${provider.default_model}.`
              : `Default: ${provider.default_model}.`
        }
        error={error}
      />
      <datalist id={listId}>
        {(models ?? []).map((m) => (
          <option key={m} value={m} />
        ))}
      </datalist>
      <Button
        variant="text"
        size="s"
        icon={loading ? "spinner" : "refresh"}
        onClick={load}
        disabled={loading || !canRefresh}
      >
        Refresh list
      </Button>
      {!canRefresh && <p className="muted">Save the connection details to load the model list.</p>}
    </div>
  );
}

export function SettingsPage() {
  usePageTitle("Settings");
  const loaded = useLoad(fetchLLMSettings);
  const [settings, setSettings] = useState<LLMSettings>();
  const [draft, setDraft] = useState<Draft>();
  const [focus, setFocus] = useState<ProviderId>("local");
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [saveError, setSaveError] = useState<string>();
  const [check, setCheck] = useState<ConnectionResult | "running">();

  useEffect(() => {
    if (loaded.data) {
      setSettings(loaded.data);
      setDraft(draftFrom(loaded.data));
      setFocus(loaded.data.provider);
    }
  }, [loaded.data]);

  const pending = useMemo(() => (settings && draft ? changes(settings, draft) : {}), [settings, draft]);
  const dirty = Object.keys(pending).length > 0;

  if (loaded.loading && !settings) return <PageLoading label="Loading settings" />;
  if (loaded.error || !settings || !draft) {
    return loaded.error ? <ErrorState error={loaded.error} onRetry={loaded.reload} /> : null;
  }

  const provider = settings.providers.find((p) => p.id === focus) as ProviderSettings;
  const busy = saving || check === "running";
  const removingKey = draft.keys[focus] === "";
  const hasKey = draft.keys[focus] === undefined ? provider.key_set : Boolean(draft.keys[focus]?.trim());
  const set = (patch: Partial<Draft>) => {
    setDraft({ ...draft, ...patch });
    setSaveError(undefined);
    setSaved(false);
    setCheck(undefined);
  };

  const save = async () => {
    if (!settings.saving_enabled || busy) return false;
    setSaving(true);
    setSaveError(undefined);
    try {
      const next = await saveLLMSettings(pending);
      setSettings(next);
      setDraft(draftFrom(next));
      setSaved(true);
      return true;
    } catch (err) {
      setSaveError((err as Error).message);
      return false;
    } finally {
      setSaving(false);
    }
  };

  const runCheck = async () => {
    if (busy || (dirty && !(await save()))) return;
    setCheck("running");
    try {
      setCheck(await testConnection(focus, draft.models[focus]));
    } catch (err) {
      setCheck({
        ok: false,
        provider: focus,
        model: draft.models[focus],
        latency_ms: null,
        message: (err as Error).message,
      });
    }
  };

  return (
    <>
      <PageHead title="Settings" lede="Choose the default model for new runs and test your connection." />

      <fieldset disabled={busy} className={styles.settings}>
        <legend className="visually-hidden">Model settings</legend>
        <Block label="Provider" note={`Default for new runs: ${PROVIDER_NAME[settings.provider]}`}>
          <fieldset className={styles.providers}>
            <legend className="visually-hidden">Provider</legend>
            {settings.providers.map((p) => (
              <ProviderRow
                key={p.id}
                provider={{ ...p, model: draft.models[p.id] || p.model }}
                selected={focus === p.id}
                inUse={settings.provider === p.id}
                onSelect={() => {
                  setFocus(p.id);
                  setCheck(undefined);
                }}
              />
            ))}
          </fieldset>
          <SourceNote source={settings.provider_source} what="The provider" />

          {!provider.on_device && (
            <p className={styles.privacy}>
              With {PROVIDER_NAME[provider.id]}, agents send their prompts to {PROVIDER_NAME[provider.id]}.
              For the AI Code Detector that means samples of the code it reads. A local server keeps
              everything on this computer.
            </p>
          )}

          {draft.provider !== provider.id && (
            <div className={styles.useRow}>
              <Button
                variant="outlined"
                size="s"
                icon="check"
                disabled={provider.needs_key && !hasKey}
                onClick={() => set({ provider: provider.id })}
              >
                Set {PROVIDER_NAME[provider.id]} as default
              </Button>
              <span>You can set up {PROVIDER_NAME[provider.id]} without switching.</span>
            </div>
          )}
        </Block>

        {provider.id === "local" && (
          <Block label="Server" note="Any server with an OpenAI-compatible API">
            <div className={styles.stack}>
              <fieldset className={styles.presets}>
                <legend className="visually-hidden">Local server</legend>
                {LOCAL_SERVERS.map((s) => {
                  // keep the host the address already uses: inside Docker that is the
                  // host machine (host.docker.internal), not the container's own localhost
                  const url = s.url.replace("localhost", presetHost(draft.localUrl));
                  return (
                    <button
                      key={s.name}
                      type="button"
                      className={styles.preset}
                      aria-pressed={draft.localUrl.replace(/\/$/, "") === url}
                      onClick={() => set({ localUrl: url })}
                    >
                      {s.name}
                      <span>{s.url.replace("http://localhost", "")}</span>
                    </button>
                  );
                })}
              </fieldset>
              <PlainTextField
                label="Server address"
                type="url"
                value={draft.localUrl}
                onChange={(v) => set({ localUrl: v })}
              />
              <SourceNote source={settings.local_base_url_source} what="The address" />
            </div>
          </Block>
        )}

        {(provider.needs_key || provider.id === "local") && (
          <Block
            label="API key"
            note={provider.id === "local" ? "Only if your server needs one" : "Never shown again once saved"}
          >
            <div className={styles.stack}>
              <PlainTextField
                label={`${PROVIDER_NAME[provider.id]} key`}
                type="password"
                value={draft.keys[provider.id] ?? ""}
                onChange={(v) => set({ keys: { ...draft.keys, [provider.id]: v.trim() ? v : undefined } })}
                placeholder={
                  removingKey
                    ? "Key will be removed on save"
                    : provider.key_set
                      ? `Saved key ${provider.key_hint} · type to replace`
                      : undefined
                }
                support="Kept on this computer. It is never shown again, only its last four characters."
              />
              {provider.key_set && provider.key_source === "saved" && (
                <Button
                  variant="text"
                  size="s"
                  icon={removingKey ? "replay" : "close"}
                  onClick={() =>
                    set({ keys: { ...draft.keys, [provider.id]: removingKey ? undefined : "" } })
                  }
                >
                  {removingKey ? "Undo key removal" : "Remove saved key"}
                </Button>
              )}
              <SourceNote source={provider.key_source} what="The key" />
            </div>
          </Block>
        )}

        <Block label="Model">
          <div className={styles.stack}>
            <ModelPicker
              provider={provider}
              value={draft.models[provider.id] ?? ""}
              onChange={(v) => set({ models: { ...draft.models, [provider.id]: v } })}
              key={provider.id}
              canRefresh={
                (!provider.needs_key || provider.key_set) &&
                draft.keys[focus] === undefined &&
                (focus !== "local" || draft.localUrl.trim() === settings.local_base_url)
              }
            />
            <SourceNote source={provider.model_source} what="The model" />
          </div>
        </Block>

        {!provider.on_device && (
          <Block label="Spending limit" note="Per run, in US dollars">
            <PlainTextField
              label="Limit (USD)"
              type="number"
              value={draft.maxCost}
              onChange={(v) => set({ maxCost: v })}
              support="A run stops calling the model once its estimated cost reaches this."
            />
          </Block>
        )}
      </fieldset>
      <Block note={settings.settings_file ? <span>Saved in {settings.settings_file}</span> : undefined}>
        <div className={styles.actions}>
          <Button
            icon={saving ? "spinner" : "check"}
            onClick={save}
            disabled={!dirty || busy || !settings.saving_enabled}
          >
            {saving ? "Saving" : "Save"}
          </Button>
          <Button
            variant="outlined"
            icon={check === "running" ? "spinner" : "test"}
            onClick={runCheck}
            disabled={busy || (dirty && !settings.saving_enabled) || (provider.needs_key && !hasKey)}
          >
            {check === "running" ? "Testing…" : dirty ? "Save & test" : "Test"}{" "}
            {check === "running" ? "" : PROVIDER_NAME[focus]}
          </Button>
          {saved && !dirty && (
            <span className={styles.ok}>
              <Icon name="check" size={14} /> Saved
            </span>
          )}
          {dirty && !saving && (
            <>
              <span className={styles.unsaved}>
                {draft.provider !== settings.provider
                  ? `New default: ${PROVIDER_NAME[draft.provider]}`
                  : "Unsaved changes"}
              </span>
              <Button variant="text" onClick={() => set(draftFrom(settings))}>
                Discard changes
              </Button>
            </>
          )}
        </div>
        {saveError && (
          <p className={styles.result} data-ok="false" role="alert">
            <Icon name="error" size={16} /> {saveError}
          </p>
        )}
        {check && check !== "running" && (
          <p className={styles.result} data-ok={check.ok} role="status">
            <Icon name={check.ok ? "check" : "error"} size={16} />
            <span>
              <b>
                {check.ok ? `${check.model} works` : `${check.model || PROVIDER_NAME[focus]} did not answer`}
              </b>
              {check.ok && check.latency_ms !== null
                ? ` · ${(check.latency_ms / 1000).toFixed(1)} s · `
                : " · "}
              {check.message}
            </span>
          </p>
        )}
        {!settings.saving_enabled && (
          <p className={styles.source} data-kind="locked">
            <Icon name="lock" size={14} /> Saving is turned off on this server (MARGIN_CONFIG_FILE is empty).
          </p>
        )}
      </Block>
    </>
  );
}
