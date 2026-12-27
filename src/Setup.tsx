import { useEffect, useRef, useState } from "react";
import {
  Activity,
  ArrowUp,
  Check,
  ChevronDown,
  Cpu,
  FileCode2,
  FileText,
  Folder,
  FolderOpen,
  FolderSearch,
  Globe,
  Laptop,
  Lock,
  Network,
  Paperclip,
  Plus,
  Server,
  ShieldAlert,
  SlidersHorizontal,
  X,
  Zap,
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
import {
  DrostBlueMark,
  DrostCodingMark,
  DrostRedMark,
} from "./DrostMarks";
import { FolderBrowserModal } from "./FolderBrowserModal";
import {
  ModelPicker,
  resolveSelectedChoice,
  type SelectedModel,
} from "./ModelPicker";
import {
  PROJECT_DEFAULTS_CHANGED,
  STUDIO_RUNTIME,
  readProjectDefaults,
  type SessionDefaults,
} from "./ProjectSettings";
import { SshMachineModal } from "./SshMachineModal";

import "./launch.css";

const SUBJECTS: RedSubject[] = ["Web App", "Network", "Appliance"];
const SUBJECT_ICONS = { "Web App": Globe, Network, Appliance: Cpu };

const BLUE_PROFILES = [
  { id: "drost.blue.event-review", label: "Event Review", icon: Activity },
  {
    id: "drost.blue.incident-triage",
    label: "Incident Triage",
    icon: ShieldAlert,
  },
  { id: "drost.blue.detection-audit", label: "Detection Audit", icon: Server },
] as const;

const TIME_RANGE_SHORT = ["15m", "1h", "24h"] as const;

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
  mode = "Coding",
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

function shortAutonomyLabel(mode: PermissionModeId) {
  if (mode === "bypassPermissions") return "Full autonomy";
  if (mode === "acceptEdits") return "Auto-edits";
  return "Supervised";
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
  const selectedProfile =
    disciplineProfiles.find((p) => p.id === draft.profileId) ??
    disciplineProfiles[0];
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

  const [picked, setPicked] = useState<{
    scope?: SessionDefaults;
    selection: SelectedModel;
    access: string;
  } | null>(null);
  const [preview, setPreview] = useState<EvidenceSnapshot | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const [browsingFolder, setBrowsingFolder] = useState(false);
  const [addingSsh, setAddingSsh] = useState(false);
  const [openPopover, setOpenPopover] = useState<
    "machine" | "folder" | "autonomy" | "options" | null
  >(null);
  const [creatingProj, setCreatingProj] = useState(false);
  const [newProjName, setNewProjName] = useState("");

  const filePickerRef = useRef<HTMLInputElement>(null);
  const composerInputRef = useRef<HTMLTextAreaElement>(null);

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
    setOpenPopover(null);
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
          ? "The selected model is unavailable. Choose a replacement in the model selector."
          : !external && effectiveChoice?.requiresConsent && !consent
            ? "Select this model in the model picker to confirm access, or choose another model."
            : "";

  useEffect(() => {
    let cancelled = false;
    if (!blue || draft.sourceType === "splunk") {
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
  const loginOptions = connectors.loginProfiles.length
    ? connectors.loginProfiles.map((l) => l.label)
    : ["Unauthenticated", "Authenticated User", "Read-only Auditor"];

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

  const handlePrefillPrompt = () => {
    if (draft.mode === "Red") {
      const t = draft.target.trim() || "the declared target";
      const prompt =
        draft.subject === "Network"
          ? `Assess external and internal network exposure for ${t}. Cite concrete evidence records with [E1#NNN] and map exposed attack surfaces, segmentation gaps, and hardening priorities.`
          : draft.subject === "Appliance"
            ? `Review edge and security appliance posture for ${t} (${draft.loginLabel}). Cite concrete records with [E1#NNN] and evaluate management-plane exposure, configuration weaknesses, and patch priorities.`
            : `Assess web application security posture for ${t} (${draft.loginLabel} scope). Cite every observation with [E1#NNN] and deliver prioritized findings and verification steps.`;
      onChange({ question: prompt });
    } else if (draft.mode === "Blue") {
      const win = TIME_RANGE_SHORT[draft.rangeIndex] || "15m";
      const prompt =
        selectedProfile?.id === "drost.blue.incident-triage"
          ? `Perform incident triage on frozen snapshot E1 (${win} window). Reconstruct the chronological timeline with [E1#NNN] citations, identify affected principals and source IPs, and recommend containment actions.`
          : selectedProfile?.id === "drost.blue.detection-audit"
            ? `Audit detection coverage against frozen snapshot E1 (${win} window). Cite telemetry records with [E1#NNN], highlight blind spots or false-positive drivers, and propose high-signal detection rules.`
            : `Investigate frozen snapshot E1 (${win} window). Cite records using [E1#NNN], separate benign baseline activity from anomalies, and summarize key findings.`;
      onChange({ question: prompt });
    }
    composerInputRef.current?.focus();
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
        question: draft.question.trim(),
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

  const activeProject = projects.find((p) => p.id === draft.projectId);
  const codingFolderName = draft.workspacePath
    .trim()
    .replace(/[/\\]+$/, "")
    .split(/[/\\]/)
    .pop();
  const heroTargetName = activeProject?.name || codingFolderName || "";

  const folderDisplayLabel = activeFolderValue
    ? activeFolderValue.replace(/[/\\]+$/, "").split(/[/\\]/).pop() ||
      activeFolderValue
    : coding
      ? isRemoteMachine
        ? "Select VM folder"
        : "Select local folder"
      : isRemoteMachine
        ? selectedMachine.defaultWorkspacePath || "~"
        : "No tool folder";

  return (
    <div className="setup hero-setup">
      <h1 className="sr-only">New session</h1>

      {canCancel && (
        <div className="hero-cancel-row">
          <button type="button" className="hero-subtle-btn" onClick={onCancel}>
            Cancel
          </button>
        </div>
      )}

      {/* Centered 3-pill discipline switcher matching T3-style Drost Studio */}
      <div
        className="hero-discipline-tabs"
        role="group"
        aria-label="Session discipline"
      >
        <button
          type="button"
          data-mode="Red"
          aria-label="Red Agent"
          aria-pressed={draft.mode === "Red"}
          onClick={() => {
            if (draft.mode !== "Red")
              applySessionChoices(draft.projectId, "Red");
          }}
        >
          <DrostRedMark size={14} />
          <span>Red Agent</span>
        </button>
        <button
          type="button"
          data-mode="Blue"
          aria-label="Blue Agent"
          aria-pressed={draft.mode === "Blue"}
          onClick={() => {
            if (draft.mode !== "Blue")
              applySessionChoices(draft.projectId, "Blue");
          }}
        >
          <DrostBlueMark size={14} />
          <span>Blue Agent</span>
        </button>
        <button
          type="button"
          data-mode="Coding"
          aria-label="Coding Agent"
          aria-pressed={draft.mode === "Coding"}
          onClick={() => {
            if (draft.mode !== "Coding")
              applySessionChoices(draft.projectId, "Coding");
          }}
        >
          <DrostCodingMark size={14} />
          <span>Coding Agent</span>
        </button>
      </div>

      {/* Mode-specific center hero surface */}
      {coding ? (
        <div className="hero-coding-head">
          <h2 className="hero-headline">
            {heroTargetName ? (
              <>
                What should we build in <strong>{heroTargetName}</strong>?
              </>
            ) : (
              "What should we build?"
            )}
          </h2>
          <button
            type="button"
            className="hero-subproject"
            onClick={() =>
              setOpenPopover(openPopover === "options" ? null : "options")
            }
          >
            {activeProject
              ? `Project: ${activeProject.name}`
              : "or start without a project"}
          </button>
          <div className="hero-coding-sub">
            <span>
              Drost Agent Core workspace mode · Read, Glob, Grep, Edit, Write,
              Bash, diffs &amp; terminal
            </span>
            {isRemoteMachine ? (
              <button
                type="button"
                className="hero-folder-cta"
                onClick={() => setBrowsingFolder(true)}
              >
                <FolderSearch size={13} className="teal" />
                Browse VM…
              </button>
            ) : (
              <>
                <button
                  type="button"
                  className="hero-folder-cta"
                  onClick={() => void handleBrowseFolder()}
                >
                  <FolderOpen size={13} className="teal" />
                  Choose folder…
                </button>
                <button
                  type="button"
                  className="hero-folder-cta"
                  aria-label="Interactive directory tree"
                  title="Interactive directory tree"
                  onClick={() => setBrowsingFolder(true)}
                >
                  <FolderSearch size={13} className="teal" />
                </button>
              </>
            )}
          </div>
        </div>
      ) : draft.mode === "Red" ? (
        <div className="hero-scope-card red-card">
          <div className="hero-segmented" role="group" aria-label="Asset type">
            {SUBJECTS.map((k) => {
              const Icon = SUBJECT_ICONS[k];
              return (
                <button
                  key={k}
                  type="button"
                  aria-pressed={draft.subject === k}
                  onClick={() => switchSubject(k)}
                >
                  <Icon size={13.5} className="red-icon" />
                  <span>{k}</span>
                </button>
              );
            })}
          </div>

          <div className="hero-red-grid">
            <label className="hero-field">
              <span>
                {draft.subject === "Web App"
                  ? "Target URL"
                  : "Target asset / CIDR"}
              </span>
              <input
                type="text"
                list="saved-red-targets"
                aria-label={
                  draft.subject === "Web App" ? "Target URL" : "Target asset"
                }
                className="code"
                value={draft.target}
                onChange={(e) => onChange({ target: e.target.value })}
                placeholder={
                  draft.subject === "Web App"
                    ? "https://app.acme.internal"
                    : draft.subject === "Network"
                      ? "10.0.0.0/24"
                      : "fw-edge-01.acme.internal"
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

            <label className="hero-field">
              <span>Login profile</span>
              <select
                aria-label="Login profile"
                value={
                  loginOptions.includes(draft.loginLabel)
                    ? draft.loginLabel
                    : loginOptions[0]
                }
                onChange={(e) => onChange({ loginLabel: e.target.value })}
              >
                {loginOptions.map((opt) => (
                  <option key={opt} value={opt}>
                    {opt}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <textarea
            rows={2}
            aria-label="Scope notes"
            className="hero-notes code"
            value={draft.notes}
            onChange={(e) => onChange({ notes: e.target.value })}
            placeholder="Optional scope observations, HTTP headers, open port banners, or configuration excerpts to freeze into E1..."
          />

          <div className="hero-card-foot">
            <div className="hero-checks">
              {draft.subject === "Web App" && (
                <>
                  <label className="hero-check">
                    <input
                      type="checkbox"
                      aria-label="Include subdomains"
                      checked={draft.includeSubdomains}
                      onChange={(e) =>
                        onChange({ includeSubdomains: e.target.checked })
                      }
                    />
                    <span>Include subdomains</span>
                  </label>
                  <label className="hero-check">
                    <input
                      type="checkbox"
                      aria-label="Probe HTTP security headers"
                      checked={draft.probeHttp}
                      onChange={(e) =>
                        onChange({ probeHttp: e.target.checked })
                      }
                    />
                    <span>HTTP header snapshot (E1)</span>
                  </label>
                </>
              )}
            </div>

            <button
              type="button"
              className="hero-prefill red"
              onClick={handlePrefillPrompt}
            >
              <FileText size={12} />
              Prefill assessment prompt
            </button>
          </div>
        </div>
      ) : (
        <div className="hero-scope-card blue-card">
          <div
            className="hero-segmented"
            role="group"
            aria-label="Blue investigation profile"
          >
            {BLUE_PROFILES.map((bp) => {
              const Icon = bp.icon;
              const active = selectedProfile?.id === bp.id;
              return (
                <button
                  key={bp.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => onChange({ profileId: bp.id })}
                >
                  <Icon size={13.5} className="teal" />
                  <span>{bp.label}</span>
                </button>
              );
            })}
          </div>

          <div className="hero-blue-controls">
            <div className="hero-source-pills">
              <button
                type="button"
                aria-pressed={
                  draft.sourceType === "sample_stream" && draft.streamIndex === 0
                }
                onClick={() =>
                  onChange({ sourceType: "sample_stream", streamIndex: 0 })
                }
              >
                Auth Stream
              </button>
              <button
                type="button"
                aria-pressed={
                  draft.sourceType === "sample_stream" && draft.streamIndex === 1
                }
                onClick={() =>
                  onChange({ sourceType: "sample_stream", streamIndex: 1 })
                }
              >
                Gateway Stream
              </button>
              <button
                type="button"
                aria-pressed={draft.sourceType === "log_import"}
                onClick={() => onChange({ sourceType: "log_import" })}
              >
                Paste JSONL / Logs
              </button>
              {(connectors.splunk?.configured ||
                draft.sourceType === "splunk") && (
                <button
                  type="button"
                  aria-pressed={draft.sourceType === "splunk"}
                  onClick={() => onChange({ sourceType: "splunk" })}
                >
                  Splunk
                </button>
              )}
            </div>

            <div className="hero-range-pills" role="group" aria-label="Time range">
              {TIME_RANGE_SHORT.map((rng, idx) => (
                <button
                  key={rng}
                  type="button"
                  className="code"
                  aria-pressed={draft.rangeIndex === idx}
                  onClick={() => onChange({ rangeIndex: idx })}
                >
                  {rng}
                </button>
              ))}
            </div>
          </div>

          {draft.sourceType === "log_import" ? (
            <textarea
              rows={3}
              aria-label="Raw event logs"
              className="hero-notes code"
              value={draft.rawText}
              onChange={(e) => onChange({ rawText: e.target.value })}
              placeholder="Paste JSONL, CloudTrail, Zeek, CSV, or syslog lines to freeze into E1..."
            />
          ) : draft.sourceType === "splunk" ? (
            <input
              type="text"
              aria-label="SPL query"
              className="hero-splunk-input code"
              value={draft.query}
              onChange={(e) => onChange({ query: e.target.value })}
              placeholder="index=auth sourcetype=sso_portal"
            />
          ) : (
            <div className="hero-e1-bar">
              <div className="hero-e1-meta">
                <strong>
                  Frozen E1 snapshot ·{" "}
                  {draft.streamIndex === 0
                    ? "Authentication & token anomaly burst"
                    : "Edge gateway & policy enforcement trace"}
                </strong>
                <span>
                  {preview
                    ? `${preview.total} immutable records (${preview.normal} ${preview.labels[0].toLowerCase()}, ${preview.exceptions} ${preview.labels[1].toLowerCase()}) · [E1#001..${String(preview.total).padStart(3, "0")}]`
                    : "Immutable evidence records mounted into E1 ([E1#NNN])"}
                </span>
              </div>
              <div className="hero-sparkline" aria-hidden="true">
                <i style={{ height: "10px" }} />
                <i style={{ height: "15px" }} />
                <i style={{ height: "8px" }} />
                <i className="hot" style={{ height: "20px" }} />
                <i className="hot" style={{ height: "16px" }} />
                <i style={{ height: "11px" }} />
              </div>
            </div>
          )}

          <div className="hero-card-foot">
            <span className="hero-card-caption">
              Isolated Blue investigation workspace · Read-only frozen E1
              evidence{" "}
              {draft.sourceType === "log_import" && (
                <button
                  type="button"
                  className="hero-inline-link"
                  onClick={() => filePickerRef.current?.click()}
                >
                  <Paperclip size={12} /> Attach log files
                </button>
              )}
            </span>
            <button
              type="button"
              className="hero-prefill blue"
              onClick={handlePrefillPrompt}
            >
              <FileText size={12} />
              Prefill investigation prompt
            </button>
          </div>
        </div>
      )}

      {/* Hidden evidence/context file input */}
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
            const next = await readSafeTextAttachments(draft.files, incoming);
            onChange({ files: next });
          } catch (err) {
            setError(describeError(err));
          }
        }}
      />

      {/* Centered Hero Chat Composer Box (matching Images 5, 6, 7) */}
      <div className="hero-composer fields">
        {draft.files.length > 0 && (
          <div className="setup-files hero-files">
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

        <textarea
          ref={composerInputRef}
          rows={2}
          aria-label="Initial investigation question"
          value={draft.question}
          onChange={(e) => onChange({ question: e.target.value })}
          onKeyDown={(e) => {
            if (
              e.key === "Enter" &&
              !e.shiftKey &&
              !e.nativeEvent.isComposing
            ) {
              e.preventDefault();
              void handleStart();
            }
          }}
          placeholder="Ask anything. @ files, $ skills, / commands"
        />

        <div
          className="hero-composer-bar"
          onKeyDown={(event) => {
            if (
              event.key === "Escape" &&
              event.currentTarget.querySelector(".mp-popover")
            ) {
              event.preventDefault();
            }
          }}
        >
          <button
            type="button"
            className="icon hero-attach-btn"
            aria-label="Attach files"
            title="Attach evidence or context files"
            onClick={() => filePickerRef.current?.click()}
          >
            <Paperclip size={15} />
          </button>

          <div className="grow" />

          {external ? (
            <span className="hero-ext-label">Managed by {runtime.name}</span>
          ) : (
            <ModelPicker
              key={`${draft.projectId}:${draft.mode}:${draft.runtimeId}`}
              upward
              compact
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

          <button
            type="button"
            className="hero-send-btn"
            aria-label="Start session"
            title="Start session"
            disabled={
              submitting || !!blocked || (coding && !draft.workspacePath.trim())
            }
            onClick={() => void handleStart()}
          >
            <ArrowUp size={15} />
            <span className="sr-only">Start session</span>
          </button>
        </div>
      </div>

      {/* Quiet Context & Execution Strip Underneath Hero Composer */}
      <div className="hero-context-strip">
        <div className="hero-ctx-left">
          {/* Machine Switcher Pill */}
          <div className="hero-pop-anchor">
            <button
              type="button"
              className={`hero-ctx-pill ${isRemoteMachine ? "lit" : ""}`}
              onClick={() =>
                setOpenPopover(openPopover === "machine" ? null : "machine")
              }
              title="Select local or remote OpenSSH execution machine"
            >
              {isRemoteMachine ? (
                <Server size={12.5} className="teal" />
              ) : (
                <Laptop size={12.5} />
              )}
              <span className="truncate">{selectedMachine.label}</span>
              {isRemoteMachine &&
                !external &&
                effectiveChoice &&
                effectiveChoice.source !== "offline" && (
                  <span className="relay-pill hero-relay-tag">
                    <Lock size={10} /> Zero-Secret Relay
                  </span>
                )}
              <ChevronDown size={11} />
            </button>

            {openPopover === "machine" && (
              <div className="hero-popover">
                <div className="hero-pop-title">Execution host</div>
                {allMachines.map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    className={`hero-pop-item machine-pill ${m.id === selectedMachine.id ? "active" : ""}`}
                    onClick={() => selectMachine(m)}
                  >
                    <i className={`machine-dot ${m.status}`} />
                    <span className="grow truncate">{m.label}</span>
                    {m.kind === "ssh" && m.platform && (
                      <small className="code">{m.platform}</small>
                    )}
                    {m.id === selectedMachine.id && (
                      <Check size={13} className="teal" />
                    )}
                  </button>
                ))}
                <div className="hero-pop-sep" />
                <button
                  type="button"
                  className="hero-pop-item teal"
                  onClick={() => {
                    setOpenPopover(null);
                    setAddingSsh(true);
                  }}
                >
                  <Plus size={13} />
                  <span>Connect SSH VM…</span>
                </button>
                <button
                  type="button"
                  className="hero-pop-item muted"
                  onClick={() => {
                    setOpenPopover(null);
                    onOpenSettings("machines");
                  }}
                >
                  <Server size={13} />
                  <span>Manage SSH machines…</span>
                </button>
              </div>
            )}
          </div>

          {/* Working Folder Pill (inline editable path input for Coding, click-to-browse pill for Red/Blue) */}
          {coding ? (
            <label
              className="hero-ctx-pill hero-folder-input-pill"
              title={draft.workspacePath || "Workspace folder path"}
            >
              <Folder size={12.5} />
              <input
                type="text"
                list={isRemoteMachine ? undefined : "recent-workspaces-list"}
                aria-label={
                  isRemoteMachine ? "Remote VM folder" : "Local folder"
                }
                className="code"
                value={draft.workspacePath}
                onChange={(e) => onChange({ workspacePath: e.target.value })}
                placeholder={
                  isRemoteMachine ? "Select VM folder" : "Select local folder"
                }
              />
              {!isRemoteMachine && (
                <datalist id="recent-workspaces-list">
                  {(connectors.recentWorkspaces || []).map((w) => (
                    <option key={w} value={w} />
                  ))}
                </datalist>
              )}
            </label>
          ) : (
            <button
              type="button"
              className="hero-ctx-pill"
              onClick={() => setBrowsingFolder(true)}
              title={
                activeFolderValue ||
                "Select working folder on execution machine"
              }
            >
              <Folder size={12.5} />
              <span className="truncate">{folderDisplayLabel}</span>
            </button>
          )}

          {isRemoteMachine && !coding && (
            <button
              type="button"
              className="hero-ctx-pill teal"
              onClick={() => setBrowsingFolder(true)}
            >
              <FolderSearch size={12} />
              <span>Browse VM…</span>
            </button>
          )}
        </div>

        <div className="hero-ctx-right">
          {/* Session Options (Title, Project, Profile, Runtime) */}
          <div className="hero-pop-anchor">
            <button
              type="button"
              className="hero-ctx-pill"
              aria-label="Session options"
              onClick={() =>
                setOpenPopover(openPopover === "options" ? null : "options")
              }
            >
              <SlidersHorizontal size={12} />
              <span>{draft.title.trim() || "Options"}</span>
            </button>

            {openPopover === "options" && (
              <div className="hero-popover right wide">
                <label className="hero-opt-field">
                  <span>Session title</span>
                  <input
                    type="text"
                    aria-label="Session title"
                    value={draft.title}
                    onChange={(e) => onChange({ title: e.target.value })}
                    placeholder="Generated automatically if blank"
                  />
                </label>

                <div className="hero-opt-field">
                  <span>Project</span>
                  {creatingProj ? (
                    <form
                      className="hero-inline-proj"
                      onSubmit={async (e) => {
                        e.preventDefault();
                        if (!newProjName.trim()) {
                          setCreatingProj(false);
                          return;
                        }
                        const created = await onCreateProject(
                          newProjName.trim(),
                        );
                        applySessionChoices(created.id, draft.mode);
                        setNewProjName("");
                        setCreatingProj(false);
                      }}
                    >
                      <input
                        autoFocus
                        type="text"
                        aria-label="New project name"
                        value={newProjName}
                        onChange={(e) => setNewProjName(e.target.value)}
                        placeholder="Project name"
                      />
                      <button type="submit" className="teal">
                        Add
                      </button>
                    </form>
                  ) : (
                    <div className="hero-inline-proj">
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
                      <button
                        type="button"
                        aria-label="Create project"
                        onClick={() => setCreatingProj(true)}
                      >
                        <Plus size={13} />
                      </button>
                    </div>
                  )}
                </div>

                <label className="hero-opt-field">
                  <span>Agent profile</span>
                  <select
                    aria-label="Agent profile"
                    value={selectedProfile?.id || ""}
                    onChange={(e) => onChange({ profileId: e.target.value })}
                  >
                    {disciplineProfiles.map((p) => (
                      <option key={`${p.id}@${p.version}`} value={p.id}>
                        {p.display.label} (v{p.version})
                      </option>
                    ))}
                  </select>
                </label>

                <label className="hero-opt-field">
                  <span>Runtime</span>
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
                        </option>
                      );
                    })}
                  </select>
                </label>
              </div>
            )}
          </div>

          {/* Universal Tool Autonomy Pill / Select */}
          <label className="hero-autonomy-pill">
            {draft.permissionMode === "bypassPermissions" ? (
              <Zap size={12} className="red-icon" />
            ) : (
              <Lock size={12} />
            )}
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
                <option value="external">External permissions</option>
              )}
              <option value="default">Supervised</option>
              <option value="acceptEdits">Auto-accept edits</option>
              <option value="bypassPermissions">Full autonomy</option>
            </select>
            <span className="hero-autonomy-display">
              {runtime?.bundled
                ? shortAutonomyLabel(draft.permissionMode)
                : "External"}
            </span>
          </label>
        </div>
      </div>

      {/* Also expose quick Connect SSH VM button directly when user wants 1-click access */}
      {allMachines.length === 1 && (
        <div className="hero-ssh-hint">
          <button
            type="button"
            className="hero-subtle-btn"
            onClick={() => setAddingSsh(true)}
          >
            <Server size={12} /> Connect SSH VM…
          </button>
        </div>
      )}

      {(blocked || error) && (
        <div role="alert" className="code-error hero-error">
          {blocked || error}
        </div>
      )}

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
