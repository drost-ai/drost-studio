import { useEffect, useRef, useState } from "react";
import {
  ArrowUpRight,
  ChevronDown,
  Clock3,
  CodeXml,
  Cpu,
  Database,
  FileCode2,
  Folder,
  FolderOpen,
  FolderSearch,
  Globe,
  Laptop,
  Layers,
  Lock,
  Network,
  Paperclip,
  Plus,
  Server,
  Shield,
  UserRound,
  X,
} from "lucide-react";
import {
  describeError,
  matchRuntimeCompatibility,
  readSafeTextAttachments,
  studio,
  type AcpRuntime,
  type ConnectorsConfig,
  type EvidenceSnapshot,
  type ExecutionMachine,
  type MachinesSnapshot,
  type Mode,
  type PermissionModeId,
  type PortableProfile,
  type Project,
  type ProvidersSnapshot,
  type RedSubject,
  type SourceFile,
} from "./api";
import { Graph, Select } from "./Controls";
import { FolderBrowserModal } from "./FolderBrowserModal";
import {
  ModelPicker,
  resolveSelectedChoice,
  type SelectedModel,
} from "./ModelPicker";
import { SshMachineModal } from "./SshMachineModal";

import {
  PROJECT_DEFAULTS_CHANGED,
  STUDIO_RUNTIME,
  readProjectDefaults,
  type SessionDefaults,
} from "./ProjectSettings";

import "./launch.css";

const SUBJECTS: RedSubject[] = ["Web App", "Network", "Appliance"];
const SUBJECT_ICONS = { "Web App": Globe, Network, Appliance: Cpu };

const AGENTS = [
  { mode: "Red", label: "Red Agent", detail: "Authorized assessment" },
  { mode: "Blue", label: "Blue Agent", detail: "Event analysis" },
  { mode: "Coding", label: "Coding Agent", detail: "Workspace & code" },
] as const;

/** Schematic marks, separate from the live evidence distribution below. */
function AgentDiagram({ mode }: { mode: Mode }) {
  return (
    <svg
      aria-hidden="true"
      className={`launch-diagram ${mode === "Coding" ? "teal" : mode}`}
      viewBox="0 0 120 72"
      fill="none"
      stroke="currentColor"
      strokeLinejoin="round"
    >
      <path
        opacity=".28"
        d="M6 9h6m-3-3v6m99-3h6m-3-3v6M6 63h6m-3-3v6m99-3h6m-3-3v6"
      />
      {mode === "Red" ? (
        <>
          <path
            opacity=".28"
            strokeDasharray="2 3"
            d="M6 36h108M60 3v66M24 17l72 38M24 55l72-38"
          />
          <path
            opacity=".5"
            d="M24 17l36-9 36 9 10 19-10 19-36 9-36-9-10-19zM24 17v38m72-38v38"
          />
          <path d="M24 17l24 13m24 0 24-13m-24 25 24 13M48 42 24 55M60 8v14m0 28v14" />
          <path
            fill="currentColor"
            fillOpacity=".1"
            d="M60 22l12 7v14l-12 7-12-7V29z"
          />
          <g className="launch-nodes">
            <circle cx="24" cy="17" r="3.5" />
            <circle cx="96" cy="17" r="3.5" />
            <circle cx="24" cy="55" r="3.5" />
            <circle cx="96" cy="55" r="3.5" />
          </g>
          <path
            fill="currentColor"
            stroke="none"
            d="M56 32h8v8h-8zM58 6h4v4h-4zM58 62h4v4h-4z"
          />
        </>
      ) : mode === "Blue" ? (
        <>
          <path
            opacity=".24"
            d="M6 22h108M6 36h108M6 50h108M26 10v52M43 10v52M77 10v52M94 10v52"
          />
          <path
            fill="currentColor"
            fillOpacity=".08"
            stroke="none"
            d="M52 6h16v60H52z"
          />
          <path strokeDasharray="2 3" d="M60 4v64" opacity=".65" />
          <path opacity=".5" d="M6 56h24v-5h10v5h29v-7h16v7h29" />
          <path
            strokeWidth="1.8"
            d="M5 40h14l7-12 7 17 6-9h11l10-20 11 31 6-11h12l5-8 6 12h15"
          />
          <circle cx="60" cy="16" r="8" opacity=".6" />
          <path
            stroke="none"
            fill="currentColor"
            d="M57 13h6v6h-6zM24 26h4v4h-4zM92 26h4v4h-4z"
          />
        </>
      ) : (
        <>
          <path opacity=".35" strokeDasharray="2 3" d="M6 36h108M60 4v64" />
          <path opacity=".65" d="M14 14v44m0-34c0 10 16 5 16 17v12" />
          <g className="launch-nodes">
            <circle cx="14" cy="18" r="3.5" />
            <circle cx="14" cy="53" r="3.5" />
            <circle cx="30" cy="43" r="3.5" />
          </g>
          <path
            opacity=".5"
            d="M40 13h22m4 0h15M47 19h25m4 0h20M47 53h14m4 0h18M40 59h8"
          />
          <path
            fill="currentColor"
            fillOpacity=".12"
            stroke="none"
            d="M38 37h74v11H38z"
          />
          <path
            strokeWidth="1.7"
            d="M42 30h8m-8 12h8m-4-4v8M57 42h19m4 0h10m4 0h11"
          />
          <path strokeDasharray="4 2" d="M57 30h36" opacity=".75" />
        </>
      )}
    </svg>
  );
}

