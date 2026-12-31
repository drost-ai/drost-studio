import { useEffect, useMemo, useRef, useState, type ComponentProps } from "react";
import {
  ArrowLeft,
  Check,
  Cpu,
  Database,
  FileCode2,
  FlaskConical,
  FolderSearch,
  KeyRound,
  Laptop,
  Layers,
  Lock,
  PanelLeft,
  Pencil,
  PlugZap,
  Plus,
  RefreshCw,
  Server,
  Shield,
  SlidersHorizontal,
  Star,
  Terminal,
  Trash2,
  Unlock,
  X,
  Zap,
} from "lucide-react";
import {
  CHECK_MESSAGES,
  describeError,
  matchRuntimeCompatibility,
  studio,
  type AcpRuntime,
  type BundledRuntimeStatus,
  type CaseSummary,
  type UsageRow,
  type ConnectionCheck,
  type ConnectorsConfig,
  type CredentialBackend,
  type CredentialStatus,
  type ExecutionMachine,
  type MachinesSnapshot,
  type PortableProfile,
  type ProviderKind,
  type ProvidersSnapshot,
  type RedSubject,
} from "./api";
import { IconButton } from "./Controls";
import { FolderBrowserModal } from "./FolderBrowserModal";
import { SshMachineModal } from "./SshMachineModal";
import {
  DEFAULT_SHORTCUTS,
  shortcutForEvent,
  toggleFavorite,
  updatePreferences,
  usePreferences,
  type Preferences,
} from "./preferences";
import { StartGuide } from "./Welcome";

export const SETTINGS_TABS = [
  { id: "models", label: "Models" },
  { id: "keys", label: "Keys" },
  { id: "machines", label: "Machines (SSH)" },
  { id: "runtimes", label: "Runtimes & Profiles" },
  { id: "connectors", label: "Connectors & Scope" },
  { id: "general", label: "General" },
  { id: "usage", label: "Usage" },
  { id: "diagnostics", label: "Diagnostics" },
] as const;

export type SettingsTab = (typeof SETTINGS_TABS)[number]["id"];

const PROVIDER_KINDS: { value: ProviderKind; label: string }[] = [
  { value: "openai", label: "OpenAI API key" },
  { value: "anthropic", label: "Anthropic API key" },
  { value: "google", label: "Google Gemini API key" },
  {
    value: "openai_compatible",
    label: "OpenAI-compatible server (Fireworks, OpenRouter, DeepSeek, custom)",
  },
  {
    value: "local",
    label: "Local server, no key (Ollama, vLLM, LM Studio)",
  },
];

const CREDENTIAL_BACKENDS: {
  value: CredentialBackend;
  label: string;
  detail: string;
}[] = [
  {
    value: "encrypted_vault",
    label: "Studio Private Vault",
    detail: "AES-256-GCM encrypted host vault in your private Studio data folder. Unlocked when logged in.",
  },
  {
    value: "passphrase_vault",
    label: "Passphrase-locked Vault",
    detail: "AES-256-GCM encrypted file derived from a 12+ character passphrase; lockable on demand.",
  },
  {
    value: "macos_keychain",
    label: "macOS Keychain",
    detail: "OS-managed login keychain encryption via Electron safeStorage.",
  },
];

const SAMPLE_CUSTOM_PROFILE = JSON.stringify(
  {
    spec: "studio.profile/0.1",
    id: "custom.blue.cloudtrail-audit",
    version: "1.0.0",
    display: {
      group: "Blue",
      subject: "Events",
      label: "CloudTrail Privilege Audit",
    },
    instructions:
      "Review IAM and AssumeRole events in the supplied snapshot. Count privileged actions, cite every referenced event with [E<rev>#<id>], and report missing coverage.",
    requires: ["events.view.v1", "draft.cited.v1"],
    optional: ["timeline.v1"],
    inputs: { view: "events.view.v1" },
    output: "draft.cited.v1",
    evaluations: ["counts", "cited-evidence"],
  },
  null,
  2,
);

