import { useEffect, useRef, useState } from "react";
import {
  ArrowUp,
  Check,
  ChevronDown,
  Cpu,
  Crosshair,
  Eye,
  EyeOff,
  FileCode2,
  Folder,
  FolderOpen,
  FolderSearch,
  Globe,
  KeyRound,
  Laptop,
  Lock,
  Network,
  Paperclip,
  Plus,
  Server,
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
  type ExecutionMachine,
  type MachinesSnapshot,
  type Mode,
  type PermissionModeId,
  type PortableProfile,
  type Project,
  type ProvidersSnapshot,
  type RedAuthConfig,
  type RedAuthMode,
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
const ALPHA_RED_SUBJECTS = new Set<RedSubject>(["Network", "Appliance"]);

const RED_AUTH_OPTIONS: { value: RedAuthMode; label: string }[] = [
  { value: "none", label: "Unauthenticated" },
  { value: "credentials", label: "Username & Password" },
  { value: "bearer", label: "Bearer / API Token" },
  { value: "jwt", label: "JWT / JSON Token" },
  { value: "cookies", label: "Session Cookies" },
  { value: "headers", label: "Custom Headers / Auth File" },
];

export function makeDefaultRedAuth(
  initial?: Partial<RedAuthConfig>,
): RedAuthConfig {
  return {
    mode: initial?.mode || "none",
    username: initial?.username || "",
    password: initial?.password || "",
    loginUrl: initial?.loginUrl || "",
    headerName: initial?.headerName || "Authorization",
    prefix: initial?.prefix ?? "Bearer",
    token: initial?.token || "",
    cookieHeader: initial?.cookieHeader || "",
    rawHeaders: initial?.rawHeaders || "",
    filePath: initial?.filePath || "",
    notes: initial?.notes || "",
    files: initial?.files || [],
  };
}

function previewEngagementSlug(rawTarget: string): string {
  const clean = rawTarget.trim();
  if (!clean) return "<target-slug>-<id>";
  const withoutScheme = clean.replace(/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//, "");
  const hostPart = withoutScheme.split("/")[0] || "";
  const slug = hostPart
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 32);
  return slug ? `${slug}-<id>` : "<target-slug>-<id>";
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
  redAuth: RedAuthConfig;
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
    permissionMode: mode === "Red" ? "bypassPermissions" : "default",
    target,
    loginLabel: firstLogin,
    redAuth: makeDefaultRedAuth(),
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
  const red = draft.mode === "Red";
  const blue = draft.mode === "Blue";
  const coding = draft.mode === "Coding";
  const redAuth = draft.redAuth || makeDefaultRedAuth();
  const isRedAlphaSubject = red && ALPHA_RED_SUBJECTS.has(draft.subject);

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
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const [showSecret, setShowSecret] = useState(false);
  const [browsingFolder, setBrowsingFolder] = useState(false);
  const [addingSsh, setAddingSsh] = useState(false);
  const [openPopover, setOpenPopover] = useState<
    "machine" | "folder" | "autonomy" | "options" | null
  >(null);
  const [creatingProj, setCreatingProj] = useState(false);
  const [newProjName, setNewProjName] = useState("");

  const filePickerRef = useRef<HTMLInputElement>(null);
  const redAuthFileRef = useRef<HTMLInputElement>(null);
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
        fieldWorkspacePath: "",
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
  const blocked = blue
    ? ""
    : !selectedProfile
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

  const subjectTargets = connectors.savedTargets.filter(
    (t) => t.subject === draft.subject,
  );

  const patchRedAuth = (patch: Partial<RedAuthConfig>) => {
    setError("");
    const next = { ...redAuth, ...patch };
    const optLabel =
      RED_AUTH_OPTIONS.find((o) => o.value === next.mode)?.label ||
      "Unauthenticated";
    onChange({
      redAuth: next,
      loginLabel: optLabel,
    });
  };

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
    onChange({
      ...next,
      ...resetScope,
      permissionMode: mode === "Red" ? "bypassPermissions" : "default",
    });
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
    setError("");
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
      target: nextSubject === "Web App" ? draft.target || preset : preset,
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
    if (submitting || !selectedProfile || blocked || blue || isRedAlphaSubject)
      return;
    if (red && !draft.target.trim()) {
      setError("Enter a Target URL to start the engagement.");
      return;
    }
    const effectiveWorkspacePath = coding ? draft.workspacePath.trim() : "";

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
        subject: coding ? "Workspace" : draft.subject,
        machineId: selectedMachine.id,
        workspacePath: effectiveWorkspacePath,
        permissionMode: runtime?.bundled ? draft.permissionMode : "default",
        target: draft.target.trim(),
        loginLabel: draft.loginLabel,
        ...(red ? { redAuth } : {}),
        includeSubdomains: false,
        probeHttp: false,
        notes: draft.notes,
        sourceType: isRemoteMachine ? "remote_workspace" : "local_workspace",
        streamIndex: draft.streamIndex,
        rangeIndex: draft.rangeIndex,
        query: draft.query,
        rawText: draft.rawText,
        files: coding ? draft.files : [],
        title: draft.title,
        question: coding ? draft.question.trim() : "",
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

  const renderModelSelector = () =>
    external ? (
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
    );

  const activeProject = projects.find((p) => p.id === draft.projectId);
  const codingFolderName = draft.workspacePath
    .trim()
    .replace(/[/\\]+$/, "")
    .split(/[/\\]/)
    .pop();
  const heroTargetName = activeProject?.name || codingFolderName || "";

  const folderDisplayLabel = coding
    ? activeFolderValue
      ? activeFolderValue.replace(/[/\\]+$/, "").split(/[/\\]/).pop() ||
        activeFolderValue
      : isRemoteMachine
        ? "Select VM folder"
        : "Select local folder"
    : "~/.drost-studio/engagements";

  const engagementSandboxPreview = `~/.drost-studio/engagements/${previewEngagementSlug(draft.target)}`;

  return (
    <div className="setup hero-setup">
      <h1 className="sr-only">New session</h1>

      {/* Centered 3-pill discipline switcher */}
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
          <span className="alpha-pill">Alpha</span>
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
                What should we build in <span>{heroTargetName}</span>?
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
              Drost Core workspace mode · Read, Glob, Grep, Edit, Write,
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
              <button
                type="button"
                className="hero-folder-cta"
                onClick={() => void handleBrowseFolder()}
              >
                <FolderOpen size={13} className="teal" />
                {draft.workspacePath.trim()
                  ? "Switch local folder"
                  : "Choose folder…"}
              </button>
            )}
          </div>
        </div>
      ) : red ? (
        <div className="hero-scope-card red-card fields">
          <div className="hero-segmented" role="group" aria-label="Asset type">
            {SUBJECTS.map((k) => {
              const Icon = SUBJECT_ICONS[k];
              const isAlpha = ALPHA_RED_SUBJECTS.has(k);
              return (
                <button
                  key={k}
                  type="button"
                  aria-label={k}
                  aria-pressed={draft.subject === k}
                  onClick={() => switchSubject(k)}
                >
                  <Icon size={13.5} className="red-icon" />
                  <span>{k}</span>
                  {isAlpha && <span className="alpha-pill red">Alpha</span>}
                </button>
              );
            })}
          </div>

          {isRedAlphaSubject ? (
            <div className="hero-alpha-banner" role="region" aria-label={`${draft.subject} Alpha preview`}>
              <div className="hero-alpha-head">
                <span className="alpha-pill red">Alpha · Coming in 0.1.x</span>
                <strong>
                  {draft.subject === "Network"
                    ? "Autonomous Network & CIDR Engagements"
                    : "Autonomous Appliance & Edge Engagements"}
                </strong>
              </div>
              <p>
                {draft.subject === "Network"
                  ? "Multi-host CIDR enumeration, service exploitation, and lateral-movement workflows are in Alpha development and arriving right after Web App."
                  : "Edge gateway, VPN/firewall management-plane auditing, and firmware posture engagements are in Alpha development and arriving in an upcoming 0.1.x release."}
              </p>
              <div className="hero-alpha-actions">
                <button
                  type="button"
                  className="hero-prefill red"
                  onClick={() => switchSubject("Web App")}
                >
                  <Globe size={12.5} />
                  Switch to Web App Engagement
                </button>
              </div>
            </div>
          ) : (
            <>
              <div className="hero-red-grid">
                <label className="hero-field">
                  <span>Target URL</span>
                  <input
                    type="text"
                    list="saved-red-targets"
                    aria-label="Target URL"
                    className="code"
                    value={draft.target}
                    onChange={(e) => {
                      setError("");
                      onChange({ target: e.target.value });
                    }}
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
                    placeholder="https://app.acme.internal"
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
                    value={redAuth.mode}
                    onChange={(e) =>
                      patchRedAuth({ mode: e.target.value as RedAuthMode })
                    }
                  >
                    {RED_AUTH_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </label>
              </div>

              {redAuth.mode !== "none" && (
                <div
                  className="hero-auth-panel"
                  role="region"
                  aria-label="Authentication material"
                >
                  <div className="hero-auth-head">
                    <span className="hero-auth-kicker">
                      <KeyRound size={11.5} className="red-icon" />
                      <span>
                        {RED_AUTH_OPTIONS.find((o) => o.value === redAuth.mode)
                          ?.label || "Authentication"}
                      </span>
                    </span>
                    <button
                      type="button"
                      className="hero-inline-link"
                      onClick={() => redAuthFileRef.current?.click()}
                    >
                      <Paperclip size={11.5} />
                      Attach token / auth file…
                    </button>
                  </div>

                  {redAuth.mode === "credentials" && (
                    <div className="hero-auth-grid creds">
                      <label className="hero-field">
                        <span>Username / Email</span>
                        <input
                          type="text"
                          aria-label="Auth username"
                          className="code"
                          value={redAuth.username || ""}
                          onChange={(e) =>
                            patchRedAuth({ username: e.target.value })
                          }
                          placeholder="operator@acme.internal"
                        />
                      </label>
                      <label className="hero-field">
                        <span>Password</span>
                        <div className="hero-secret-wrap">
                          <input
                            type={showSecret ? "text" : "password"}
                            aria-label="Auth password"
                            className="code"
                            value={redAuth.password || ""}
                            onChange={(e) =>
                              patchRedAuth({ password: e.target.value })
                            }
                            placeholder="••••••••••••"
                          />
                          <button
                            type="button"
                            className="hero-secret-toggle"
                            aria-label={
                              showSecret ? "Hide password" : "Show password"
                            }
                            onClick={() => setShowSecret((v) => !v)}
                          >
                            {showSecret ? (
                              <EyeOff size={13} />
                            ) : (
                              <Eye size={13} />
                            )}
                          </button>
                        </div>
                      </label>
                      <label className="hero-field">
                        <span>Login URL (optional)</span>
                        <input
                          type="text"
                          aria-label="Login URL"
                          className="code"
                          value={redAuth.loginUrl || ""}
                          onChange={(e) =>
                            patchRedAuth({ loginUrl: e.target.value })
                          }
                          placeholder="/login or https://..."
                        />
                      </label>
                    </div>
                  )}

                  {redAuth.mode === "bearer" && (
                    <div className="hero-auth-stack">
                      <div className="hero-auth-grid bearer">
                        <label className="hero-field">
                          <span>Header name</span>
                          <input
                            type="text"
                            aria-label="Auth header name"
                            className="code"
                            value={redAuth.headerName ?? "Authorization"}
                            onChange={(e) =>
                              patchRedAuth({ headerName: e.target.value })
                            }
                            placeholder="Authorization"
                          />
                        </label>
                        <label className="hero-field">
                          <span>Scheme / Prefix</span>
                          <input
                            type="text"
                            aria-label="Auth token prefix"
                            className="code"
                            value={redAuth.prefix ?? "Bearer"}
                            onChange={(e) =>
                              patchRedAuth({ prefix: e.target.value })
                            }
                            placeholder="Bearer (or blank)"
                          />
                        </label>
                        <label className="hero-field">
                          <span>Token value</span>
                          <input
                            type={showSecret ? "text" : "password"}
                            aria-label="Auth token"
                            className="code"
                            value={redAuth.token || ""}
                            onChange={(e) =>
                              patchRedAuth({ token: e.target.value })
                            }
                            placeholder="sk_live_... or opaque API token"
                          />
                        </label>
                      </div>
                      <label className="hero-field">
                        <span>Or path to token file on execution host (optional)</span>
                        <input
                          type="text"
                          aria-label="Auth file path"
                          className="code"
                          value={redAuth.filePath || ""}
                          onChange={(e) =>
                            patchRedAuth({ filePath: e.target.value })
                          }
                          placeholder="~/tokens/api.token"
                        />
                      </label>
                    </div>
                  )}

                  {redAuth.mode === "jwt" && (
                    <div className="hero-auth-stack">
                      <label className="hero-field">
                        <span>JWT or JSON token payload</span>
                        <textarea
                          rows={2}
                          aria-label="JWT or JSON token"
                          className="hero-notes code"
                          value={redAuth.token || ""}
                          onChange={(e) =>
                            patchRedAuth({ token: e.target.value })
                          }
                          placeholder='eyJhbGciOiJIUzI1NiIs... or {"access_token": "...", "refresh_token": "..."}'
                        />
                      </label>
                      <div className="hero-auth-grid jwt-sub">
                        <label className="hero-field">
                          <span>Header</span>
                          <input
                            type="text"
                            aria-label="Auth header name"
                            className="code"
                            value={redAuth.headerName ?? "Authorization"}
                            onChange={(e) =>
                              patchRedAuth({ headerName: e.target.value })
                            }
                            placeholder="Authorization"
                          />
                        </label>
                        <label className="hero-field">
                          <span>Prefix</span>
                          <input
                            type="text"
                            aria-label="Auth token prefix"
                            className="code"
                            value={redAuth.prefix ?? "Bearer"}
                            onChange={(e) =>
                              patchRedAuth({ prefix: e.target.value })
                            }
                            placeholder="Bearer"
                          />
                        </label>
                        <label className="hero-field">
                          <span>Or path to JWT / JSON file (optional)</span>
                          <input
                            type="text"
                            aria-label="Auth file path"
                            className="code"
                            value={redAuth.filePath || ""}
                            onChange={(e) =>
                              patchRedAuth({ filePath: e.target.value })
                            }
                            placeholder="~/auth/jwt.json"
                          />
                        </label>
                      </div>
                    </div>
                  )}

                  {redAuth.mode === "cookies" && (
                    <div className="hero-auth-grid two-col">
                      <label className="hero-field">
                        <span>Cookie header string</span>
                        <input
                          type="text"
                          aria-label="Session cookies"
                          className="code"
                          value={redAuth.cookieHeader || ""}
                          onChange={(e) =>
                            patchRedAuth({ cookieHeader: e.target.value })
                          }
                          placeholder="sessionid=abc123; csrftoken=xyz789"
                        />
                      </label>
                      <label className="hero-field">
                        <span>Or path to cookies file (optional)</span>
                        <input
                          type="text"
                          aria-label="Auth file path"
                          className="code"
                          value={redAuth.filePath || ""}
                          onChange={(e) =>
                            patchRedAuth({ filePath: e.target.value })
                          }
                          placeholder="~/auth/cookies.txt"
                        />
                      </label>
                    </div>
                  )}

                  {redAuth.mode === "headers" && (
                    <div className="hero-auth-stack">
                      <label className="hero-field">
                        <span>Custom HTTP headers (Header: Value per line)</span>
                        <textarea
                          rows={2}
                          aria-label="Custom auth headers"
                          className="hero-notes code"
                          value={redAuth.rawHeaders || ""}
                          onChange={(e) =>
                            patchRedAuth({ rawHeaders: e.target.value })
                          }
                          placeholder={
                            "X-API-Key: ...\nX-Session-Token: ..."
                          }
                        />
                      </label>
                      <label className="hero-field">
                        <span>Or path to auth / headers file (optional)</span>
                        <input
                          type="text"
                          aria-label="Auth file path"
                          className="code"
                          value={redAuth.filePath || ""}
                          onChange={(e) =>
                            patchRedAuth({ filePath: e.target.value })
                          }
                          placeholder="~/auth/session-headers.txt"
                        />
                      </label>
                    </div>
                  )}

                  {Boolean(redAuth.files?.length) && (
                    <div className="setup-files hero-auth-files">
                      {(redAuth.files || []).map((f, idx) => (
                        <span key={idx} className="file-chip">
                          <FileCode2 size={13} />
                          <span className="truncate">./auth/{f.name}</span>
                          <button
                            type="button"
                            aria-label={`Remove ${f.name}`}
                            onClick={() =>
                              patchRedAuth({
                                files: (redAuth.files || []).filter(
                                  (_, j) => j !== idx,
                                ),
                              })
                            }
                          >
                            <X size={12} />
                          </button>
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              )}

              <textarea
                rows={2}
                aria-label="Scope notes"
                className="hero-notes code"
                value={draft.notes}
                onChange={(e) => onChange({ notes: e.target.value })}
                placeholder="Optional scope boundaries, target notes, rate limits, or specific focus areas…"
              />

              <div
                className="hero-card-foot red-engage-foot"
                onKeyDown={(event) => {
                  if (
                    event.key === "Escape" &&
                    event.currentTarget.querySelector(".mp-popover")
                  ) {
                    event.preventDefault();
                  }
                }}
              >
                <span
                  className="hero-sandbox-hint code truncate"
                  title={`Dedicated isolated engagement folder on ${selectedMachine.label}: ${engagementSandboxPreview}`}
                >
                  <Folder size={12} />
                  <span>{engagementSandboxPreview}</span>
                </span>

                <div className="hero-engage-actions">
                  {renderModelSelector()}
                  <button
                    type="button"
                    className="hero-start-engagement"
                    disabled={
                      submitting || !!blocked || !draft.target.trim()
                    }
                    onClick={() => void handleStart()}
                  >
                    <Crosshair size={13.5} />
                    <span>
                      {submitting ? "Starting…" : "Start Engagement"}
                    </span>
                  </button>
                </div>
              </div>
            </>
          )}
        </div>
      ) : (
        <div
          className="hero-scope-card blue-card alpha-card"
          role="region"
          aria-label="Blue Agent Alpha preview"
        >
          <div className="hero-alpha-banner blue">
            <div className="hero-alpha-head">
              <span className="alpha-pill teal">Alpha · Coming in 0.1.x</span>
              <strong>Blue Agent · Defensive Telemetry &amp; Detection</strong>
            </div>
            <p>
              Autonomous SIEM triage, structured log correlation, and detection
              engineering workflows are being rebuilt on top of our new
              first-party evidence architecture for an upcoming 0.1.x release.
            </p>
            <div className="hero-alpha-actions">
              <button
                type="button"
                className="hero-prefill red"
                onClick={() => applySessionChoices(draft.projectId, "Red")}
              >
                <DrostRedMark size={12.5} />
                Open Red Agent
              </button>
              <button
                type="button"
                className="hero-prefill blue"
                onClick={() => applySessionChoices(draft.projectId, "Coding")}
              >
                <DrostCodingMark size={12.5} />
                Open Coding Agent
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Hidden file inputs */}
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
      <input
        ref={redAuthFileRef}
        hidden
        multiple
        type="file"
        aria-label="Authentication files"
        onChange={async (e) => {
          const incoming = Array.from(e.currentTarget.files ?? []);
          e.currentTarget.value = "";
          if (!incoming.length) return;
          try {
            setError("");
            const next = await readSafeTextAttachments(
              redAuth.files || [],
              incoming,
            );
            patchRedAuth({ files: next });
          } catch (err) {
            setError(describeError(err));
          }
        }}
      />

      {/* Centered Hero Chat Composer Box — shown ONLY for Coding Agent */}
      {coding && (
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
              title="Attach context files"
              onClick={() => filePickerRef.current?.click()}
            >
              <Paperclip size={15} />
            </button>

            <div className="grow" />

            {renderModelSelector()}

            <button
              type="button"
              className="hero-send-btn"
              aria-label="Start session"
              title="Start session"
              disabled={
                submitting ||
                !!blocked ||
                (coding && !draft.workspacePath.trim())
              }
              onClick={() => void handleStart()}
            >
              <ArrowUp size={15} />
              <span className="sr-only">Start session</span>
            </button>
          </div>
        </div>
      )}

      {/* Quiet Context & Execution Strip Underneath Setup Card / Composer */}
      {!blue && (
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

            {/* Working Folder Pill */}
            {coding ? (
              <label
                className="hero-ctx-pill hero-folder-input-pill"
                title={draft.workspacePath || "Workspace folder path"}
              >
                <Folder size={12.5} />
                <span
                  className="hero-folder-display truncate"
                  aria-hidden="true"
                >
                  {folderDisplayLabel}
                </span>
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
              <span
                className="hero-ctx-pill hero-ctx-static code"
                title="Every Red engagement is isolated in its own fresh 0700 sandbox under ~/.drost-studio/engagements/"
              >
                <Folder size={12.5} />
                <span className="truncate">{folderDisplayLabel}</span>
              </span>
            )}

            {allMachines.length === 1 && (
              <button
                type="button"
                className="hero-ctx-pill"
                onClick={() => setAddingSsh(true)}
              >
                <Plus size={11.5} />
                <span>Connect SSH VM…</span>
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
                      placeholder={
                        red
                          ? "Generated from Target URL if blank"
                          : "Generated automatically if blank"
                      }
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
                        const nextRt = runtimes.find(
                          (rt) => rt.id === e.target.value,
                        );
                        onChange({
                          runtimeId: e.target.value,
                          permissionMode:
                            nextRt?.bundled && draft.mode === "Red"
                              ? "bypassPermissions"
                              : "default",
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