export type SetupDraft = {
  projectId: string;
  mode: Mode;
  subject: RedSubject;
  machineId: string;
  workspacePath: string;
  fieldWorkspacePath: string;
  permissionMode: PermissionModeId;
  target: string;
  loginLabel: string;
  includeSubdomains: boolean;
  probeHttp: boolean;
  notes: string;
  sourceType: "sample_stream" | "log_import" | "splunk";
  streamIndex: number;
  rangeIndex: number;
  query: string;
  rawText: string;
  title: string;
  question: string;
  profileId: string;
  runtimeId: string;
  // Fresh identity for new sessions; explicit “Reuse setup” presets omit this.
  projectDefaults?: SessionDefaults;
  files: SourceFile[];
};

function sessionChoices(
  profiles: PortableProfile[],
  projectId: string,
  mode: Mode,
  currentSubject: RedSubject,
) {
  const projectDefaults = readProjectDefaults(projectId)[mode];
  const group = profiles.filter((p) => p.display.group === mode);
  const profile = projectDefaults.profileId
    ? group.find((p) => p.id === projectDefaults.profileId)
    : (group.find(
        (p) => mode !== "Red" || p.display.subject === currentSubject,
      ) ?? group[0]);
  const subject =
    mode === "Red" && projectDefaults.profileId
      ? (SUBJECTS.find((s) => s === profile?.display.subject) ?? currentSubject)
      : currentSubject;
  return {
    projectId,
    mode,
    subject,
    projectDefaults,
    profileId: projectDefaults.profileId ?? profile?.id ?? "",
    runtimeId: projectDefaults.runtimeId ?? STUDIO_RUNTIME,
  };
}

export function makeInitialSetupDraft({
  profiles,
  connectors,
  mode = "Red",
  projectId = "",
}: {
  projects?: Project[];
  profiles: PortableProfile[];
  connectors: ConnectorsConfig;
  mode?: Mode;
  projectId?: string;
}): SetupDraft {
  const choices = sessionChoices(profiles, projectId, mode, "Web App");
  const target =
    connectors.savedTargets.find((t) => t.subject === choices.subject)?.value ||
    "";
  const firstLogin = connectors.loginProfiles[0]?.label || "Unauthenticated";
  return {
    ...choices,
    machineId: "local",
    workspacePath: connectors.recentWorkspaces?.[0] || "",
    fieldWorkspacePath: "",
    permissionMode: "default",
    target,
    loginLabel: firstLogin,
    includeSubdomains: false,
    probeHttp: false,
    notes: "",
    sourceType: "sample_stream",
    streamIndex: 0,
    rangeIndex: 0,
    query: connectors.splunk
      ? `index=${connectors.splunk.defaultIndex}`
      : "index=main",
    rawText: "",
    title: "",
    question: "",
    files: [],
  };
}