export function SettingsPage({
  tab,
  onTab,
  onBack,
  rail,
  toggleRail,
  version,
  theme,
  onThemeChange,
  runtimeStatus,
  machines,
  providers,
  credentials,
  profiles,
  runtimes,
  capabilities,
  connectors,
  onRefreshWorkspace,
  cases,
  onBackup,
  onRestore,
  onArchive,
}: {
  tab: SettingsTab;
  onTab: (next: SettingsTab) => void;
  onBack: () => void;
  rail: boolean;
  toggleRail: () => void;
  version: string;
  theme: "midnight" | "graphite";
  onThemeChange: (next: "midnight" | "graphite") => void;
  runtimeStatus: BundledRuntimeStatus;
  machines: MachinesSnapshot;
  providers: ProvidersSnapshot;
  credentials: CredentialStatus;
  profiles: PortableProfile[];
  runtimes: AcpRuntime[];
  capabilities: string[];
  connectors: ConnectorsConfig;
  onRefreshWorkspace: () => Promise<void>;
  cases: CaseSummary[];
  onBackup: () => void;
  onRestore: () => void;
  onArchive: () => void;
}) {
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    if (!notice) return;
    const t = window.setTimeout(() => setNotice(""), 5500);
    return () => window.clearTimeout(t);
  }, [notice]);

  const runAction = async <T,>(
    fn: () => Promise<T>,
    done?: string | ((res: T) => string),
  ): Promise<T | null> => {
    setError("");
    setNotice("");
    try {
      const res = await fn();
      await onRefreshWorkspace();
      if (done) setNotice(typeof done === "function" ? done(res) : done);
      return res;
    } catch (err) {
      setError(describeError(err));
      return null;
    }
  };

  return (
    <div className="work settings-work">
      <header className="top">
        {!rail && (
          <IconButton
            label="Show sidebar"
            icon={PanelLeft}
            action={toggleRail}
          />
        )}
        <strong>Settings</strong>
        <span className="slash">/</span>
        <span className="muted">
          {SETTINGS_TABS.find((t) => t.id === tab)?.label}
        </span>
        <div className="grow" />
        <button type="button" className="ghost-btn" onClick={onBack}>
          <ArrowLeft size={14} />
          Back to workspace
        </button>
      </header>

      <div className="settings-scroll">
        <div className="settings-shell">
          <div className="settings-header">
            <h1>Studio Settings</h1>
            <p className="muted">
              Manage providers, credentials and runtimes, personalize Studio, and review local usage.
            </p>
          </div>

          <div role="tablist" aria-label="Settings sections" className="settings-tabs">
            {SETTINGS_TABS.map((item) => (
              <button
                key={item.id}
                type="button"
                role="tab"
                id={`settings-tab-${item.id}`}
                aria-selected={tab === item.id}
                onClick={() => {
                  setError("");
                  setNotice("");
                  onTab(item.id);
                }}
                className={`settings-tab ${tab === item.id ? "active" : ""}`}
              >
                {item.label}
              </button>
            ))}
          </div>

          <div
            role="tabpanel"
            aria-labelledby={`settings-tab-${tab}`}
            className="settings-body"
          >
            {tab === "models" && (
              <ModelsSection providers={providers} runAction={runAction} />
            )}
            {tab === "keys" && (
              <KeysSection credentials={credentials} runAction={runAction} />
            )}
            {tab === "machines" && (
              <MachinesSection
                machines={machines}
                runtimeStatus={runtimeStatus}
                runAction={runAction}
              />
            )}
            {tab === "runtimes" && (
              <RuntimesProfilesSection
                runtimeStatus={runtimeStatus}
                profiles={profiles}
                runtimes={runtimes}
                capabilities={capabilities}
                runAction={runAction}
              />
            )}
            {tab === "connectors" && (
              <ConnectorsSection connectors={connectors} runAction={runAction} />
            )}
            {tab === "general" && (
              <GeneralSection
                theme={theme}
                onThemeChange={onThemeChange}
                cases={cases}
                onBackup={onBackup}
                onRestore={onRestore}
                onArchive={onArchive}
              />
            )}
            {tab === "usage" && <UsageSection cases={cases} providers={providers} />}
            {tab === "diagnostics" && (
              <DiagnosticsSection
                version={version}
                runtimeStatus={runtimeStatus}
                providers={providers}
                credentials={credentials}
                profiles={profiles}
                runtimes={runtimes}
              />
            )}
          </div>

          {(notice || error) && (
            <div className="settings-toast-wrap">
              {notice && (
                <div role="status" aria-live="polite" className="settings-toast ok">
                  <Check size={15} className="teal" />
                  <span>{notice}</span>
                  <button
                    type="button"
                    aria-label="Dismiss message"
                    onClick={() => setNotice("")}
                  >
                    <X size={14} />
                  </button>
                </div>
              )}
              {error && (
                <div role="alert" className="settings-toast err">
                  <span>{error}</span>
                  <button
                    type="button"
                    aria-label="Dismiss error"
                    onClick={() => setError("")}
                  >
                    <X size={14} />
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

type RunFn = <T>(
  fn: () => Promise<T>,
  done?: string | ((res: T) => string),
) => Promise<T | null>;

const CONTEXT_WINDOW_PRESETS: ReadonlyArray<{ label: string; value: string }> = [
  { label: "Auto", value: "" },
  { label: "128K", value: "131072" },
  { label: "200K", value: "200000" },
  { label: "256K", value: "262144" },
  { label: "1M", value: "1000000" },
];

const MAX_OUTPUT_PRESETS: ReadonlyArray<{ label: string; value: string }> = [
  { label: "Auto", value: "" },
  { label: "16K", value: "16384" },
  { label: "32K", value: "32768" },
  { label: "64K", value: "65536" },
  { label: "128K", value: "128000" },
];

function formatTokenCountShort(n: number): string {
  if (n >= 1_000_000 && n % 1_000_000 === 0) return `${n / 1_000_000}M`;
  if (n >= 1024 && n % 1024 === 0 && (n & (n - 1)) === 0) return `${n / 1024}K`;
  if (n >= 1000 && n % 1000 === 0) return `${n / 1000}K`;
  return n.toLocaleString("en-US");
}

function summarizeProviderLimits(prof: {
  max_context_length: number | null;
  max_output_tokens: number | null;
  compaction_threshold_tokens: number | null;
}): string {
  const ctx = prof.max_context_length
    ? `${formatTokenCountShort(prof.max_context_length)} ctx`
    : "Auto ctx";
  const out = prof.max_output_tokens
    ? `${formatTokenCountShort(prof.max_output_tokens)} out`
    : "Auto out";
  const cmp = prof.compaction_threshold_tokens
    ? prof.max_context_length
      ? `${Math.round((prof.compaction_threshold_tokens / prof.max_context_length) * 100)}% compact`
      : `${formatTokenCountShort(prof.compaction_threshold_tokens)} compact`
    : "80% compact";
  return `${ctx} · ${out} · ${cmp}`;
}

function cleanLimitDigits(raw: string): string {
  return raw.replace(/[,_\s]/g, "").trim();
}

function ProviderLimitsFields({
  idPrefix,
  contextTokens,
  onContextChange,
  outputTokens,
  onOutputChange,
  compactionTokens,
  onCompactionChange,
}: {
  idPrefix: string;
  contextTokens: string;
  onContextChange: (v: string) => void;
  outputTokens: string;
  onOutputChange: (v: string) => void;
  compactionTokens: string;
  onCompactionChange: (v: string) => void;
}) {
  const cleanCtx = cleanLimitDigits(contextTokens);
  const cleanOut = cleanLimitDigits(outputTokens);
  const cleanCmp = cleanLimitDigits(compactionTokens);
  const parsedCtx = Number(cleanCtx);
  const baseCtx =
    Number.isInteger(parsedCtx) && parsedCtx >= 8_000 ? parsedCtx : 200_000;
  const auto80 = Math.round(baseCtx * 0.8);

  const compactionRatioPresets = [
    { label: "80% (default)", value: "" },
    { label: "70%", value: String(Math.round(baseCtx * 0.7)) },
    { label: "85%", value: String(Math.round(baseCtx * 0.85)) },
    { label: "90%", value: String(Math.round(baseCtx * 0.9)) },
  ];

  return (
    <>
      <label htmlFor={`${idPrefix}-ctx`}>Context window</label>
      <div className="limits-field-stack">
        <input
          id={`${idPrefix}-ctx`}
          type="text"
          inputMode="numeric"
          className="s-input code-input"
          value={contextTokens}
          onChange={(e) => onContextChange(e.target.value)}
          placeholder="Auto (e.g. 200000 or 262144 tokens)"
        />
        <div className="preset-chip-row">
          {CONTEXT_WINDOW_PRESETS.map((preset) => (
            <button
              key={preset.label}
              type="button"
              className={`preset-chip ${cleanCtx === preset.value ? "active" : ""}`}
              onClick={() => onContextChange(preset.value)}
            >
              {preset.label}
            </button>
          ))}
        </div>
      </div>

      <label htmlFor={`${idPrefix}-out`}>Max output tokens</label>
      <div className="limits-field-stack">
        <input
          id={`${idPrefix}-out`}
          type="text"
          inputMode="numeric"
          className="s-input code-input"
          value={outputTokens}
          onChange={(e) => onOutputChange(e.target.value)}
          placeholder="Auto (covers reasoning + tool calls)"
        />
        <div className="preset-chip-row">
          {MAX_OUTPUT_PRESETS.map((preset) => (
            <button
              key={preset.label}
              type="button"
              className={`preset-chip ${cleanOut === preset.value ? "active" : ""}`}
              onClick={() => onOutputChange(preset.value)}
            >
              {preset.label}
            </button>
          ))}
        </div>
      </div>

      <label htmlFor={`${idPrefix}-cmp`}>Compaction threshold</label>
      <div className="limits-field-stack">
        <input
          id={`${idPrefix}-cmp`}
          type="text"
          inputMode="numeric"
          className="s-input code-input"
          value={compactionTokens}
          onChange={(e) => onCompactionChange(e.target.value)}
          placeholder={
            cleanCtx
              ? `Default: 80% (${auto80.toLocaleString("en-US")} tokens)`
              : "Default: 80% of context window"
          }
        />
        <div className="preset-chip-row">
          {compactionRatioPresets.map((preset) => (
            <button
              key={preset.label}
              type="button"
              className={`preset-chip ${cleanCmp === preset.value ? "active" : ""}`}
              onClick={() => onCompactionChange(preset.value)}
            >
              {preset.label}
            </button>
          ))}
        </div>
        <p className="limits-hint">
          Auto-compacts older messages once input reaches this threshold (80% by default) so reasoning and tool calls always keep full output headroom.
        </p>
      </div>
    </>
  );
}

function ModelsSection({
  providers,
  runAction,
}: {
  providers: ProvidersSnapshot;
  runAction: RunFn;
}) {
  const [roles, setRoles] = useState(providers.roles);
  const [checks, setChecks] = useState<Record<string, ConnectionCheck | "running">>({});
  const [replacingKeyFor, setReplacingKeyFor] = useState<string | null>(null);
  const [editingModelFor, setEditingModelFor] = useState<string | null>(null);
  const [draftModelValue, setDraftModelValue] = useState("");
  const [editingLimitsFor, setEditingLimitsFor] = useState<string | null>(null);
  const [draftContextTokens, setDraftContextTokens] = useState("");
  const [draftOutputTokens, setDraftOutputTokens] = useState("");
  const [draftCompactionTokens, setDraftCompactionTokens] = useState("");
  const [confirmRemove, setConfirmRemove] = useState<string | null>(null);
  const replaceInputRef = useRef<HTMLInputElement>(null);

  // Add Provider form state
  const [kind, setKind] = useState<ProviderKind>("openai");
  const [name, setName] = useState("");
  const [apiMode, setApiMode] = useState<"responses" | "chat_completions">("responses");
  const [baseUrl, setBaseUrl] = useState("");
  const [model, setModel] = useState("");
  const [newContextTokens, setNewContextTokens] = useState("");
  const [newOutputTokens, setNewOutputTokens] = useState("");
  const [newCompactionTokens, setNewCompactionTokens] = useState("");
  const [detectedModels, setDetectedModels] = useState<string[]>([]);
  const [probing, setProbing] = useState(false);
  const [allowPrivateHttp, setAllowPrivateHttp] = useState(false);
  const keyInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setRoles(providers.roles);
  }, [providers.roles]);

  const selectableProviders = [
    ...providers.studioProfiles.map((p) => ({
      id: p.id,
      label: `${p.name} (${p.model}) · Studio`,
    })),
    ...providers.tessProfiles
      .filter((p) => p.selectable)
      .map((p) => ({
        id: p.id,
        label: `${p.name} (${p.model}) · Tess`,
      })),
  ];

  const needsUrl = kind === "openai_compatible" || kind === "local";
  const isPrivateHttpCandidate =
    needsUrl &&
    baseUrl.trim().startsWith("http://") &&
    !baseUrl.trim().startsWith("http://localhost") &&
    !baseUrl.trim().startsWith("http://127.");

  const handleTest = async (profileName: string) => {
    setChecks((prev) => ({ ...prev, [profileName]: "running" }));
    try {
      const result = await studio.testProvider(profileName);
      setChecks((prev) => ({ ...prev, [profileName]: result }));
    } catch (err) {
      setChecks((prev) => ({
        ...prev,
        [profileName]: { state: "failed", code: describeError(err), models: [] },
      }));
    }
  };

  const handleDetectModels = async () => {
    const apiKey = keyInputRef.current?.value.trim() ?? "";
    setProbing(true);
    await runAction(
      async () => {
        const res = await studio.probeProvider({
          kind,
          base_url: needsUrl ? baseUrl.trim() || null : null,
          api_key: kind === "local" ? null : apiKey,
          no_auth: kind === "local",
        });
        if (res.state === "available" && res.models.length > 0) {
          setDetectedModels(res.models);
          if (!model.trim()) setModel(res.models[0]);
          return `Detected ${res.models.length} chat models.`;
        }
        if (res.state === "unsupported") {
          return "Endpoint reachable (enter model ID manually).";
        }
        throw new Error(CHECK_MESSAGES[res.code] ?? "Could not list models from this endpoint.");
      },
      (msg) => msg,
    );
    setProbing(false);
  };

  return (
    <div className="settings-stack">
      <section className="settings-card">
        <h3>
          <SlidersHorizontal size={16} />
          Model roles
        </h3>
        <p className="muted">
          Choose which provider profile runs new investigations by default. Individual sessions can override this anytime from New Session or the Composer bar.
        </p>
        <div className="form-grid">
          <label htmlFor="role-default">Workspace default</label>
          <select
            id="role-default"
            className="s-input"
            value={roles.default ?? ""}
            onChange={(e) => setRoles({ ...roles, default: e.target.value || null })}
          >
            <option value="">Automatic (first configured provider or offline)</option>
            {selectableProviders.map((p) => (
              <option key={p.id} value={p.id}>
                {p.label}
              </option>
            ))}
          </select>

          <label htmlFor="role-red">Red investigations</label>
          <select
            id="role-red"
            className="s-input"
            value={roles.red ?? ""}
            onChange={(e) => setRoles({ ...roles, red: e.target.value || null })}
          >
            <option value="">Same as workspace default</option>
            {selectableProviders.map((p) => (
              <option key={p.id} value={p.id}>
                {p.label}
              </option>
            ))}
          </select>

          <label htmlFor="role-blue">Blue investigations</label>
          <select
            id="role-blue"
            className="s-input"
            value={roles.blue ?? ""}
            onChange={(e) => setRoles({ ...roles, blue: e.target.value || null })}
          >
            <option value="">Same as workspace default</option>
            {selectableProviders.map((p) => (
              <option key={p.id} value={p.id}>
                {p.label}
              </option>
            ))}
          </select>

          <label htmlFor="role-coding">Coding agent</label>
          <select
            id="role-coding"
            className="s-input"
            value={roles.coding ?? ""}
            onChange={(e) => setRoles({ ...roles, coding: e.target.value || null })}
          >
            <option value="">Same as workspace default</option>
            {selectableProviders.map((p) => (
              <option key={p.id} value={p.id}>
                {p.label}
              </option>
            ))}
          </select>

          <span />
          <div>
            <button
              type="button"
              className="primary"
              onClick={() => void runAction(() => studio.updateRoles(roles), "Model role defaults saved.")}
            >
              Save roles
            </button>
          </div>
        </div>
      </section>

      <section className="settings-card">
        <h3>
          <Server size={16} />
          Studio Providers
        </h3>
        {providers.studioProfiles.length === 0 ? (
          <p className="muted">No Studio-managed providers yet. Add one below.</p>
        ) : (
          <ul className="provider-list">
            {providers.studioProfiles.map((prof) => {
              const check = checks[prof.name];
              return (
                <li key={prof.id} className="provider-item">
                  <div className="provider-row">
                    <div className="provider-meta">
                      <strong>{prof.name}</strong>
                      <span className="muted">
                        {prof.kind} · {prof.protocol} · <code>{prof.model}</code>
                      </span>
                      {prof.base_url && (
                        <small className="code">{prof.base_url}</small>
                      )}
                      <span className="pill-badge" title="Token & compaction limits">
                        {summarizeProviderLimits(prof)}
                      </span>
                      {prof.roles.map((r) => (
                        <span key={r} className="pill-badge">
                          {r}
                        </span>
                      ))}
                    </div>
                    <div className="provider-actions">
                      <button
                        type="button"
                        className="s-btn"
                        disabled={check === "running"}
                        onClick={() => void handleTest(prof.name)}
                      >
                        <PlugZap size={13} />
                        {check === "running" ? "Testing…" : "Test"}
                      </button>
                      <button
                        type="button"
                        className="s-btn"
                        onClick={() => {
                          setEditingModelFor(editingModelFor === prof.name ? null : prof.name);
                          setEditingLimitsFor(null);
                          setDraftModelValue(prof.model);
                        }}
                      >
                        Model
                      </button>
                      <button
                        type="button"
                        className="s-btn"
                        onClick={() => {
                          if (editingLimitsFor === prof.name) {
                            setEditingLimitsFor(null);
                          } else {
                            setEditingModelFor(null);
                            setEditingLimitsFor(prof.name);
                            setDraftContextTokens(
                              prof.max_context_length ? String(prof.max_context_length) : "",
                            );
                            setDraftOutputTokens(
                              prof.max_output_tokens ? String(prof.max_output_tokens) : "",
                            );
                            setDraftCompactionTokens(
                              prof.compaction_threshold_tokens
                                ? String(prof.compaction_threshold_tokens)
                                : "",
                            );
                          }
                        }}
                      >
                        Limits
                      </button>
                      {prof.managed_key && (
                        <button
                          type="button"
                          className="s-btn"
                          onClick={() =>
                            setReplacingKeyFor(replacingKeyFor === prof.name ? null : prof.name)
                          }
                        >
                          Replace key
                        </button>
                      )}
                      <button
                        type="button"
                        className="s-btn danger-icon"
                        aria-label={`Remove ${prof.name}`}
                        onClick={() => setConfirmRemove(prof.name)}
                      >
                        <Trash2 size={13} />
                      </button>
                    </div>
                  </div>

                  {check && check !== "running" && (
                    <p className={`provider-note ${check.state === "failed" ? "err" : ""}`}>
                      {CHECK_MESSAGES[check.code] ?? check.code}
                      {check.models.length > 0 &&
                        ` (${check.models.slice(0, 6).join(", ")}${check.models.length > 6 ? ` +${check.models.length - 6} more` : ""})`}
                    </p>
                  )}

                  {editingModelFor === prof.name && (
                    <form
                      className="inline-form"
                      onSubmit={(e) => {
                        e.preventDefault();
                        void runAction(
                          () => studio.updateProviderModel(prof.name, draftModelValue),
                          `Updated ${prof.name} default model to ${draftModelValue.trim()}.`,
                        ).then((ok) => ok && setEditingModelFor(null));
                      }}
                    >
                      <input
                        type="text"
                        list={`models-for-${prof.name}`}
                        className="s-input"
                        value={draftModelValue}
                        onChange={(e) => setDraftModelValue(e.target.value)}
                        required
                        placeholder="Model ID"
                      />
                      <datalist id={`models-for-${prof.name}`}>
                        {prof.models.map((m) => (
                          <option key={m} value={m} />
                        ))}
                      </datalist>
                      <button type="submit" className="primary">
                        Save model
                      </button>
                      <button
                        type="button"
                        className="s-btn"
                        onClick={() => setEditingModelFor(null)}
                      >
                        Cancel
                      </button>
                    </form>
                  )}

                  {editingLimitsFor === prof.name && (
                    <form
                      className="form-grid inline-limits-panel"
                      onSubmit={(e) => {
                        e.preventDefault();
                        void runAction(
                          () =>
                            studio.updateProviderLimits(prof.name, {
                              max_context_length: cleanLimitDigits(draftContextTokens) || null,
                              max_output_tokens: cleanLimitDigits(draftOutputTokens) || null,
                              compaction_threshold_tokens:
                                cleanLimitDigits(draftCompactionTokens) || null,
                            }),
                          `Updated token and compaction limits for ${prof.name}.`,
                        ).then((ok) => ok && setEditingLimitsFor(null));
                      }}
                    >
                      <ProviderLimitsFields
                        idPrefix={`limits-${prof.name}`}
                        contextTokens={draftContextTokens}
                        onContextChange={setDraftContextTokens}
                        outputTokens={draftOutputTokens}
                        onOutputChange={setDraftOutputTokens}
                        compactionTokens={draftCompactionTokens}
                        onCompactionChange={setDraftCompactionTokens}
                      />
                      <span />
                      <div className="inline-actions">
                        <button type="submit" className="primary">
                          Save limits
                        </button>
                        <button
                          type="button"
                          className="s-btn"
                          onClick={() => {
                            setDraftContextTokens("");
                            setDraftOutputTokens("");
                            setDraftCompactionTokens("");
                          }}
                        >
                          Reset to auto
                        </button>
                        <button
                          type="button"
                          className="s-btn"
                          onClick={() => setEditingLimitsFor(null)}
                        >
                          Cancel
                        </button>
                      </div>
                    </form>
                  )}

                  {replacingKeyFor === prof.name && (
                    <form
                      className="inline-form"
                      onSubmit={(e) => {
                        e.preventDefault();
                        const val = replaceInputRef.current?.value ?? "";
                        if (replaceInputRef.current) replaceInputRef.current.value = "";
                        void runAction(
                          () => studio.replaceProviderKey(prof.name, val),
                          `API key replaced for ${prof.name}; previous key deleted.`,
                        ).then((ok) => ok && setReplacingKeyFor(null));
                      }}
                    >
                      <input
                        ref={replaceInputRef}
                        type="password"
                        autoComplete="off"
                        required
                        className="s-input"
                        placeholder={`New API key for ${prof.name}`}
                      />
                      <button type="submit" className="primary">
                        Save key
                      </button>
                      <button
                        type="button"
                        className="s-btn"
                        onClick={() => setReplacingKeyFor(null)}
                      >
                        Cancel
                      </button>
                    </form>
                  )}

                  {confirmRemove === prof.name && (
                    <div className="inline-confirm">
                      <span>
                        Remove <strong>{prof.name}</strong> and delete its stored credential?
                      </span>
                      <button
                        type="button"
                        className="s-btn danger"
                        onClick={() =>
                          void runAction(
                            () => studio.removeProvider(prof.name),
                            `${prof.name} removed.`,
                          ).then(() => setConfirmRemove(null))
                        }
                      >
                        Remove
                      </button>
                      <button
                        type="button"
                        className="s-btn"
                        onClick={() => setConfirmRemove(null)}
                      >
                        Cancel
                      </button>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
        <p className="caption">
          Test queries the provider’s model catalog with its stored key; it never sends a chat prompt, so it costs nothing.
        </p>
      </section>

      <section className="settings-card">
        <h3>
          <Plus size={16} />
          Add a provider
        </h3>
        <form
          className="form-grid"
          onSubmit={(e) => {
            e.preventDefault();
            const apiKey = keyInputRef.current?.value ?? "";
            if (keyInputRef.current) keyInputRef.current.value = "";
            void runAction(
              () =>
                studio.addProvider({
                  profile: name.trim(),
                  kind,
                  api_mode:
                    kind === "openai"
                      ? apiMode
                      : kind === "openai_compatible"
                        ? apiMode
                        : undefined,
                  model: model.trim(),
                  detected_models: detectedModels,
                  base_url: needsUrl ? baseUrl.trim() || null : null,
                  api_key: kind === "local" ? null : apiKey,
                  no_auth: kind === "local",
                  allow_private_http: allowPrivateHttp,
                  max_context_length: cleanLimitDigits(newContextTokens) || null,
                  max_output_tokens: cleanLimitDigits(newOutputTokens) || null,
                  compaction_threshold_tokens:
                    cleanLimitDigits(newCompactionTokens) || null,
                }),
              `${name.trim()} added and ready for sessions.`,
            ).then((ok) => {
              if (ok) {
                setName("");
                setModel("");
                setBaseUrl("");
                setDetectedModels([]);
                setAllowPrivateHttp(false);
                setNewContextTokens("");
                setNewOutputTokens("");
                setNewCompactionTokens("");
              }
            });
          }}
        >
          <label htmlFor="provider-kind">Type</label>
          <select
            id="provider-kind"
            className="s-input"
            value={kind}
            onChange={(e) => {
              const next = e.target.value as ProviderKind;
              setKind(next);
              setDetectedModels([]);
              if (next === "openai") {
                setApiMode("responses");
                if (!model) setModel("gpt-5.4");
              } else if (next === "anthropic") {
                if (!model || model === "gpt-5.4") setModel("claude-sonnet-4-6");
              } else if (next === "google") {
                if (!model || model === "gpt-5.4" || model === "claude-sonnet-4-6")
                  setModel("gemini-2.5-pro");
              } else if (next === "openai_compatible") {
                setApiMode("chat_completions");
              }
            }}
          >
            {PROVIDER_KINDS.map((k) => (
              <option key={k.value} value={k.value}>
                {k.label}
              </option>
            ))}
          </select>

          <label htmlFor="provider-name">Name</label>
          <input
            id="provider-name"
            className="s-input"
            value={name}
            onChange={(e) => setName(e.target.value)}
            required
            pattern="[A-Za-z0-9][A-Za-z0-9._\-]{0,79}"
            placeholder={
              kind === "anthropic"
                ? "anthropic-main"
                : kind === "google"
                  ? "gemini-main"
                  : kind === "local"
                    ? "ollama-local"
                    : "openai-main"
            }
          />

          {(kind === "openai" || kind === "openai_compatible") && (
            <>
              <label htmlFor="provider-apimode">Wire protocol</label>
              <select
                id="provider-apimode"
                className="s-input"
                value={apiMode}
                onChange={(e) =>
                  setApiMode(e.target.value as "responses" | "chat_completions")
                }
              >
                <option value="responses">OpenAI Responses API</option>
                <option value="chat_completions">Chat Completions (/chat/completions)</option>
              </select>
            </>
          )}

          {needsUrl && (
            <>
              <label htmlFor="provider-url">Server address</label>
              <input
                id="provider-url"
                className="s-input code-input"
                value={baseUrl}
                onChange={(e) => setBaseUrl(e.target.value)}
                required
                placeholder={
                  kind === "local"
                    ? "http://127.0.0.1:11434/v1"
                    : "https://api.fireworks.ai/inference/v1"
                }
              />
            </>
          )}

          {isPrivateHttpCandidate && (
            <>
              <span />
              <label className="checkbox-row">
                <input
                  type="checkbox"
                  checked={allowPrivateHttp}
                  onChange={(e) => setAllowPrivateHttp(e.target.checked)}
                />
                <span>
                  Allow unencrypted HTTP on this private LAN address (prompts and credentials travel unencrypted).
                </span>
              </label>
            </>
          )}

          {kind !== "local" ? (
            <>
              <label htmlFor="provider-key">API key</label>
              <div className="input-with-btn">
                <input
                  ref={keyInputRef}
                  id="provider-key"
                  type="password"
                  autoComplete="off"
                  required
                  className="s-input"
                  placeholder="Stored in Credential Vault, never shown again"
                />
                <button
                  type="button"
                  className="s-btn"
                  disabled={probing}
                  onClick={() => void handleDetectModels()}
                >
                  <Zap size={13} />
                  {probing ? "Detecting…" : "Detect models"}
                </button>
              </div>
            </>
          ) : (
            <>
              <span />
              <div>
                <button
                  type="button"
                  className="s-btn"
                  disabled={probing}
                  onClick={() => void handleDetectModels()}
                >
                  <Zap size={13} />
                  {probing ? "Detecting…" : "Detect local models"}
                </button>
              </div>
            </>
          )}

          <label htmlFor="provider-model">Model</label>
          <div>
            <input
              id="provider-model"
              list="detected-provider-models"
              className="s-input code-input"
              value={model}
              onChange={(e) => setModel(e.target.value)}
              required
              placeholder={
                detectedModels.length
                  ? `Choose from ${detectedModels.length} detected models or type ID`
                  : "Model ID (e.g. gpt-5.4, claude-sonnet-4-6, qwen3-coder)"
              }
            />
            <datalist id="detected-provider-models">
              {detectedModels.map((m) => (
                <option key={m} value={m} />
              ))}
            </datalist>
          </div>

          <ProviderLimitsFields
            idPrefix="add-provider"
            contextTokens={newContextTokens}
            onContextChange={setNewContextTokens}
            outputTokens={newOutputTokens}
            onOutputChange={setNewOutputTokens}
            compactionTokens={newCompactionTokens}
            onCompactionChange={setNewCompactionTokens}
          />

          <span />
          <div>
            <button type="submit" className="primary">
              <Plus size={15} />
              Add provider
            </button>
          </div>
        </form>
      </section>

      <section className="settings-card">
        <div className="split">
          <h3>
            <Layers size={16} />
            Local Tess Profiles
          </h3>
          <button
            type="button"
            className="s-btn"
            onClick={() => void runAction(() => studio.listProviders(), "Tess profile catalog refreshed.")}
          >
            <RefreshCw size={13} />
            Refresh
          </button>
        </div>
        <p className="muted">
          Read-only discovery from <code>~/.tess/settings.json</code> via the packaged Rust runtime. No keys or URLs cross into the UI.
        </p>
        {providers.tessProfiles.length === 0 ? (
          <p className="caption">No local Tess settings file detected on this account.</p>
        ) : (
          <div className="tess-grid">
            {providers.tessProfiles.map((tp) => (
              <div
                key={tp.id}
                className={`tess-item ${!tp.selectable ? "disabled" : ""}`}
              >
                <div className="split">
                  <strong>{tp.name}</strong>
                  <span className="pill-badge">{tp.protocol}</span>
                </div>
                <div className="code muted truncate">{tp.model || "Unavailable"}</div>
                <small>
                  {tp.default ? "Default · " : ""}
                  {tp.access === "settings"
                    ? "Ready (saved Tess credential)"
                    : tp.access === "local"
                      ? "Local HTTP"
                      : tp.access === "codex"
                        ? "Codex login (consent per session)"
                        : tp.access === "private-http"
                          ? "Private LAN HTTP (consent per session)"
                          : `Disabled (${tp.access})`}
                </small>
              </div>
            ))}
          </div>
        )}
      </section>
      <PickerPreferences providers={providers} />
    </div>
  );
}

function KeysSection({
  credentials,
  runAction,
}: {
  credentials: CredentialStatus;
  runAction: RunFn;
}) {
  const passRef = useRef<HTMLInputElement>(null);
  const isPassphrase = credentials.backend === "passphrase_vault";

  return (
    <div className="settings-stack">
      <section className="settings-card">
        <h3>
          <KeyRound size={16} />
          Credential storage
        </h3>
        <p className="muted">
          API keys and connector tokens are encrypted on the host and never saved in plaintext settings or exposed to the renderer. Current status:{" "}
          <strong>{credentials.state}</strong> ({credentials.stored_count} stored{" "}
          {credentials.stored_count === 1 ? "secret" : "secrets"}).
        </p>

        <div className="radio-stack">
          {CREDENTIAL_BACKENDS.map((b) => {
            const disabled = b.value === "macos_keychain" && !credentials.keychain_available;
            return (
              <label
                key={b.value}
                className={`radio-card ${credentials.backend === b.value ? "selected" : ""} ${disabled ? "disabled" : ""}`}
              >
                <input
                  type="radio"
                  name="cred-backend"
                  disabled={disabled}
                  checked={credentials.backend === b.value}
                  onChange={() =>
                    void runAction(
                      () => studio.selectCredentialBackend(b.value),
                      `${b.label} selected for new credentials.`,
                    )
                  }
                />
                <div>
                  <strong>{b.label}</strong>
                  <p className="muted">{b.detail}</p>
                </div>
              </label>
            );
          })}
        </div>

        {credentials.state === "available" && (
          <div className="inline-actions">
            <button
              type="button"
              className="s-btn"
              onClick={() =>
                void runAction(async () => {
                  const res = await studio.credentialsStatus(true);
                  if (res.state !== "available") {
                    throw new Error(`Store probe reported: ${res.state}`);
                  }
                  return res;
                }, "Credential vault round-trip encryption verified.")
              }
            >
              <Shield size={13} />
              Check it works
            </button>
            {isPassphrase && (
              <button
                type="button"
                className="s-btn"
                onClick={() => void runAction(() => studio.lockCredentials(), "Passphrase vault locked.")}
              >
                <Lock size={13} />
                Lock vault
              </button>
            )}
          </div>
        )}

        {isPassphrase && credentials.state !== "available" && (
          <form
            className="inline-form"
            onSubmit={(e) => {
              e.preventDefault();
              const val = passRef.current?.value ?? "";
              if (passRef.current) passRef.current.value = "";
              void runAction(
                () =>
                  credentials.state === "not_created"
                    ? studio.createPassphrase(val)
                    : studio.unlockCredentials(val),
                credentials.state === "not_created"
                  ? "Passphrase vault created and unlocked."
                  : "Passphrase vault unlocked.",
              );
            }}
          >
            <input
              ref={passRef}
              type="password"
              autoComplete="off"
              required
              minLength={12}
              className="s-input"
              placeholder={
                credentials.state === "not_created"
                  ? "Create passphrase (12+ characters)"
                  : "Enter passphrase to unlock"
              }
            />
            <button type="submit" className="primary">
              <Unlock size={14} />
              {credentials.state === "not_created" ? "Create vault" : "Unlock"}
            </button>
          </form>
        )}
      </section>
    </div>
  );
}

function RuntimesProfilesSection({
  runtimeStatus,
  profiles,
  runtimes,
  capabilities,
  runAction,
}: {
  runtimeStatus: BundledRuntimeStatus;
  profiles: PortableProfile[];
  runtimes: AcpRuntime[];
  capabilities: string[];
  runAction: RunFn;
}) {
  const [testingRuntime, setTestingRuntime] = useState<string | null>(null);
  const [runtimeReceipt, setRuntimeReceipt] = useState<Record<string, string>>({});
  const [extName, setExtName] = useState("");
  const [extCmd, setExtCmd] = useState("");
  const [extArgs, setExtArgs] = useState("");
  const [extUseStudio, setExtUseStudio] = useState(false);
  const [extCaps, setExtCaps] = useState<string[]>(capabilities);
  const [showAddProfile, setShowAddProfile] = useState(false);
  const [customJson, setCustomJson] = useState(SAMPLE_CUSTOM_PROFILE);
  const [expandedProfile, setExpandedProfile] = useState<string | null>(null);

  const testRuntime = async (id: string) => {
    setTestingRuntime(id);
    const res = await runAction(() => studio.selfTestRuntime(id), (r) => r.detail);
    if (res) {
      setRuntimeReceipt((prev) => ({ ...prev, [id]: res.detail }));
    }
    setTestingRuntime(null);
  };

  return (
    <div className="settings-stack">
      <section className="settings-card">
        <h3>
          <Cpu size={16} />
          ACP Agent Runtimes
        </h3>
        <p className="muted">
          Drost Studio ships with the Drost Core runtime packaged directly into the distribution and communicates with every runtime over ACP v1 stdio.
        </p>

        <ul className="provider-list">
          {runtimes
            .filter((r) => !r.referenceOnly)
            .map((rt) => (
              <li key={rt.id} className="provider-item">
                <div className="provider-row">
                  <div className="provider-meta">
                    <strong>{rt.name}</strong>
                    <span className="pill-badge">
                      {rt.bundled
                        ? runtimeStatus.packaged
                          ? "Packaged in app"
                          : `Staged (${runtimeStatus.source})`
                        : "External ACP"}
                    </span>
                    <span className="muted">{rt.protocol}</span>
                    <span className={rt.available ? "teal" : "Red"}>
                      {rt.available ? "Ready" : "Missing binary"}
                    </span>
                  </div>
                  <div className="provider-actions">
                    <button
                      type="button"
                      className="s-btn"
                      disabled={!rt.available || testingRuntime === rt.id}
                      onClick={() => void testRuntime(rt.id)}
                    >
                      <FlaskConical size={13} />
                      {testingRuntime === rt.id ? "Verifying…" : "Run ACP self-test"}
                    </button>
                    {!rt.bundled && (
                      <button
                        type="button"
                        className="s-btn danger-icon"
                        aria-label={`Remove ${rt.name}`}
                        onClick={() =>
                          void runAction(
                            () => studio.removeRuntime(rt.id),
                            `${rt.name} removed.`,
                          )
                        }
                      >
                        <Trash2 size={13} />
                      </button>
                    )}
                  </div>
                </div>
                <p className="caption">{rt.description}</p>
                <div className="cap-list">
                  {rt.capabilities.map((cap) => (
                    <code key={cap} className="cap-chip">
                      {cap}
                    </code>
                  ))}
                </div>
                {runtimeReceipt[rt.id] && (
                  <p className="provider-note">{runtimeReceipt[rt.id]}</p>
                )}
              </li>
            ))}
        </ul>

        <details className="sub-details">
          <summary>Register an independent external ACP v1 runtime…</summary>
          <form
            className="form-grid mt-top"
            onSubmit={(e) => {
              e.preventDefault();
              void runAction(
                () =>
                  studio.addRuntime({
                    name: extName.trim(),
                    command: extCmd.trim(),
                    args: extArgs
                      .split(/\s+/)
                      .map((s) => s.trim())
                      .filter(Boolean),
                    capabilities: extCaps,
                    useStudioProviders: extUseStudio,
                  }),
                `Registered runtime "${extName.trim()}".`,
              ).then((ok) => {
                if (ok) {
                  setExtName("");
                  setExtCmd("");
                  setExtArgs("");setExtUseStudio(false);
                }
              });
            }}
          >
            <label htmlFor="ext-rt-name">Display name</label>
            <input
              id="ext-rt-name"
              className="s-input"
              value={extName}
              onChange={(e) => setExtName(e.target.value)}
              required
              placeholder="Independent Security Agent"
            />
            <label htmlFor="ext-rt-cmd">Executable path</label>
            <input
              id="ext-rt-cmd"
              className="s-input code-input"
              value={extCmd}
              onChange={(e) => setExtCmd(e.target.value)}
              required
              placeholder="/usr/local/bin/my-acp-agent"
            />
            <label htmlFor="ext-rt-args">Arguments</label>
            <input
              id="ext-rt-args"
              className="s-input code-input"
              value={extArgs}
              onChange={(e) => setExtArgs(e.target.value)}
              placeholder="--acp (optional, space-separated)"
            />
            <span />
            <label className="checkbox-row">
              <input
                type="checkbox"
                checked={extUseStudio}
                onChange={(e) => setExtUseStudio(e.target.checked)}
              />
              <span>Trust this executable with Studio provider credentials. Requires Drost Core profile startup flags. Local Tess sign-ins are unavailable to external runtimes.</span>
            </label>
            <label>Capabilities</label>
            <div className="cap-checks">
              {capabilities.map((cap) => (
                <label key={cap} className="checkbox-row">
                  <input
                    type="checkbox"
                    checked={extCaps.includes(cap)}
                    onChange={(e) =>
                      setExtCaps(
                        e.target.checked
                          ? [...extCaps, cap]
                          : extCaps.filter((c) => c !== cap),
                      )
                    }
                  />
                  <code>{cap}</code>
                </label>
              ))}
            </div>
            <span />
            <div>
              <button type="submit" className="primary">
                Add ACP runtime
              </button>
            </div>
          </form>
        </details>
      </section>

      <section className="settings-card">
        <div className="split">
          <h3>
            <FileCode2 size={16} />
            Portable Agent Profiles (<code>studio.profile/0.1</code>)
          </h3>
          <button
            type="button"
            className="s-btn"
            onClick={() => setShowAddProfile(!showAddProfile)}
          >
            <Plus size={13} />
            {showAddProfile ? "Close editor" : "Import profile JSON"}
          </button>
        </div>
        <p className="muted">
          Declarative Red &amp; Blue contracts pinned by SHA-256 content digest on every run. No executable hooks or embedded secrets are permitted.
        </p>

        {showAddProfile && (
          <form
            className="profile-editor"
            onSubmit={(e) => {
              e.preventDefault();
              void runAction(
                () => studio.addProfile(customJson),
                (p) => `Imported portable profile ${p.id}@${p.version}.`,
              ).then((ok) => ok && setShowAddProfile(false));
            }}
          >
            <textarea
              rows={12}
              className="s-input code-input"
              aria-label="Portable profile JSON"
              value={customJson}
              onChange={(e) => setCustomJson(e.target.value)}
            />
            <div className="inline-actions">
              <button type="submit" className="primary">
                Validate &amp; Save Profile
              </button>
            </div>
          </form>
        )}

        <ul className="provider-list">
          {profiles.map((p) => {
            const key = `${p.id}@${p.version}`;
            const open = expandedProfile === key;
            return (
              <li key={key} className="provider-item">
                <div className="provider-row">
                  <div className="provider-meta">
                    <span className={`pill-badge ${p.display.group}`}>
                      {p.display.group}
                    </span>
                    <strong>{p.display.label}</strong>
                    <span className="code muted">
                      {p.id} · v{p.version}
                    </span>
                  </div>
                  <div className="provider-actions">
                    <button
                      type="button"
                      className="s-btn"
                      onClick={() => setExpandedProfile(open ? null : key)}
                    >
                      {open ? "Hide spec" : "Inspect"}
                    </button>
                    {!p.builtin && (
                      <button
                        type="button"
                        className="s-btn danger-icon"
                        aria-label={`Remove ${p.id}`}
                        onClick={() =>
                          void runAction(
                            () => studio.removeProfile(p.id, p.version),
                            `Removed ${p.id}@${p.version}.`,
                          )
                        }
                      >
                        <Trash2 size={13} />
                      </button>
                    )}
                  </div>
                </div>
                <div className="code caption truncate">{p.digest}</div>
                {open && (
                  <pre className="profile-json">
                    {JSON.stringify(p, null, 2)}
                  </pre>
                )}
              </li>
            );
          })}
        </ul>
      </section>
    </div>
  );
}

function ConnectorsSection({
  connectors,
  runAction,
}: {
  connectors: ConnectorsConfig;
  runAction: RunFn;
}) {
  const [splunkUrl, setSplunkUrl] = useState(connectors.splunk?.url ?? "");
  const [splunkIndex, setSplunkIndex] = useState(connectors.splunk?.defaultIndex ?? "main");
  const splunkTokenRef = useRef<HTMLInputElement>(null);

  const [targetSubject, setTargetSubject] = useState<RedSubject>("Web App");
  const [targetVal, setTargetVal] = useState("");
  const [targetLabel, setTargetLabel] = useState("");

  const [loginLabel, setLoginLabel] = useState("");
  const [loginNotes, setLoginNotes] = useState("");

  return (
    <div className="settings-stack">
      <section className="settings-card">
        <h3>
          <Database size={16} />
          Splunk REST Connector (Blue)
        </h3>
        <p className="muted">
          Studio Host captures bounded, read-only event snapshots from Splunk into immutable evidence revisions (E1, E2, …). Agents receive only the captured view, never your Splunk token.
        </p>
        <form
          className="form-grid"
          onSubmit={(e) => {
            e.preventDefault();
            const token = splunkTokenRef.current?.value ?? "";
            if (splunkTokenRef.current) splunkTokenRef.current.value = "";
            void runAction(
              () =>
                studio.saveSplunk({
                  url: splunkUrl,
                  defaultIndex: splunkIndex,
                  token,
                }),
              "Splunk connector saved to Credential Vault.",
            );
          }}
        >
          <label htmlFor="splunk-url">Management URL</label>
          <input
            id="splunk-url"
            className="s-input code-input"
            value={splunkUrl}
            onChange={(e) => setSplunkUrl(e.target.value)}
            required
            placeholder="https://splunk.example.internal:8089"
          />
          <label htmlFor="splunk-index">Default index</label>
          <input
            id="splunk-index"
            className="s-input code-input"
            value={splunkIndex}
            onChange={(e) => setSplunkIndex(e.target.value)}
            placeholder="main"
          />
          <label htmlFor="splunk-token">Bearer token</label>
          <input
            ref={splunkTokenRef}
            id="splunk-token"
            type="password"
            autoComplete="off"
            required={!connectors.splunk?.configured}
            className="s-input"
            placeholder={
              connectors.splunk?.configured
                ? "Token stored (leave blank to keep existing)"
                : "Paste Splunk REST bearer token"
            }
          />
          <span />
          <div className="inline-actions">
            <button type="submit" className="primary">
              Save Splunk connector
            </button>
            {connectors.splunk?.configured && (
              <>
                <button
                  type="button"
                  className="s-btn"
                  onClick={() =>
                    void runAction(
                      () => studio.testSplunk(),
                      "Splunk management endpoint reachable and authenticated.",
                    )
                  }
                >
                  <PlugZap size={13} />
                  Test connection
                </button>
                <button
                  type="button"
                  className="s-btn danger"
                  onClick={() =>
                    void runAction(
                      () => studio.removeSplunk(),
                      "Splunk connector and stored token removed.",
                    )
                  }
                >
                  Remove
                </button>
              </>
            )}
          </div>
        </form>
      </section>

      <section className="settings-card">
        <h3>
          <Shield size={16} />
          Saved Red Scope Presets &amp; Auth References
        </h3>
        <p className="muted">
          Non-secret target records and authentication vantage labels for quick Red session setup.
        </p>

        <div className="preset-columns">
          <div>
            <h4>Saved Targets</h4>
            <ul className="compact-list">
              {connectors.savedTargets.map((t) => (
                <li key={`${t.subject}:${t.value}`} className="split">
                  <span className="truncate">
                    <small className="pill-badge">{t.subject}</small>{" "}
                    <code>{t.value}</code>
                  </span>
                  <button
                    type="button"
                    className="icon"
                    aria-label={`Remove ${t.value}`}
                    onClick={() =>
                      void runAction(
                        () => studio.removeTarget(t.subject, t.value),
                        "Target preset removed.",
                      )
                    }
                  >
                    <X size={13} />
                  </button>
                </li>
              ))}
            </ul>
            <form
              className="inline-stack"
              onSubmit={(e) => {
                e.preventDefault();
                void runAction(
                  () =>
                    studio.saveTarget({
                      subject: targetSubject,
                      value: targetVal,
                      label: targetLabel || targetVal,
                    }),
                  "Saved target preset.",
                ).then((ok) => {
                  if (ok) {
                    setTargetVal("");
                    setTargetLabel("");
                  }
                });
              }}
            >
              <select
                className="s-input"
                aria-label="Target category"
                value={targetSubject}
                onChange={(e) => setTargetSubject(e.target.value as RedSubject)}
              >
                <option value="Web App">Web App</option>
                <option value="Network">Network</option>
                <option value="Appliance">Appliance</option>
              </select>
              <input
                className="s-input code-input"
                value={targetVal}
                onChange={(e) => setTargetVal(e.target.value)}
                required
                placeholder="https://api.example.com or 10.20.0.0/24"
              />
              <button type="submit" className="s-btn">
                <Plus size={13} /> Add target preset
              </button>
            </form>
          </div>

          <div>
            <h4>Login / Vantage References</h4>
            <ul className="compact-list">
              {connectors.loginProfiles.map((l) => (
                <li key={l.label}>
                  <strong>{l.label}</strong>
                  {l.notes && <small className="block muted">{l.notes}</small>}
                </li>
              ))}
            </ul>
            <form
              className="inline-stack"
              onSubmit={(e) => {
                e.preventDefault();
                void runAction(
                  () => studio.saveLogin({ label: loginLabel, notes: loginNotes }),
                  "Saved login reference.",
                ).then((ok) => {
                  if (ok) {
                    setLoginLabel("");
                    setLoginNotes("");
                  }
                });
              }}
            >
              <input
                className="s-input"
                value={loginLabel}
                onChange={(e) => setLoginLabel(e.target.value)}
                required
                placeholder="Label (e.g. Tenant Admin Role)"
              />
              <input
                className="s-input"
                value={loginNotes}
                onChange={(e) => setLoginNotes(e.target.value)}
                placeholder="Scope notes (no passwords or tokens)"
              />
              <button type="submit" className="s-btn">
                <Plus size={13} /> Add login reference
              </button>
            </form>
          </div>
        </div>
      </section>
    </div>
  );
}

type SettingsProps = ComponentProps<typeof SettingsPage>;

function PickerPreferences({ providers }: Pick<SettingsProps, "providers">) {
  const { favorites, recents } = usePreferences();
  const choices = providers.choices.filter((c) => c.source !== "offline");
  const recent = recents
    .map((id) => choices.find((c) => c.id === id))
    .filter((c) => c !== undefined);
  return (
    <section className="settings-card">
      <h3>
        <Star size={16} /> Model picker
      </h3>
      <p className="caption">
        Favorites appear first, followed by your last five selections. These local lists never
        change the default provider or grant access. Set optional model prices in Usage.
      </p>
      {choices.length > 0 && (
        <div className="cap-list pref-models">
          {choices.map((choice) => {
            const starred = favorites.includes(choice.id);
            return (
              <button
                type="button"
                key={choice.id}
                className="s-btn"
                aria-pressed={starred}
                onClick={() => toggleFavorite(choice.id)}
              >
                <Star
                  size={14}
                  className={starred ? "teal" : "muted"}
                  fill={starred ? "currentColor" : "none"}
                />
                {choice.model} · {choice.profile}
              </button>
            );
          })}
        </div>
      )}
      <p className="caption">
        Recent:{" "}
        {recent.map((choice) => `${choice.model} (${choice.profile})`).join(", ") ||
          "No recent selections available."}
      </p>
      <div className="provider-actions">
        <button
          type="button"
          className="s-btn"
          disabled={!recents.length}
          onClick={() => updatePreferences({ recents: [] })}
        >
          Clear recents
        </button>
        <button
          type="button"
          className="s-btn"
          disabled={!favorites.length}
          onClick={() => updatePreferences({ favorites: [] })}
        >
          Clear favorites
        </button>
      </div>
    </section>
  );
}

const themes = { midnight: "Midnight", graphite: "Graphite", light: "Light", system: "System" };
const displayOptions = {
  density: { label: "Density", values: { comfortable: "Comfortable", compact: "Compact" } },
  font: {
    label: "Font",
    values: { studio: "Studio", system: "System", mono: "Monospace messages" },
  },
  textSize: {
    label: "Message font size",
    values: { small: "Small", standard: "Standard", large: "Large" },
  },
  width: {
    label: "Thread width",
    values: { focused: "Focused", standard: "Standard", wide: "Wide", full: "Full width" },
  },
};

function PreferenceToggle({
  name,
  label,
  detail,
}: {
  name: "reduceMotion" | "toolTargets" | "reasoningPreviews" | "notifications" | "sound";
  label: string;
  detail?: string;
}) {
  const prefs = usePreferences();
  return (
    <label className="pref-toggle">
      <input
        type="checkbox"
        aria-label={label}
        checked={prefs[name]}
        onChange={(event) => updatePreferences({ [name]: event.target.checked })}
      />
      <span>
        {label}
        {detail && <small>{detail}</small>}
      </span>
    </label>
  );
}

function GeneralSection({
  theme,
  onThemeChange,
  cases,
  onBackup,
  onRestore,
  onArchive,
}: Pick<
  SettingsProps,
  "theme" | "onThemeChange" | "cases" | "onBackup" | "onRestore" | "onArchive"
>) {
  const prefs = usePreferences();
  const appearance = prefs.appearance === "dark" ? theme : prefs.appearance;
  return (
    <div className="settings-stack">
      <section className="settings-card">
        <h3>Appearance</h3>
        <div className="pref-themes" role="radiogroup" aria-label="Theme">
          {(Object.keys(themes) as (keyof typeof themes)[]).map((key) => (
            <label key={key} className={`radio-card ${appearance === key ? "selected" : ""}`}>
              <input
                type="radio"
                name="studio-theme"
                value={key}
                checked={appearance === key}
                onChange={() => {
                  if (key === "midnight" || key === "graphite") {
                    if (theme !== key) onThemeChange(key);
                    updatePreferences({ appearance: "dark" });
                  } else updatePreferences({ appearance: key });
                }}
              />
              <span className={`pref-theme-dot ${key}`} />
              {themes[key]}
            </label>
          ))}
        </div>
        <p className="caption">
          System switches between Light and {themes[theme]} with your device.
        </p>
        <div className="pref-grid">
          {(Object.keys(displayOptions) as (keyof typeof displayOptions)[]).map((key) => (
            <label key={key}>
              {displayOptions[key].label}
              <select
                className="s-input"
                value={prefs[key]}
                onChange={(e) => updatePreferences({ [key]: e.target.value })}
              >
                {Object.entries(displayOptions[key].values).map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
          ))}
        </div>
        <PreferenceToggle
          name="reduceMotion"
          label="Reduce motion"
          detail="Disable animations and transitions even when your device allows motion."
        />
      </section>
      <section className="settings-card">
        <h3>Activity &amp; notifications</h3>
        <PreferenceToggle name="toolTargets" label="Show tool targets in collapsed activity" />
        <PreferenceToggle
          name="reasoningPreviews"
          label="Show reasoning previews"
          detail="Expand individual rows to see details. Permission requests and errors always stay visible."
        />
        <PreferenceToggle
          name="notifications"
          label="Desktop notifications"
          detail="Get alerts for approval requests and finished runs when you’re not viewing the thread. Muted, snoozed and archived threads stay silent."
        />
        <PreferenceToggle
          name="sound"
          label="Notification sound"
          detail="Play the device sound when desktop notifications are enabled."
        />
      </section>
      <section className="settings-card">
        <h3>Workspace data</h3>
        <p className="caption">
          {cases.length} threads · {cases.filter((c) => c.archived).length} archived. Treat backups
          as sensitive workspace data.
        </p>
        <div className="provider-actions">
          <button type="button" className="s-btn" onClick={onBackup}>
            Back up workspace
          </button>
          <button type="button" className="s-btn" onClick={onRestore}>
            Restore backup
          </button>
          <button type="button" className="s-btn" onClick={onArchive}>
            View archive
          </button>
        </div>
      </section>
      <ShortcutSettings />
      <section className="settings-card">
        <h3>Getting started</h3>
        <StartGuide />
      </section>
    </div>
  );
}

const shortcutLabels: Record<keyof typeof DEFAULT_SHORTCUTS, string> = {
  new: "New session",
  search: "Search",
  sidebar: "Toggle sidebar",
  details: "Toggle session details",
  settings: "Open Settings",
  stop: "Stop run",
  unread: "Next unread thread",
  back: "Go back",
  forward: "Go forward",
  review: "Open review",
  activity: "Agent activity and plan",
  source: "Evidence or workspace dock",
  focus: "Focus conversation",
  reopen: "Reopen closed tab",
};

function ShortcutSettings() {
  const { shortcuts } = usePreferences();
  const [recording, setRecording] = useState<string | null>(null);
  const [error, setError] = useState("");
  const mod = new URLSearchParams(location.search).get("chrome") === "mac" ? "⌘" : "Ctrl";
  function save(action: string, key: string) {
    const conflict = Object.entries(shortcutLabels).find(
      ([name]) => name !== action && key && shortcuts[name] === key,
    );
    if (conflict) {
      setError(`Already used for “${conflict[1]}”. Clear that shortcut first.`);
      return;
    }
    updatePreferences({ shortcuts: { ...shortcuts, [action]: key } });
    setRecording(null);
    setError("");
  }
  return (
    <section className="settings-card">
      <div className="split">
        <h3>Keyboard Shortcuts</h3>
        <button
          type="button"
          className="s-btn"
          onClick={() => updatePreferences({ shortcuts: DEFAULT_SHORTCUTS })}
        >
          Reset shortcuts
        </button>
      </div>
      <p className="caption">
        Click a shortcut and press {mod} with a letter, digit or punctuation key. Add Shift for
        letters. Esc cancels. Editing and system shortcuts are reserved.
      </p>
      <div>
        {Object.entries(shortcutLabels).map(([action, label]) => {
          const active = recording === action;
          const key = shortcuts[action];
          const display = key
            ? key.toUpperCase().replace("MOD", mod).replace("SHIFT", "Shift").replaceAll("+", " + ")
            : "Unassigned";
          return (
            <div key={action}>
              <div className="shortcut-row">
                <span className="grow">{label}</span>
                <button
                  type="button"
                  className="s-btn"
                  aria-label={`Change shortcut: ${label} (${display})`}
                  aria-pressed={active}
                  onClick={() => {
                    setRecording(active ? null : action);
                    setError("");
                  }}
                  onBlur={() => {
                    if (active) setRecording(null);
                  }}
                  onKeyDown={(e) => {
                    if (!active || e.key === "Tab") return;
                    e.stopPropagation();
                    e.preventDefault();
                    if (e.key === "Escape") {
                      setRecording(null);
                      return;
                    }
                    if (e.repeat || ["Control", "Meta", "Shift", "Alt"].includes(e.key)) return;
                    const value = shortcutForEvent(e.nativeEvent);
                    if (!value)
                      setError("Unsupported or reserved shortcut. Try a different combination.");
                    else save(action, value);
                  }}
                >
                  <kbd>{active ? "Press keys…" : display}</kbd>
                </button>
                <button
                  type="button"
                  className="icon"
                  aria-label={`Clear shortcut: ${label}`}
                  disabled={!key}
                  onClick={() => save(action, "")}
                >
                  <X size={14} />
                </button>
              </div>
              {active && error && (
                <p className="code-error" role="alert">
                  {error}
                </p>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
}

type GroupBy = "Thread" | "Project" | "Model";

function validTokenCount(value: number | undefined): value is number {
  return value !== undefined && Number.isSafeInteger(value) && value >= 0;
}

function usageTotals(rows: UsageRow[], prices: Preferences["prices"]) {
  let input: number | null = null;
  let output: number | null = null;
  let reported = 0,
    partial = 0,
    unavailable = 0,
    priced = 0;
  let cost = 0;
  for (const row of rows) {
    const i = validTokenCount(row.inputTokens) ? row.inputTokens : null;
    const o = validTokenCount(row.outputTokens) ? row.outputTokens : null;
    if (i === null && o === null) {
      unavailable++;
      continue;
    }
    if (i !== null) input = (input ?? 0) + i;
    if (o !== null) output = (output ?? 0) + o;
    if (i === null || o === null) partial++;
    else reported++;
    if (Object.hasOwn(prices, row.model)) {
      const rate = prices[row.model];
      cost += ((i ?? 0) * rate.input + (o ?? 0) * rate.output) / 1_000_000;
      priced++;
    }
  }
  return {
    runs: rows.length,
    input,
    output,
    reported,
    partial,
    unavailable,
    priced,
    cost: priced ? cost : null,
    tokens: input === null && output === null ? null : (input ?? 0) + (output ?? 0),
  };
}

function usageGroups(
  rows: UsageRow[],
  cases: CaseSummary[],
  by: GroupBy,
  prices: Preferences["prices"],
) {
  // A case can contain runs from different models. Do not infer usage from
  // runCount (which can include inherited turns) or the current model.
  const threads = new Map(cases.map((c) => [c.id, c]));
  const groups = new Map<string, { label: string; note: string; items: UsageRow[] }>();
  for (const row of rows) {
    const thread = threads.get(row.id);
    const project = thread?.projectName || row.projectName;
    let key = row.id;
    let label = row.title || "Untitled thread";
    let note = `${project || "No project"} · ${row.id.slice(-8)}${thread?.archived ? " · Archived" : ""}`;
    if (by === "Project") {
      key = thread?.projectId ? `id:${thread.projectId}` : `name:${project}`;
      label = project || "No project";
      note = thread?.projectId?.slice(-8) || "";
    } else if (by === "Model") {
      key = row.model;
      label = row.model || "Unknown model";
      note = "";
    }
    const group = groups.get(key) ?? { label, note, items: [] };
    group.items.push(row);
    groups.set(key, group);
  }
  return Array.from(groups, ([key, group]) => ({
    key,
    label: group.label,
    note: group.note,
    totals: usageTotals(group.items, prices),
  }));
}

function countText(value: number | null) {
  return value === null ? "—" : value.toLocaleString();
}

function costText(value: number | null) {
  if (value === null || !Number.isFinite(value)) return "—";
  if (value > 0 && value < 0.000001) return "< $0.000001";
  return value.toLocaleString("en-US", {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: 6,
  });
}

function UsageCells({ totals: t }: { totals: ReturnType<typeof usageTotals> }) {
  return (
    <>
      <td>{countText(t.runs)}</td>
      <td>{countText(t.reported)}</td>
      <td>{countText(t.partial)}</td>
      <td>{countText(t.unavailable)}</td>
      <td>{countText(t.input)}</td>
      <td>{countText(t.output)}</td>
      <td>{countText(t.tokens)}</td>
      <td>
        {costText(t.cost)}
        {t.priced > 0 && (t.partial > 0 || t.priced !== t.runs) && <small>Subtotal</small>}
      </td>
    </>
  );
}

function UsageSection({ cases, providers }: Pick<SettingsProps, "cases" | "providers">) {
  const [by, setBy] = useState<GroupBy>("Thread");
  const [rows, setRows] = useState<UsageRow[] | null>(null);
  const [error, setError] = useState("");
  const [refresh, setRefresh] = useState(0);
  const { prices } = usePreferences();
  useEffect(() => {
    let active = true;
    setError("");
    setRows(null);
    studio
      .usage()
      .then((result) => {
        if (active) setRows(result);
      })
      .catch((err) => {
        if (active) setError(describeError(err));
      });
    return () => {
      active = false;
    };
  }, [refresh]);
  const totals = useMemo(() => usageTotals(rows ?? [], prices), [rows, prices]);
  const groups = useMemo(
    () => usageGroups(rows ?? [], cases, by, prices),
    [rows, cases, by, prices],
  );
  const historyCount = cases.reduce((sum, c) => sum + c.runCount, 0);
  const models = useMemo(
    () =>
      Array.from(
        new Set([
          ...providers.choices
            .filter((choice) => choice.source !== "offline")
            .map((choice) => choice.model),
          ...(rows ?? []).map((row) => row.model),
          ...Object.keys(prices),
        ]),
      )
        .filter((model) => model && model !== "offline-check")
        .sort(),
    [providers, rows, prices],
  );
  return (
    <div className="settings-stack">
      <section className="settings-card">
        <div className="split">
          <h3>Token usage</h3>
          <button
            type="button"
            className="s-btn"
            disabled={rows === null && !error}
            onClick={() => setRefresh((n) => n + 1)}
          >
            <RefreshCw size={13} /> Refresh usage
          </button>
        </div>
        {error ? (
          <p className="code-error" role="alert">
            {error}
          </p>
        ) : !rows ? (
          <p role="status">Loading usage…</p>
        ) : !rows.length ? (
          <p className="muted">No usage records available yet.</p>
        ) : (
          <>
            <div className="usage-totals">
              <div>
                <small>Reported tokens</small>
                <strong>{countText(totals.tokens)}</strong>
              </div>
              <div>
                <small>Fully reported runs</small>
                <strong>{countText(totals.reported)}</strong>
              </div>
              <div>
                <small>Partial runs</small>
                <strong>{countText(totals.partial)}</strong>
              </div>
              <div>
                <small>Unavailable runs</small>
                <strong>{countText(totals.unavailable)}</strong>
              </div>
            </div>
            <p className="caption">
              All local usage records. Reported runs include both counts. Partial runs contribute
              only the input or output provided. A dash means unavailable, never zero.
            </p>
            <div className="provider-actions" role="group" aria-label="Group usage by">
              {(["Thread", "Project", "Model"] as const).map((key) => (
                <button
                  type="button"
                  className={key === by ? "primary" : "s-btn"}
                  aria-pressed={key === by}
                  key={key}
                  onClick={() => setBy(key)}
                >
                  {key}
                </button>
              ))}
            </div>
            <div className="usage-scroll" key={by}>
              <table aria-label={`Usage by ${by.toLowerCase()}`}>
                <thead>
                  <tr>
                    {[
                      by,
                      "Runs",
                      "Reported",
                      "Partial",
                      "Unavailable",
                      "Input",
                      "Output",
                      "Tokens",
                      "Est. USD",
                    ].map((heading) => (
                      <th key={heading} scope="col">
                        {heading}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {groups.map((group) => (
                    <tr key={group.key}>
                      <th scope="row">
                        {group.label}
                        {group.note && <small>{group.note}</small>}
                      </th>
                      <UsageCells totals={group.totals} />
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr>
                    <th scope="row">All runs</th>
                    <UsageCells totals={totals} />
                  </tr>
                </tfoot>
              </table>
            </div>
            <p className="caption">
              Estimated cost covers reported tokens in {countText(totals.priced)} of{" "}
              {countText(totals.runs)} runs. Subtotals exclude missing counts and unpriced models.
            </p>
          </>
        )}
        {rows && historyCount > rows.length && (
          <p className="caption">
            {countText(historyCount - rows.length)} additional history entries have no separate
            usage record. These can include inherited runs and are excluded from totals.
          </p>
        )}
      </section>
      <ModelPrices models={models} />
    </div>
  );
}

function ModelPrices({ models }: { models: string[] }) {
  const { prices } = usePreferences();
  const [selected, setSelected] = useState("");
  const [message, setMessage] = useState("");
  const model = models.includes(selected) ? selected : models[0];
  const price = Object.hasOwn(prices, model) ? prices[model] : null;
  return (
    <section className="settings-card">
      <h3>Model prices · optional</h3>
      <p className="caption">
        USD per million tokens. Local estimates use the current rate for all runs with this exact
        model name across providers. Not a bill.
      </p>
      {!model ? (
        <p className="muted">Configure a model or record usage to add prices.</p>
      ) : (
        <form
          className="usage-prices"
          onSubmit={(e) => {
            e.preventDefault();
            const fields = new FormData(e.currentTarget);
            const input = Number(fields.get("input"));
            const output = Number(fields.get("output"));
            if (![input, output].every((value) => Number.isFinite(value) && value >= 0)) return;
            updatePreferences({ prices: { ...prices, [model]: { input, output } } });
            setMessage(`Saved prices for ${model}.`);
          }}
          onChange={() => setMessage("")}
        >
          <label>
            Model
            <select className="s-input" value={model} onChange={(e) => setSelected(e.target.value)}>
              {models.map((name) => (
                <option key={name} value={name}>
                  {name}
                  {Object.hasOwn(prices, name) ? " · priced" : ""}
                </option>
              ))}
            </select>
          </label>
          {(["input", "output"] as const).map((side) => (
            <label key={`${model}-${side}-${price?.[side]}`}>
              {side === "input" ? "Input price" : "Output price"}
              <input
                className="s-input"
                type="number"
                required
                name={side}
                defaultValue={price?.[side] ?? ""}
                min="0"
                step="any"
                placeholder="Not set"
              />
            </label>
          ))}
          <button type="submit" className="s-btn">
            Save prices
          </button>
          <button
            type="button"
            className="s-btn"
            disabled={!price}
            onClick={() => {
              const next = { ...prices };
              delete next[model];
              updatePreferences({ prices: next });
              setMessage(`Removed prices for ${model}.`);
            }}
          >
            Remove prices
          </button>
        </form>
      )}
      {message && (
        <p className="caption" role="status">
          {message}
        </p>
      )}
    </section>
  );
}

function DiagnosticsSection({
  version,
  runtimeStatus,
  providers,
  credentials,
  profiles,
  runtimes,
}: Pick<
  SettingsProps,
  "version" | "runtimeStatus" | "providers" | "credentials" | "profiles" | "runtimes"
>) {
  const choices = providers.choices.filter((choice) => choice.source !== "offline");
  return (
    <div className="settings-stack">
      <section className="settings-card">
        <h3>About Drost Studio {version}</h3>
        <p className="caption">
          Local configuration only. This view does not contact providers, read keys, or run any
          tools.
        </p>
        <div className="diagnostic-row">
          <span>Bundled runtime · drost-core</span>
          <strong>
            {runtimeStatus.available ? "Available" : "Unavailable"} ·{" "}
            {runtimeStatus.packaged ? "Packaged" : "Staged"}
          </strong>
        </div>
        <div className="diagnostic-row">
          <span>Credential storage</span>
          <strong>
            {CREDENTIAL_BACKENDS.find((item) => item.value === credentials.backend)?.label ??
              credentials.backend}{" "}
            · {credentials.state.replaceAll("_", " ")}
          </strong>
        </div>
        <div className="diagnostic-row">
          <span>Selectable model choices</span>
          <strong>
            {choices.length} · {choices.filter((c) => c.requiresConsent).length} require consent
          </strong>
        </div>
        <div className="diagnostic-row">
          <span>Offline diagnostic</span>
          <strong>
            {providers.choices.some((choice) => choice.source === "offline")
              ? "Listed · no model"
              : "Not listed"}
          </strong>
        </div>
        <p className="caption">
          Model availability is not tested here. Use Models to check a provider, or Runtimes &amp;
          Profiles to run an ACP self-test.
        </p>
      </section>
      <section className="settings-card">
        <h3>Runtime capabilities</h3>
        <p className="caption">
          Expand a runtime to check each profile’s requirements against declared capabilities.
          Compatibility does not grant permission.
        </p>
        {!runtimes.length && <p className="muted">No runtime metadata available.</p>}
        {runtimes.map((runtime) => {
          const matched = profiles.map((profile) => ({
            profile,
            ...matchRuntimeCompatibility(profile, runtime),
          }));
          return (
            <details key={runtime.id} className="diagnostic-runtime">
              <summary>
                <strong>{runtime.name}</strong> · {runtime.protocol} ·{" "}
                {runtime.referenceOnly
                  ? "Reference only"
                  : runtime.available
                    ? "Available"
                    : "Unavailable"}{" "}
                · {matched.filter((m) => m.compatible).length}/{profiles.length} compatible profiles
              </summary>
              <div className="cap-list">
                {runtime.capabilities.length ? (
                  runtime.capabilities.map((cap) => (
                    <code className="cap-chip" key={cap}>
                      {cap}
                    </code>
                  ))
                ) : (
                  <span className="caption">No capabilities declared.</span>
                )}
              </div>
              {matched.map(({ profile, compatible, reason, missingOptional }) => (
                <div className="diagnostic-row" key={`${profile.id}-${profile.version}`}>
                  <span>
                    {profile.display.label} · v{profile.version}
                    {missingOptional.length > 0 && (
                      <small>Optional unavailable: {missingOptional.join(", ")}</small>
                    )}
                  </span>
                  <span className={compatible ? "teal" : "muted"}>
                    {compatible ? "Compatible" : reason}
                  </span>
                </div>
              ))}
            </details>
          );
        })}
      </section>
    </div>
  );
}

function MachinesSection({
  machines,
  runtimeStatus,
  runAction,
}: {
  machines: MachinesSnapshot;
  runtimeStatus: BundledRuntimeStatus;
  runAction: RunFn;
}) {
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<ExecutionMachine | null>(null);
  const [browsingMachine, setBrowsingMachine] =
    useState<ExecutionMachine | null>(null);
  const [testingId, setTestingId] = useState<string>("");

  const targets = runtimeStatus.targets || [];
  const allMachines = machines?.machines || [];
  const sshHosts = machines?.sshConfigHosts || [];

  const handleTestAndProvision = async (m: ExecutionMachine) => {
    setTestingId(m.id);
    try {
      await runAction(
        () => studio.testMachine(m.id, { provision: true }),
        (updated) =>
          `Connected to ${updated.label} (${updated.platform || "SSH"}) — Drost Core staged and SHA-256 verified.`,
      );
    } finally {
      setTestingId("");
    }
  };

  return (
    <div className="settings-stack">
      <section className="settings-card">
        <div className="split">
          <div>
            <h3>Execution Machines (Local &amp; Remote OpenSSH)</h3>
            <p className="caption">
              Run Red, Blue, and Coding agents locally or on remote offensive /
              analysis VMs over system OpenSSH with ControlMaster multiplexing.
            </p>
          </div>
          <button
            type="button"
            className="primary"
            onClick={() => {
              setEditing(null);
              setModalOpen(true);
            }}
          >
            <Plus size={14} /> Connect SSH machine
          </button>
        </div>

        <div className="ssh-relay-callout" style={{ marginTop: 10 }}>
          <Lock size={14} className="teal" />
          <span>
            <strong>Zero-Secret Loopback LLM Relay:</strong> Remote VMs connect
            back through an ephemeral <code>ssh -R 127.0.0.1</code> tunnel
            authenticated with a single-session 256-bit token. Neither Studio
            vault keys nor local <code>~/.tess</code> credentials ever leave
            this Mac — air-gapped VMs without outbound internet still stream
            real-time reasoning and tool calls.
          </span>
        </div>

        <div className="machine-card-list">
          {allMachines.map((m) => {
            const isLocal = m.kind === "local";
            const busy = testingId === m.id;
            return (
              <div key={m.id} className="machine-row-card">
                <div className="machine-row-meta">
                  <div className="machine-row-title">
                    <i className={`machine-dot ${m.status}`} />
                    {isLocal ? (
                      <Laptop size={15} className="teal" />
                    ) : (
                      <Server size={15} className="teal" />
                    )}
                    <strong>{m.label}</strong>
                    {m.platform && (
                      <span className="fb-arch-tag code">{m.platform}</span>
                    )}
                    {!isLocal && m.runtimeProvisioned && (
                      <span className="relay-pill">Runtime staged</span>
                    )}
                  </div>
                  <div className="caption code muted">
                    {isLocal
                      ? `Host Mac · ${runtimeStatus.path}`
                      : `${m.user ? `${m.user}@${m.host}` : m.host}${
                          m.port && m.port !== 22 ? `:${m.port}` : ""
                        }${
                          m.defaultWorkspacePath
                            ? ` · default folder: ${m.defaultWorkspacePath}`
                            : ""
                        }`}
                  </div>
                  {!isLocal && m.lastError && m.status === "unreachable" && (
                    <div className="caption" style={{ color: "var(--color-danger)" }}>
                      {m.lastError}
                    </div>
                  )}
                </div>

                <div className="inline-actions">
                  <button
                    type="button"
                    className="ghost-btn"
                    onClick={() => setBrowsingMachine(m)}
                  >
                    <FolderSearch size={13} /> Browse folders
                  </button>
                  {!isLocal && (
                    <>
                      <button
                        type="button"
                        className="ghost-btn"
                        disabled={busy}
                        onClick={() => void handleTestAndProvision(m)}
                      >
                        <PlugZap size={13} />
                        {busy ? "Provisioning…" : "Test & provision"}
                      </button>
                      <button
                        type="button"
                        className="ghost-btn"
                        aria-label={`Edit ${m.label}`}
                        onClick={() => {
                          setEditing(m);
                          setModalOpen(true);
                        }}
                      >
                        <Pencil size={13} /> Edit
                      </button>
                      <button
                        type="button"
                        className="ghost-btn danger-btn"
                        aria-label={`Remove ${m.label}`}
                        onClick={() =>
                          void runAction(
                            () => studio.removeMachine(m.id),
                            `Removed ${m.label}.`,
                          )
                        }
                      >
                        <Trash2 size={13} />
                      </button>
                    </>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {sshHosts.length > 0 && (
        <section className="settings-card">
          <h3>
            <Terminal size={15} className="teal" /> Discovered{" "}
            <code>~/.ssh/config</code> Hosts
          </h3>
          <p className="caption">
            One-click import any host alias from your local OpenSSH config.
          </p>
          <div className="ssh-preset-chips" style={{ marginTop: 8 }}>
            {sshHosts.map((h) => {
              const alreadyAdded = allMachines.some(
                (m) => m.kind === "ssh" && m.host === h.alias,
              );
              return (
                <button
                  key={h.alias}
                  type="button"
                  className="s-btn ssh-chip"
                  disabled={alreadyAdded}
                  onClick={() =>
                    void runAction(
                      async () => {
                        const created = await studio.addMachine({
                          label: h.alias,
                          host: h.alias,
                          user: h.user,
                          port: h.port || 22,
                          identityFile: h.identityFile,
                          proxyJump: h.proxyJump,
                        });
                        return created;
                      },
                      `Imported SSH host "${h.alias}". Click "Test & provision" to stage Drost Core.`,
                    )
                  }
                >
                  <Server size={12} />
                  <span>{h.alias}</span>
                  {alreadyAdded && <small className="teal">Added</small>}
                </button>
              );
            })}
          </div>
        </section>
      )}

      <section className="settings-card">
        <h3>Multi-Arch Bundled Drost Core Targets</h3>
        <p className="caption">
          Cross-compiled static binaries packaged inside Drost Studio for
          automatic upload &amp; SHA-256 verification into{" "}
          <code>~/.drost-studio/bin/</code> on remote macOS and Linux VMs.
        </p>
        <div className="machines-arch-grid">
          {targets.map((t) => (
            <div key={t.arch} className="arch-slot-card">
              <div className="split">
                <strong className="code">{t.arch}</strong>
                <span className={t.available ? "teal caption" : "muted caption"}>
                  {t.available
                    ? `${(t.bytes / (1024 * 1024)).toFixed(1)} MiB · Ready`
                    : "Not staged"}
                </span>
              </div>
              <span className="caption muted">{t.label}</span>
              {t.sha256 && (
                <code className="caption muted">
                  sha256:{t.sha256.slice(0, 16)}…
                </code>
              )}
            </div>
          ))}
        </div>
      </section>

      {modalOpen && (
        <SshMachineModal
          existing={editing}
          sshConfigHosts={sshHosts}
          onSaved={async () => {
            await runAction(
              async () => true,
              editing ? "SSH machine updated." : "SSH machine connected.",
            );
          }}
          onClose={() => {
            setModalOpen(false);
            setEditing(null);
          }}
        />
      )}

      {browsingMachine && (
        <FolderBrowserModal
          machine={browsingMachine}
          initialPath={browsingMachine.defaultWorkspacePath}
          onSelect={(chosenPath) => {
            if (browsingMachine.kind === "ssh") {
              void runAction(
                () =>
                  studio.updateMachine(browsingMachine.id, {
                    defaultWorkspacePath: chosenPath,
                  }),
                `Default remote folder for ${browsingMachine.label} set to ${chosenPath}.`,
              );
            }
          }}
          onClose={() => setBrowsingMachine(null)}
        />
      )}
    </div>
  );
}