export function Setup({
  draft,
  onChange,
  machines,
  projects,
  profiles,
  runtimes,
  providers,
  connectors,
  constants,
  canCancel,
  onCancel,
  onCreated,
  onCreateProject,
  onOpenSettings,
  onRefreshProviders,
}: {
  draft: SetupDraft;
  onChange: (patch: Partial<SetupDraft>) => void;
  machines: MachinesSnapshot;
  projects: Project[];
  profiles: PortableProfile[];
  runtimes: AcpRuntime[];
  providers: ProvidersSnapshot;
  connectors: ConnectorsConfig;
  constants: {
    sampleStreams: string[];
    sampleRanges: string[];
  };
  canCancel: boolean;
  onCancel: () => void;
  onCreated: (caseId: string) => Promise<void>;
  onCreateProject: (name: string) => Promise<Project>;
  onOpenSettings: (
    tab?: "models" | "machines" | "connectors" | "runtimes",
  ) => void;
  onRefreshProviders: () => Promise<void>;
}) {
  const blue = draft.mode === "Blue";
  const coding = draft.mode === "Coding";
  const disciplineProfiles = profiles.filter(
    (p) => p.display.group === draft.mode,
  );
  const selectedProfile = disciplineProfiles.find(
    (p) => p.id === draft.profileId,
  );
  const runtime = runtimes.find((rt) => rt.id === draft.runtimeId);
  const compatibility =
    selectedProfile &&
    runtime &&
    matchRuntimeCompatibility(selectedProfile, runtime);
  const external = runtime && !runtime.bundled && !runtime.useStudioProviders;
  const defaults = draft.projectDefaults;

  const preferredRole =
    (coding
      ? providers.roles.coding
      : blue
        ? providers.roles.blue
        : providers.roles.red) || providers.roles.default;

  // Explicit consent only lives in this mounted draft, for the exact selection.
  const [picked, setPicked] = useState<{
    scope?: SessionDefaults;
    selection: SelectedModel;
    access: string;
  } | null>(null);
  const [preview, setPreview] = useState<EvidenceSnapshot | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const [creatingProj, setCreatingProj] = useState(false);
  const [newProjName, setNewProjName] = useState("");
  const [browsingFolder, setBrowsingFolder] = useState(false);
  const [addingSsh, setAddingSsh] = useState(false);
  const filePickerRef = useRef<HTMLInputElement>(null);

  const allMachines = machines?.machines?.length
    ? machines.machines
    : [
        {
          id: "local",
          kind: "local" as const,
          label: "Local Machine",
          host: "localhost",
          user: "",
          port: 0,
          identityFile: "",
          proxyJump: "",
          knownHostsPolicy: "accept-new" as const,
          remoteRuntimePath: "",
          defaultWorkspacePath: "",
          hasPassword: false,
          status: "connected" as const,
          platform: null,
          remoteHome: "",
        },
      ];
  const selectedMachine: ExecutionMachine =
    allMachines.find((m) => m.id === (draft.machineId || "local")) ||
    allMachines[0];
  const isRemoteMachine = selectedMachine.kind === "ssh";
  const activeFolderValue = coding
    ? draft.workspacePath
    : draft.fieldWorkspacePath;

  const selectMachine = (targetMachine: ExecutionMachine) => {
    setError("");
    if (targetMachine.kind === "local") {
      onChange({
        machineId: "local",
        workspacePath: connectors.recentWorkspaces?.[0] || "",
        fieldWorkspacePath: "",
      });
    } else {
      const defRemote =
        targetMachine.defaultWorkspacePath || targetMachine.remoteHome || "~";
      onChange({
        machineId: targetMachine.id,
        workspacePath: defRemote,
        fieldWorkspacePath: defRemote,
      });
    }
  };

  const manual = picked && picked.scope === defaults ? picked : null;
  const requested = manual
    ? providers.choices.find(
        (c) =>
          c.providerId === manual.selection.providerId &&
          c.model === manual.selection.model,
      )
    : providers.choices.find((c) => c.id === defaults?.choiceId);
  const unavailableModel =
    !external && !!(manual || defaults?.choiceId) && !requested;
  const consent = !!(
    requested?.requiresConsent &&
    manual?.selection.consent &&
    manual.selection.routeVersion === requested.routeVersion &&
    manual.access === requested.access
  );
  const selectedModel = requested
    ? {
        providerId: requested.providerId,
        model: requested.model,
        routeVersion: requested.routeVersion,
        consent,
      }
    : null;
  const effectiveChoice = resolveSelectedChoice(
    providers.choices,
    selectedModel,
    preferredRole,
  );
  const blocked = !selectedProfile
    ? "Select an available agent profile."
    : !runtime
      ? "Select an available runtime."
      : !compatibility?.compatible
        ? compatibility?.reason || "Select a compatible runtime."
        : unavailableModel
          ? "The selected model is unavailable. Choose a replacement in Model provider."
          : !external && effectiveChoice?.requiresConsent && !consent
            ? "Select this model in Model provider to confirm access, or choose another model."
            : "";
  const applied = [
    defaults?.profileId &&
      defaults.profileId === selectedProfile?.id &&
      "profile",
    defaults?.runtimeId && defaults.runtimeId === runtime?.id && "runtime",
    defaults?.choiceId &&
      !external &&
      defaults.choiceId === requested?.id &&
      "model",
  ].filter(Boolean);

  useEffect(() => {
    let cancelled = false;
    if (!blue) {
      setPreview(null);
      return;
    }
    if (draft.sourceType === "splunk") {
      setPreview(null);
      return;
    }
    if (
      draft.sourceType === "log_import" &&
      !draft.rawText.trim() &&
      !draft.files.length
    ) {
      setPreview(null);
      return;
    }
    void studio
      .previewEvidence(
        {
          mode: "Blue",
          subject: "Events",
          sourceType: draft.sourceType,
          streamIndex: draft.streamIndex,
          rangeIndex: draft.rangeIndex,
          rawText: draft.rawText,
        },
        {
          files: draft.files,
          rawText: draft.rawText,
          probeHttp: false,
        },
      )
      .then((snap) => {
        if (!cancelled) setPreview(snap);
      })
      .catch(() => {
        if (!cancelled) setPreview(null);
      });
    return () => {
      cancelled = true;
    };
  }, [
    blue,
    draft.sourceType,
    draft.streamIndex,
    draft.rangeIndex,
    draft.rawText,
    draft.files,
  ]);

  const subjectTargets = connectors.savedTargets.filter(
    (t) => t.subject === draft.subject,
  );
  const loginOptions = connectors.loginProfiles.map((l) => l.label);

  const applySessionChoices = (projectId: string, mode: Mode) => {
    setError("");
    const changingProject = projectId !== draft.projectId;
    const inheritedSubject =
      draft.mode === "Red" &&
      defaults?.profileId === selectedProfile?.id &&
      !!defaults?.profileId;
    const next = sessionChoices(
      profiles,
      projectId,
      mode,
      inheritedSubject ? "Web App" : draft.subject,
    );
    // Don't replace a user's own selections when neither project has defaults.
    if (
      changingProject &&
      !defaults?.profileId &&
      !next.projectDefaults.profileId
    ) {
      next.profileId = draft.profileId;
    }
    if (!defaults?.runtimeId && !next.projectDefaults.runtimeId) {
      next.runtimeId = draft.runtimeId;
    }
    // A Red profile can imply a different asset type. Never carry an enabled
    // probe, expanded scope, or another asset's target into that change.
    const resetScope =
      next.subject !== draft.subject
        ? {
            target:
              connectors.savedTargets.find((t) => t.subject === next.subject)
                ?.value || "",
            includeSubdomains: false,
            probeHttp: false,
          }
        : {};
    // Preserve an explicit non-sensitive model choice when simply switching
    // disciplines without a project model override, as in unassigned setup.
    if (
      (changingProject || mode !== draft.mode) &&
      manual &&
      !manual.selection.consent &&
      !defaults?.choiceId &&
      !next.projectDefaults.choiceId
    ) {
      setPicked({ ...manual, scope: next.projectDefaults });
    } else setPicked(null);
    onChange({ ...next, ...resetScope, permissionMode: "default" });
  };

  useEffect(() => {
    const changed = (event: Event) => {
      if ((event as CustomEvent<string>).detail !== draft.projectId) return;
      const next = readProjectDefaults(draft.projectId)[draft.mode];
      if (JSON.stringify(next) !== JSON.stringify(defaults ?? {})) {
        applySessionChoices(draft.projectId, draft.mode);
      }
    };
    window.addEventListener(PROJECT_DEFAULTS_CHANGED, changed);
    return () => window.removeEventListener(PROJECT_DEFAULTS_CHANGED, changed);
  });

  const switchSubject = (nextSubject: RedSubject) => {
    const preset =
      connectors.savedTargets.find((t) => t.subject === nextSubject)?.value ||
      "";
    const matchingProfile =
      disciplineProfiles.find(
        (p) =>
          p.id === defaults?.profileId && p.display.subject === nextSubject,
      ) ||
      profiles.find(
        (p) => p.display.group === "Red" && p.display.subject === nextSubject,
      ) ||
      selectedProfile;
    onChange({
      subject: nextSubject,
      target: preset,
      includeSubdomains: false,
      probeHttp: false,
      profileId: matchingProfile?.id || draft.profileId,
    });
  };

  const handleBrowseFolder = async () => {
    if (isRemoteMachine) {
      setBrowsingFolder(true);
      return;
    }
    try {
      setError("");
      const res = await studio.pickDirectory();
      if (!res.canceled && res.path) {
        onChange(
          coding
            ? { workspacePath: res.path }
            : { fieldWorkspacePath: res.path },
        );
      }
    } catch (err) {
      setError(describeError(err));
    }
  };

  const handleStart = async () => {
    if (submitting || !selectedProfile || blocked) return;
    const effectiveWorkspacePath = coding
      ? draft.workspacePath.trim()
      : isRemoteMachine
        ? draft.fieldWorkspacePath.trim() ||
          selectedMachine.defaultWorkspacePath ||
          selectedMachine.remoteHome ||
          "~"
        : draft.fieldWorkspacePath.trim();

    if (coding && !effectiveWorkspacePath) {
      setError(
        isRemoteMachine
          ? "Choose a remote VM folder to open."
          : "Choose a local workspace folder to open.",
      );
      return;
    }
    setError("");
    setSubmitting(true);
    try {
      const created = await studio.createCase({
        deferSelection: true,
        routeVersion: external ? undefined : effectiveChoice?.routeVersion,
        projectId: draft.projectId || null,
        mode: draft.mode,
        subject: coding ? "Workspace" : blue ? "Events" : draft.subject,
        machineId: selectedMachine.id,
        workspacePath: effectiveWorkspacePath,
        permissionMode: runtime?.bundled ? draft.permissionMode : "default",
        target: draft.target,
        loginLabel: draft.loginLabel,
        includeSubdomains: draft.includeSubdomains,
        probeHttp: draft.probeHttp,
        notes: draft.notes,
        sourceType: coding
          ? isRemoteMachine
            ? "remote_workspace"
            : "local_workspace"
          : draft.sourceType,
        streamIndex: draft.streamIndex,
        rangeIndex: draft.rangeIndex,
        query: draft.query,
        rawText: draft.rawText,
        files: draft.files,
        title: draft.title,
        question: coding ? "" : draft.question,
        profileId: selectedProfile.id,
        runtimeId: draft.runtimeId,
        providerId: external ? null : effectiveChoice?.providerId || "offline",
        model: external ? null : effectiveChoice?.model || null,
        consent: !external && consent,
      });
      await onCreated(created.id);
    } catch (err) {
      setError(describeError(err));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="setup launch">
      <div className="launch-header">
        <h1>New session</h1>
        {canCancel && (
          <button type="button" className="muted small" onClick={onCancel}>
            Cancel
          </button>
        )}
      </div>

      <div
        className="launch-agents"
        role="group"
        aria-label="Session discipline"
      >
        {AGENTS.map(({ mode, label, detail }) => (
          <button
            key={mode}
            type="button"
            aria-label={label}
            aria-description={detail}
            aria-pressed={draft.mode === mode}
            onClick={() => {
              if (draft.mode !== mode)
                applySessionChoices(draft.projectId, mode);
            }}
          >
            <span>
              <strong>{label}</strong>
              <small>{detail}</small>
            </span>
            <AgentDiagram mode={mode} />
          </button>
        ))}
      </div>

      <div className="launch-machines" role="group" aria-label="Execution machine">
        <span className="launch-machines-label">
          {isRemoteMachine ? (
            <Server size={13} className="teal" />
          ) : (
            <Laptop size={13} className="teal" />
          )}
          Execution host
        </span>
        <div className="launch-machine-pills">
          {allMachines.map((m) => {
            const active = m.id === selectedMachine.id;
            return (
              <button
                key={m.id}
                type="button"
                className={`machine-pill ${active ? "active" : ""}`}
                aria-pressed={active}
                onClick={() => selectMachine(m)}
                title={
                  m.kind === "local"
                    ? "Run Agent Core Rust locally on this Mac"
                    : `Run Agent Core Rust over OpenSSH on ${m.user ? `${m.user}@${m.host}` : m.host}`
                }
              >
                <i className={`machine-dot ${m.status}`} />
                <span className="truncate">{m.label}</span>
                {m.kind === "ssh" && m.platform && (
                  <small className="code">{m.platform}</small>
                )}
              </button>
            );
          })}
          <button
            type="button"
            className="machine-pill machine-add"
            onClick={() => setAddingSsh(true)}
          >
            <Plus size={13} />
            <span>Connect SSH VM…</span>
          </button>
        </div>
        {allMachines.length > 1 && (
          <button
            type="button"
            className="launch-link muted"
            onClick={() => onOpenSettings("machines")}
          >
            Manage
          </button>
        )}
      </div>

      <div className="launch-body">
        <section className="launch-scope">
          <h2>
            {coding
              ? isRemoteMachine
                ? "Remote SSH workspace"
                : "Local workspace"
              : blue
                ? "Event evidence"
                : "Assessment scope"}
          </h2>
          {draft.mode === "Red" && (
            <div className="launch-assets" role="group" aria-label="Asset type">
              {SUBJECTS.map((k) => {
                const Icon = SUBJECT_ICONS[k];
                return (
                  <button
                    key={k}
                    type="button"
                    aria-pressed={draft.subject === k}
                    onClick={() => switchSubject(k)}
                  >
                    <Icon size={15} />
                    {k}
                  </button>
                );
              })}
            </div>
          )}

          {coding ? (
            <>
              <div className="launch-setting">
                <span>
                  {isRemoteMachine ? "Remote VM folder" : "Local folder"}
                </span>
                <div className="launch-folder">
                  <input
                    type="text"
                    list={isRemoteMachine ? undefined : "recent-workspaces-list"}
                    aria-label={
                      isRemoteMachine ? "Remote VM folder" : "Local folder"
                    }
                    className="code"
                    value={draft.workspacePath}
                    onChange={(e) =>
                      onChange({ workspacePath: e.target.value })
                    }
                    placeholder={
                      isRemoteMachine
                        ? "/home/operator/workspace"
                        : "/path/to/local/folder"
                    }
                  />
                  {!isRemoteMachine && (
                    <datalist id="recent-workspaces-list">
                      {(connectors.recentWorkspaces || []).map((w) => (
                        <option key={w} value={w} />
                      ))}
                    </datalist>
                  )}
                  {isRemoteMachine ? (
                    <button
                      type="button"
                      className="s-btn"
                      onClick={() => setBrowsingFolder(true)}
                    >
                      <FolderSearch size={13} />
                      Browse VM…
                    </button>
                  ) : (
                    <>
                      <button
                        type="button"
                        className="s-btn"
                        onClick={() => void handleBrowseFolder()}
                      >
                        <FolderOpen size={13} />
                        Choose folder…
                      </button>
                      <button
                        type="button"
                        className="s-btn"
                        aria-label="Interactive directory tree"
                        title="Interactive directory tree"
                        onClick={() => setBrowsingFolder(true)}
                      >
                        <FolderSearch size={13} />
                      </button>
                    </>
                  )}
                </div>
              </div>
              <label className="launch-setting">
                <span>
                  <Shield size={14} /> Tool autonomy
                </span>
                <span className="launch-choice">
                  <select
                    aria-label="Tool autonomy"
                    disabled={!runtime?.bundled}
                    value={runtime?.bundled ? draft.permissionMode : "external"}
                    onChange={(e) =>
                      onChange({
                        permissionMode: e.target.value as PermissionModeId,
                      })
                    }
                  >
                    {!runtime?.bundled && (
                      <option value="external">
                        Managed by external runtime — review its own permissions
                      </option>
                    )}
                    <option value="default">
                      Supervised — ask before file edits &amp; shell commands
                    </option>
                    <option value="acceptEdits">
                      Auto-accept edits — allow workspace edits, ask before
                      commands
                    </option>
                    <option value="bypassPermissions">
                      Full autonomy — run workspace tools &amp; commands without
                      prompts
                    </option>
                  </select>
                  <ChevronDown size={14} />
                </span>
              </label>
              <div className="launch-hint">
                <CodeXml size={14} className="teal" />
                <span>
                  {isRemoteMachine
                    ? `${runtime?.name || "Agent Core Rust"} connects over OpenSSH to ${selectedMachine.label} in this remote folder and waits for your first message.`
                    : `${runtime?.name || "The selected runtime"} opens this folder and waits for your first message.`}
                </span>
              </div>
            </>
          ) : blue ? (
            <>
              <label className="select launch-source">
                <Database size={16} />
                <span>Data source</span>
                <select
                  aria-label="Data source"
                  value={draft.sourceType}
                  onChange={(e) =>
                    onChange({
                      sourceType: e.target.value as SetupDraft["sourceType"],
                    })
                  }
                >
                  <option value="sample_stream">
                    Telemetry Stream (local dataset)
                  </option>
                  <option value="log_import">
                    Upload or Paste Logs (JSONL / CSV / Syslog)
                  </option>
                  <option value="splunk">
                    Splunk REST Connector{" "}
                    {connectors.splunk?.configured
                      ? ""
                      : "(configure in Settings)"}
                  </option>
                </select>
                <ChevronDown size={14} />
              </label>

              {draft.sourceType === "sample_stream" && (
                <>
                  <Select
                    label="Event stream"
                    icon={Layers}
                    options={constants.sampleStreams}
                    value={constants.sampleStreams[draft.streamIndex]}
                    onPick={(streamIndex) => onChange({ streamIndex })}
                  />
                  <Select
                    label="Time range"
                    icon={Clock3}
                    options={constants.sampleRanges}
                    value={constants.sampleRanges[draft.rangeIndex]}
                    onPick={(rangeIndex) => onChange({ rangeIndex })}
                  />
                </>
              )}

              {draft.sourceType === "splunk" && (
                <>
                  <label className="select">
                    <Layers size={16} />
                    <span>SPL query</span>
                    <input
                      type="text"
                      className="launch-input code"
                      aria-label="SPL query"
                      value={draft.query}
                      onChange={(e) => onChange({ query: e.target.value })}
                      placeholder="index=auth sourcetype=sso_portal"
                    />
                  </label>
                  <Select
                    label="Time range"
                    icon={Clock3}
                    options={constants.sampleRanges}
                    value={constants.sampleRanges[draft.rangeIndex]}
                    onPick={(rangeIndex) => onChange({ rangeIndex })}
                  />
                  {!connectors.splunk?.configured && (
                    <div className="launch-hint split">
                      <span>Splunk connector token not configured yet.</span>
                      <button
                        type="button"
                        className="teal launch-link"
                        onClick={() => onOpenSettings("connectors")}
                      >
                        Configure Splunk →
                      </button>
                    </div>
                  )}
                </>
              )}

              {draft.sourceType === "log_import" && (
                <div className="launch-text">
                  <div className="split">
                    <label htmlFor="launch-logs">Raw event logs</label>
                    <button
                      type="button"
                      className="teal launch-link"
                      onClick={() => filePickerRef.current?.click()}
                    >
                      <Paperclip size={13} /> Attach log files
                    </button>
                  </div>
                  <textarea
                    id="launch-logs"
                    rows={4}
                    className="setup-textarea code"
                    aria-label="Raw event logs"
                    value={draft.rawText}
                    onChange={(e) => onChange({ rawText: e.target.value })}
                    placeholder="Paste JSONL, CSV or raw log lines…"
                  />
                </div>
              )}

              {preview && <Graph snapshot={preview} />}
            </>
          ) : (
            <>
              <label className="select">
                {(() => {
                  const Icon = SUBJECT_ICONS[draft.subject];
                  return <Icon size={16} />;
                })()}
                <span>
                  {draft.subject === "Web App" ? "Target URL" : "Target asset"}
                </span>
                <input
                  type="text"
                  list="saved-red-targets"
                  aria-label={
                    draft.subject === "Web App" ? "Target URL" : "Target asset"
                  }
                  className="launch-input code"
                  value={draft.target}
                  onChange={(e) => onChange({ target: e.target.value })}
                  placeholder={
                    draft.subject === "Web App"
                      ? "Authorized URL"
                      : draft.subject === "Network"
                        ? "Authorized network or CIDR"
                        : "Authorized asset name"
                  }
                />
                <datalist id="saved-red-targets">
                  {subjectTargets.map((t) => (
                    <option key={t.value} value={t.value}>
                      {t.label}
                    </option>
                  ))}
                </datalist>
              </label>

              <Select
                label="Login profile"
                icon={UserRound}
                options={
                  loginOptions.length ? loginOptions : ["Unauthenticated"]
                }
                value={
                  loginOptions.includes(draft.loginLabel)
                    ? draft.loginLabel
                    : loginOptions[0] || "Unauthenticated"
                }
                onPick={(idx) =>
                  onChange({
                    loginLabel: loginOptions[idx] || "Unauthenticated",
                  })
                }
              />

              {draft.subject === "Web App" && (
                <>
                  <div className="select launch-toggle">
                    <span>Include subdomains</span>
                    <button
                      type="button"
                      role="switch"
                      aria-label="Include subdomains"
                      aria-checked={draft.includeSubdomains}
                      onClick={() =>
                        onChange({
                          includeSubdomains: !draft.includeSubdomains,
                        })
                      }
                    >
                      <i />
                    </button>
                  </div>
                  <div className="select launch-toggle">
                    <span>Probe HTTP security headers (HEAD)</span>
                    <button
                      type="button"
                      role="switch"
                      aria-label="Probe HTTP security headers"
                      aria-checked={draft.probeHttp}
                      onClick={() => onChange({ probeHttp: !draft.probeHttp })}
                    >
                      <i />
                    </button>
                  </div>
                </>
              )}

              <div className="launch-text">
                <div className="split">
                  <label htmlFor="launch-notes">
                    Scope notes <small>Optional</small>
                  </label>
                  <button
                    type="button"
                    className="teal launch-link"
                    onClick={() => filePickerRef.current?.click()}
                  >
                    <Paperclip size={13} /> Attach artifacts
                  </button>
                </div>
                <textarea
                  id="launch-notes"
                  rows={2}
                  className="setup-textarea"
                  aria-label="Scope notes"
                  value={draft.notes}
                  onChange={(e) => onChange({ notes: e.target.value })}
                  placeholder="Add scope limits, headers or configuration excerpts…"
                />
              </div>
            </>
          )}

          <input
            ref={filePickerRef}
            hidden
            multiple
            type="file"
            aria-label="Evidence files"
            onChange={async (e) => {
              const incoming = Array.from(e.currentTarget.files ?? []);
              e.currentTarget.value = "";
              if (!incoming.length) return;
              try {
                setError("");
                const next = await readSafeTextAttachments(
                  draft.files,
                  incoming,
                );
                onChange({ files: next });
              } catch (err) {
                setError(describeError(err));
              }
            }}
          />

          {draft.files.length > 0 && (
            <div className="setup-files">
              {draft.files.map((f, idx) => (
                <span key={idx} className="file-chip">
                  <FileCode2 size={13} />
                  <span className="truncate">{f.name}</span>
                  <button
                    type="button"
                    aria-label={`Remove ${f.name}`}
                    onClick={() =>
                      onChange({
                        files: draft.files.filter((_, j) => j !== idx),
                      })
                    }
                  >
                    <X size={12} />
                  </button>
                </span>
              ))}
            </div>
          )}
          {!coding && (
            <>
              <div className="launch-exec-box">
                <div className="launch-setting">
                  <span>
                    {isRemoteMachine ? (
                      <>
                        <Server size={13} className="teal" /> Remote VM working
                        folder
                      </>
                    ) : (
                      <>
                        <FolderOpen size={13} /> Working folder{" "}
                        <small>Optional · enables live Read/Edit/Bash tools</small>
                      </>
                    )}
                  </span>
                  <div className="launch-folder">
                    <input
                      type="text"
                      aria-label={
                        isRemoteMachine
                          ? "Remote VM working folder"
                          : "Working folder"
                      }
                      className="code"
                      value={draft.fieldWorkspacePath}
                      onChange={(e) =>
                        onChange({ fieldWorkspacePath: e.target.value })
                      }
                      placeholder={
                        isRemoteMachine
                          ? selectedMachine.defaultWorkspacePath ||
                            "~/engagements"
                          : "Optional local folder for shell & workspace tools"
                      }
                    />
                    <button
                      type="button"
                      className="s-btn"
                      onClick={() => setBrowsingFolder(true)}
                    >
                      <FolderSearch size={13} />
                      {isRemoteMachine ? "Browse VM…" : "Browse…"}
                    </button>
                  </div>
                </div>

                <label className="launch-setting">
                  <span>
                    <Shield size={13} /> Tool autonomy
                  </span>
                  <span className="launch-choice">
                    <select
                      aria-label="Tool autonomy"
                      disabled={!runtime?.bundled}
                      value={
                        runtime?.bundled ? draft.permissionMode : "external"
                      }
                      onChange={(e) =>
                        onChange({
                          permissionMode: e.target.value as PermissionModeId,
                        })
                      }
                    >
                      {!runtime?.bundled && (
                        <option value="external">
                          Managed by external runtime
                        </option>
                      )}
                      <option value="default">
                        Supervised — ask before file edits &amp; shell commands
                      </option>
                      <option value="acceptEdits">
                        Auto-accept edits — allow edits, ask before commands
                      </option>
                      <option value="bypassPermissions">
                        Full autonomy — run workspace tools &amp; commands
                        without prompts
                      </option>
                    </select>
                    <ChevronDown size={14} />
                  </span>
                </label>
              </div>

              <label className="launch-text">
                <span>
                  Investigation question <small>Optional</small>
                </span>
                <textarea
                  rows={2}
                  className="setup-textarea"
                  aria-label="Initial investigation question"
                  value={draft.question}
                  onChange={(e) => onChange({ question: e.target.value })}
                  placeholder={
                    blue
                      ? "Leave blank for a full event review…"
                      : "Leave blank for a full scope and posture review…"
                  }
                />
              </label>
            </>
          )}
        </section>

        <section className="fields launch-settings">
          <h2>Session settings</h2>
          <div className="launch-setting">
            <span>Project</span>
            {creatingProj ? (
              <form
                className="inline-proj"
                onSubmit={async (e) => {
                  e.preventDefault();
                  if (!newProjName.trim()) {
                    setCreatingProj(false);
                    return;
                  }
                  const created = await onCreateProject(newProjName.trim());
                  applySessionChoices(created.id, draft.mode);
                  setNewProjName("");
                  setCreatingProj(false);
                }}
              >
                <input
                  autoFocus
                  type="text"
                  value={newProjName}
                  onChange={(e) => setNewProjName(e.target.value)}
                  aria-label="New project name"
                  placeholder="New project name"
                />
                <button type="submit" className="teal launch-link">
                  Add
                </button>
              </form>
            ) : (
              <div className="launch-project">
                <div className="launch-choice">
                  <select
                    aria-label="Project"
                    value={draft.projectId}
                    onChange={(e) =>
                      applySessionChoices(e.target.value, draft.mode)
                    }
                  >
                    <option value="">None (unassigned)</option>
                    {projects.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                  <ChevronDown size={14} />
                </div>
                <button
                  type="button"
                  className="icon tiny-icon"
                  title="Create project"
                  aria-label="Create project"
                  onClick={() => setCreatingProj(true)}
                >
                  <Plus size={14} />
                </button>
              </div>
            )}
          </div>

          <label className="launch-setting">
            <span>
              Session title <small>Optional</small>
            </span>
            <input
              type="text"
              aria-label="Session title"
              value={draft.title}
              onChange={(e) => onChange({ title: e.target.value })}
              placeholder="Generated automatically if blank"
            />
          </label>
          {defaults && Object.keys(defaults).length > 0 && (
            <div className="setup-project-defaults">
              <Folder size={14} />
              <span className="grow">
                Project defaults ·{" "}
                {applied.length ? applied.join(", ") : "none applied"}
              </span>
              {applied.length < Object.keys(defaults).length && (
                <button
                  type="button"
                  onClick={() =>
                    applySessionChoices(draft.projectId, draft.mode)
                  }
                >
                  Reapply
                </button>
              )}
            </div>
          )}
          <label className="launch-setting">
            <span>Agent profile</span>
            <span className="launch-choice">
              <select
                aria-label="Agent profile"
                value={selectedProfile?.id || ""}
                onChange={(e) => onChange({ profileId: e.target.value })}
              >
                {!selectedProfile && (
                  <option value="" disabled>
                    Unavailable profile
                  </option>
                )}
                {disciplineProfiles.map((p) => (
                  <option key={`${p.id}@${p.version}`} value={p.id}>
                    {p.display.label} (v{p.version})
                  </option>
                ))}
              </select>
              <ChevronDown size={14} />
            </span>
          </label>

          <label className="launch-setting">
            <span>Runtime</span>
            <span className="launch-choice">
              <select
                aria-label="Runtime"
                value={draft.runtimeId}
                onChange={(e) => {
                  if (manual?.selection.consent) setPicked(null);
                  onChange({
                    runtimeId: e.target.value,
                    permissionMode: "default",
                  });
                }}
              >
                {!runtime && (
                  <option value={draft.runtimeId} disabled>
                    Unavailable runtime
                  </option>
                )}
                {runtimes.map((rt) => {
                  const compat = selectedProfile
                    ? matchRuntimeCompatibility(selectedProfile, rt)
                    : { compatible: true, reason: "" };
                  return (
                    <option
                      key={rt.id}
                      value={rt.id}
                      disabled={!compat.compatible}
                    >
                      {rt.name}
                      {rt.bundled ? " · Packaged" : ""}
                      {!compat.compatible
                        ? ` — Unavailable (${compat.reason})`
                        : ""}
                    </option>
                  );
                })}
              </select>
              <ChevronDown size={14} />
            </span>
          </label>

          <div
            className="launch-setting"
            onKeyDown={(event) => {
              // Let ModelPicker handle Escape without also closing this draft.
              if (
                event.key === "Escape" &&
                event.currentTarget.querySelector(".mp-popover")
              ) {
                event.preventDefault();
              }
            }}
          >
            <span>Model provider</span>
            {external ? (
              <span className="launch-managed">Managed by {runtime.name}</span>
            ) : !providers.choices.length ? (
              <button
                type="button"
                className="launch-link teal"
                onClick={() => onOpenSettings("models")}
              >
                Model settings <ArrowUpRight size={13} />
              </button>
            ) : (
              <ModelPicker
                key={`${draft.projectId}:${draft.mode}:${draft.runtimeId}`}
                upward
                choices={providers.choices}
                current={selectedModel}
                preferredRoleProviderId={preferredRole}
                onPick={(selection) => {
                  const choice = providers.choices.find(
                    (c) =>
                      c.providerId === selection.providerId &&
                      c.model === selection.model,
                  );
                  if (choice)
                    setPicked({
                      scope: defaults,
                      selection,
                      access: choice.access,
                    });
                }}
                onOpenProvidersSettings={() => onOpenSettings("models")}
                onRefresh={onRefreshProviders}
              />
            )}
          </div>
        </section>
      </div>

      {(blocked || error) && (
        <div role="alert" className="code-error">
          {blocked || error}
        </div>
      )}

      <footer className="launch-footer">
        <span className="caption launch-footer-meta">
          <Cpu size={14} />
          {external ? (
            `${runtime.name} · external provider`
          ) : unavailableModel ? (
            "Choose a model"
          ) : !effectiveChoice || effectiveChoice.source === "offline" ? (
            "Offline diagnostic · Runs without a model"
          ) : (
            <span>
              {effectiveChoice.profile} · {effectiveChoice.model}
            </span>
          )}
          {isRemoteMachine && (
            <span className="relay-pill" title="LLM requests tunnel over ssh -R 127.0.0.1; API keys never touch the remote VM">
              <Lock size={11} />
              SSH · {selectedMachine.label}
              {!external &&
              effectiveChoice &&
              effectiveChoice.source !== "offline"
                ? " · Zero-Secret Relay"
                : ""}
            </span>
          )}
        </span>
        <button
          type="button"
          className="primary"
          disabled={
            submitting || !!blocked || (coding && !draft.workspacePath.trim())
          }
          onClick={() => void handleStart()}
        >
          {submitting ? "Starting…" : "Start session"}{" "}
          <ArrowUpRight size={16} />
        </button>
      </footer>

      {browsingFolder && (
        <FolderBrowserModal
          machine={selectedMachine}
          initialPath={activeFolderValue}
          onSelect={(chosenPath) =>
            onChange(
              coding
                ? { workspacePath: chosenPath }
                : { fieldWorkspacePath: chosenPath },
            )
          }
          onClose={() => setBrowsingFolder(false)}
        />
      )}

      {addingSsh && (
        <SshMachineModal
          sshConfigHosts={machines?.sshConfigHosts || []}
          onSaved={async (saved) => {
            await onRefreshProviders();
            selectMachine(saved);
          }}
          onClose={() => setAddingSsh(false)}
        />
      )}
    </div>
  );
}
