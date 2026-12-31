export type Mode = "Red" | "Blue" | "Coding";
export type RedSubject = "Web App" | "Network" | "Appliance";
export type PermissionModeId = "default" | "acceptEdits" | "bypassPermissions";

export type RedAuthMode =
  | "none"
  | "credentials"
  | "bearer"
  | "jwt"
  | "cookies"
  | "headers";

export type RedAuthConfig = {
  mode: RedAuthMode;
  label?: string;
  username?: string;
  password?: string;
  loginUrl?: string;
  headerName?: string;
  prefix?: string;
  token?: string;
  cookieHeader?: string;
  rawHeaders?: string;
  filePath?: string;
  notes?: string;
  files?: SourceFile[];
};

export type StagedAuthFile = {
  name: string;
  relPath: string;
  bytes: number;
};

export type ToolCallRecord = {
  id: string;
  title: string;
  name: string;
  kind: string;
  status: "pending" | "in_progress" | "completed" | "failed" | string;
  locations?: string[];
  input?: unknown;
  output?: string | null;
};

export type PermissionOptionItem = {
  optionId: string;
  name: string;
  kind: string;
};

export type PendingPermissionRequest = {
  requestId: string;
  caseId: string;
  runId: string;
  toolCall: {
    id: string;
    title: string;
    name: string;
    kind: string;
    locations?: string[];
    input?: unknown;
  };
  options: PermissionOptionItem[];
};

export type Project = {
  id: string;
  name: string;
  created_at: string;
};

export type SourceFile = {
  name: string;
  text: string;
};

export type EvidenceRow = {
  ref: string;
  timestamp: string;
  actor: string;
  action: string;
  outcome: string;
  exception: boolean;
  summary: string;
};

export type EvidenceArtifact = {
  ref: string;
  name: string;
  bytes: number;
  sha256: string;
  preview?: string;
};

export type EvidenceSnapshot = {
  revision: number;
  capturedAt: string;
  digest: string;
  sourceType: string;
  sourceLabel: string;
  windowLabel: string;
  total: number;
  totalSupplied: number;
  truncated: boolean;
  normal: number;
  exceptions: number;
  labels: [string, string];
  bins: number[];
  coverageNote: string;
  isSample?: boolean;
  rows: EvidenceRow[];
  artifacts: EvidenceArtifact[];
};

export type PortableProfile = {
  spec: string;
  id: string;
  version: string;
  digest: string;
  builtin?: boolean;
  display: {
    group: Mode;
    subject?: string | null;
    label: string;
  };
  instructions: string;
  requires: string[];
  optional: string[];
  inputs?: Record<string, string>;
  output?: string;
  evaluations?: string[];
};

export type AcpRuntime = {
  id: string;
  name: string;
  protocol: string;
  bundled: boolean;
  available: boolean;
  referenceOnly?: boolean;
  source: string;
  executablePath: string | null;
  args: string[];
  capabilities: string[];
  useStudioProviders?: boolean;
  description: string;
};

export type Draft = { text: string; files: SourceFile[] };
export type QueueEntry = Draft & {
  id: string;
  model?: string;
  providerId?: string;
  revision: number;
};
export type ThreadFields = {
  familyId?: string;
  parentId?: string;
  archived?: boolean;
  unread?: boolean;
  snoozedUntil?: string | null;
  group?: string;
  order?: number;
  draftPresent?: boolean;
  queuedCount?: number;
  needsApproval?: boolean;
  lastStatus?: string;
  muted?: boolean;
};
export type UsageRow = {
  id: string;
  projectName: string;
  title: string;
  model: string;
  at: string;
  inputTokens?: number;
  outputTokens?: number;
};
// Untrusted ACP display text. Each update replaces the entire run-local list.
export type PlanEntry = {
  content: string;
  status: "pending" | "in_progress" | "completed";
  priority: "high" | "medium" | "low";
};

export type TurnSegment =
  | { id: string; kind: "thought"; text: string }
  | { id: string; kind: "text"; text: string }
  | { id: string; kind: "tool"; toolId: string };

export type LiveRunActivity = {
  kind: "thinking" | "streaming" | "tool";
  at: number;
};

export type CaseRun = {
  routeVersion?: string;
  continuity?: string;
  contextNote?: string;
  usage?: { inputTokens?: number; outputTokens?: number };
  sourceFiles?: SourceFile[];
  inherited?: boolean;
  machineId?: string;
  machineLabel?: string;
  zeroSecretRelay?: boolean;
  remotePlatform?: string;
  remoteCwd?: string;

  id: string;
  kind: "initial" | "second_opinion" | "handoff" | "refresh" | "followup";
  revision: number;
  snapshotDigest: string;
  profileId: string;
  profileVersion: string;
  profileDigest: string;
  runtimeId: string;
  runtimeName: string;
  runtimeBuild?: string;
  providerId: string;
  providerProfile: string;
  model: string;
  protocol: string;
  question: string;
  attachments: { name: string; bytes: number }[];
  handoffFromRunId: string | null;
  answer: string;
  thinking?: string;
  plan?: PlanEntry[];
  toolCalls?: ToolCallRecord[];
  segments?: TurnSegment[];
  status: "running" | "interrupted" | "completed" | "cancelled" | "failed";
  stopReason: string | null;
  error: string | null;
  verifiedRefs: string[];
  invalidRefs: string[];
  startedAt: string;
  completedAt: string | null;
};

export type Severity = "Critical" | "High" | "Medium" | "Low" | "Info";

export type CaseFinding = {
  id: string;
  runId: string;
  revision: number;
  snapshotDigest: string;
  profileId: string;
  profileDigest: string;
  runtimeName: string;
  model: string;
  severity: Severity;
  title: string;
  summary: string;
  citations: string[];
  acceptedAt: string;
};

export type AuditEntry = {
  at: string;
  action: string;
  detail: string;
};

export type CaseConfig = {
  mode: Mode;
  subject: RedSubject | "Events" | "Workspace";
  machineId?: string;
  machineLabel?: string;
  workspacePath?: string;
  workspaceTools?: boolean;
  target: string;
  targetOrigin?: string;
  redAuth?: RedAuthConfig;
  stagedAuthFiles?: StagedAuthFile[];
  loginLabel: string;
  includeSubdomains: boolean;
  notes: string;
  sourceType:
    | "sample_stream"
    | "log_import"
    | "splunk"
    | "local_workspace"
    | "remote_workspace";
  streamIndex: number;
  rangeIndex: number;
  query: string;
  rawText: string;
};

export type CaseSummary = ThreadFields & {
  id: string;
  projectId: string | null;
  projectName: string;
  title: string;
  mode: Mode;
  subject: string;
  sourceLabel: string;
  machineId?: string;
  machineLabel?: string;
  workspacePath?: string;
  profileId: string;
  profileLabel: string;
  profileVersion: string;
  runtimeId: string;
  providerId: string | null;
  model: string | null;
  permissionMode?: PermissionModeId;
  status: "Working" | "Active" | "Settled";
  running: boolean;
  runningStartedAt?: string | null;
  pinned: boolean;
  currentRevision: number;
  runCount: number;
  findingCount: number;
  createdAt: string;
  updatedAt: string;
};

export type CaseDetail = ThreadFields & {
  routeVersion?: string;
  draft?: Draft;
  queue?: QueueEntry[];
  queuePaused?: boolean;
  queueError?: string;
  contextStart?: number;
  capabilities?: Record<string, boolean>;
  readOnly?: boolean;
  id: string;
  projectId: string | null;
  projectName: string;
  title: string;
  mode: Mode;
  subject: string;
  permissionMode?: PermissionModeId;
  pendingPermissions?: PendingPermissionRequest[];
  config: CaseConfig;
  sourceLabel: string;
  profile: PortableProfile;
  defaultRuntimeId: string;
  defaultProviderId: string | null;
  defaultModel: string | null;
  status: "Active" | "Settled";
  pinned: boolean;
  currentRevision: number;
  question: string;
  revisions: EvidenceSnapshot[];
  runs: CaseRun[];
  findings: CaseFinding[];
  audit: AuditEntry[];
  createdAt: string;
  updatedAt: string;
};

export type CredentialBackend =
  "encrypted_vault" | "passphrase_vault" | "macos_keychain";

export type CredentialStatus = {
  schema_version: number;
  backend: CredentialBackend;
  state: "available" | "locked" | "not_created" | "unavailable";
  stored_count: number;
  keychain_available: boolean;
};

export type ProviderKind =
  "openai" | "anthropic" | "google" | "openai_compatible" | "local";

export type StudioProvider = {
  id: string;
  source: "studio";
  name: string;
  kind: "openai" | "anthropic" | "google" | "openai_compatible";
  api_mode: "responses" | "chat_completions" | "messages";
  protocol: string;
  model: string;
  models: string[];
  base_url: string | null;
  access: "https" | "local" | "private-http";
  no_auth: boolean;
  allow_private_http: boolean;
  managed_key: boolean;
  max_context_length: number | null;
  max_output_tokens: number | null;
  compaction_threshold_tokens: number | null;
  editable: boolean;
  selectable: boolean;
  requiresConsent: boolean;
  roles: string[];
};

export type TessProfile = {
  id: string;
  source: "tess";
  name: string;
  model: string;
  access:
    | "settings"
    | "local"
    | "private-http"
    | "codex"
    | "embedding"
    | "missing"
    | "invalid";
  protocol: string;
  default: boolean;
  selectable: boolean;
  requiresConsent: boolean;
};

export type ModelChoice = {
  routeVersion?: string;
  id: string;
  providerId: string;
  source: "studio" | "tess" | "offline";
  profile: string;
  kind: string;
  protocol: string;
  model: string;
  access: string;
  requiresConsent: boolean;
  default: boolean;
};

export type ProvidersSnapshot = {
  schema_version: number;
  studioProfiles: StudioProvider[];
  tessProfiles: TessProfile[];
  tessRevision: string;
  roles: {
    default: string | null;
    red: string | null;
    blue: string | null;
    coding?: string | null;
  };
  choices: ModelChoice[];
};

export type ConnectionCheck = {
  state: "available" | "unsupported" | "failed";
  code: string;
  models: string[];
};

export type ConnectorsConfig = {
  schema_version: number;
  splunk: {
    url: string;
    defaultIndex: string;
    configured: boolean;
  } | null;
  savedTargets: { subject: RedSubject; value: string; label: string }[];
  recentWorkspaces: string[];
  loginProfiles: { label: string; notes: string }[];
};

export type MultiArchRuntimeTarget = {
  arch: string;
  label: string;
  path: string;
  packaged: boolean;
  available: boolean;
  source: string;
  bytes: number;
  sha256: string;
};

export type BundledRuntimeStatus = {
  arch?: string;
  label?: string;
  path: string;
  packaged: boolean;
  available: boolean;
  source: string;
  bytes?: number;
  sha256?: string;
  targets?: MultiArchRuntimeTarget[];
};

export type ExecutionMachine = {
  id: string;
  kind: "local" | "ssh";
  label: string;
  host: string;
  user: string;
  port: number;
  identityFile: string;
  proxyJump: string;
  knownHostsPolicy: "accept-new" | "strict";
  userKnownHostsFile?: string;
  remoteRuntimePath: string;
  defaultWorkspacePath: string;
  hasPassword: boolean;
  status: "connected" | "untested" | "unreachable";
  platform: string | null;
  remoteHome: string;
  hostname?: string;
  runtimeProvisioned?: boolean;
  testedAt?: string | null;
  lastError?: string;
};

export type SshConfigHost = {
  alias: string;
  hostName: string;
  user: string;
  port: number;
  identityFile: string;
  proxyJump: string;
};

export type MachinesSnapshot = {
  machines: ExecutionMachine[];
  sshConfigHosts: SshConfigHost[];
};

export type DirectoryBrowseEntry = {
  name: string;
  path: string;
  isDir: boolean;
};

export type DirectoryBrowseResult = {
  machineId: string;
  path: string;
  parent: string | null;
  home: string;
  entries: DirectoryBrowseEntry[];
};

export type BootstrapPayload = {
  version: string;
  ui: {
    theme: "midnight" | "graphite";
    lastActiveCaseId: string | null;
  };
  runtime: BundledRuntimeStatus;
  machines: MachinesSnapshot;
  projects: Project[];
  cases: CaseSummary[];
  activeCase: CaseDetail | null;
  providers: ProvidersSnapshot;
  credentials: CredentialStatus;
  profiles: PortableProfile[];
  runtimes: AcpRuntime[];
  capabilities: string[];
  connectors: ConnectorsConfig;
  constants: {
    sampleStreams: string[];
    sampleRanges: string[];
    sampleRangesUtc: string[];
  };
};

export type StudioEvent =
  | { type: "draft_changed"; caseId: string; present: boolean }
  | { type: "navigate"; caseId: string }
  | { type: "failure"; caseId: string; message: string }
  | { type: "run_chunk"; caseId: string; runId: string; delta: string }
  | { type: "run_thought"; caseId: string; runId: string; delta: string }
  | { type: "run_plan"; caseId: string; runId: string; plan: PlanEntry[] }
  | {
      type: "run_tool_call";
      caseId: string;
      runId: string;
      toolCall: ToolCallRecord;
    }
  | {
      type: "permission_request";
      caseId: string;
      runId: string;
      request: PendingPermissionRequest;
    }
  | {
      type: "permission_resolved";
      caseId: string;
      runId: string;
      requestId: string;
      optionId: string | null;
    }
  | {
      type: "run_finished";
      caseId: string;
      runId: string;
      summary: CaseSummary;
      run?: CaseRun;
    }
  | { type: "case_updated"; caseId: string; summary: CaseSummary };

type IpcEnvelope<T> =
  | { ok: true; data: T }
  | { ok: false; error: { code: string; message: string } };

declare global {
  interface Window {
    studio: {
      workspace(op: string, ...args: unknown[]): Promise<IpcEnvelope<unknown>>;
      bootstrap(): Promise<IpcEnvelope<BootstrapPayload>>;
      updateUi(
        patch: Partial<BootstrapPayload["ui"]>,
      ): Promise<IpcEnvelope<BootstrapPayload["ui"]>>;
      pickDirectory(): Promise<
        IpcEnvelope<{ canceled: boolean; path: string | null }>
      >;
      createProject(name: string): Promise<IpcEnvelope<Project>>;
      renameProject(id: string, name: string): Promise<IpcEnvelope<Project[]>>;
      deleteProject(id: string): Promise<IpcEnvelope<Project[]>>;

      listCases(): Promise<IpcEnvelope<CaseSummary[]>>;
      getCase(caseId: string): Promise<IpcEnvelope<CaseDetail>>;
      previewEvidence(
        config: Partial<CaseConfig>,
        options?: Record<string, unknown>,
      ): Promise<IpcEnvelope<EvidenceSnapshot>>;
      createCase(
        input: Record<string, unknown>,
      ): Promise<IpcEnvelope<CaseDetail>>;
      startRun(
        caseId: string,
        options?: Record<string, unknown>,
      ): Promise<IpcEnvelope<CaseDetail>>;
      stopRun(
        caseId: string,
        runId?: string,
      ): Promise<IpcEnvelope<{ stopped: boolean }>>;
      setPermissionMode(
        caseId: string,
        modeId: PermissionModeId,
      ): Promise<IpcEnvelope<CaseDetail>>;
      respondPermission(
        caseId: string,
        requestId: string,
        optionId: string | null,
      ): Promise<IpcEnvelope<{ resolved: boolean }>>;
      refreshEvidence(
        caseId: string,
        options?: Record<string, unknown>,
      ): Promise<IpcEnvelope<CaseDetail>>;
      updateCase(
        caseId: string,
        patch: Record<string, unknown>,
      ): Promise<IpcEnvelope<CaseDetail>>;
      deleteCase(
        caseId: string,
      ): Promise<IpcEnvelope<{ deleted: boolean; cases: CaseSummary[] }>>;
      acceptFinding(
        caseId: string,
        payload: Record<string, unknown>,
      ): Promise<IpcEnvelope<CaseDetail>>;
      removeFinding(
        caseId: string,
        findingId: string,
      ): Promise<IpcEnvelope<CaseDetail>>;
      exportReport(caseId: string): Promise<IpcEnvelope<string>>;

      credentialsStatus(
        probe?: boolean,
      ): Promise<IpcEnvelope<CredentialStatus>>;
      selectCredentialBackend(
        backend: CredentialBackend,
      ): Promise<IpcEnvelope<CredentialStatus>>;
      createPassphrase(
        passphrase: string,
      ): Promise<IpcEnvelope<CredentialStatus>>;
      unlockCredentials(
        passphrase: string,
      ): Promise<IpcEnvelope<CredentialStatus>>;
      lockCredentials(): Promise<IpcEnvelope<CredentialStatus>>;

      listProviders(): Promise<IpcEnvelope<ProvidersSnapshot>>;
      probeProvider(payload: {
        kind: ProviderKind;
        base_url?: string | null;
        api_key?: string | null;
        no_auth?: boolean;
      }): Promise<IpcEnvelope<ConnectionCheck>>;
      addProvider(payload: {
        profile: string;
        kind: ProviderKind;
        api_mode?: string;
        model: string;
        detected_models?: string[];
        base_url?: string | null;
        api_key?: string | null;
        no_auth?: boolean;
        allow_private_http?: boolean;
        max_context_length?: number | string | null;
        max_output_tokens?: number | string | null;
        compaction_threshold_tokens?: number | string | null;
      }): Promise<IpcEnvelope<{ profile: string; providerId: string }>>;
      testProvider(name: string): Promise<IpcEnvelope<ConnectionCheck>>;
      updateProviderModel(
        name: string,
        model: string,
      ): Promise<IpcEnvelope<{ profile: string; model: string }>>;
      updateProviderLimits(
        name: string,
        limits: {
          max_context_length?: number | string | null;
          max_output_tokens?: number | string | null;
          compaction_threshold_tokens?: number | string | null;
        },
      ): Promise<
        IpcEnvelope<{
          profile: string;
          max_context_length: number | null;
          max_output_tokens: number | null;
          compaction_threshold_tokens: number | null;
        }>
      >;
      replaceProviderKey(
        name: string,
        apiKey: string,
      ): Promise<IpcEnvelope<{ profile: string }>>;
      removeProvider(name: string): Promise<IpcEnvelope<{ profile: string }>>;
      updateRoles(roles: {
        default: string | null;
        red: string | null;
        blue: string | null;
        coding?: string | null;
      }): Promise<IpcEnvelope<ProvidersSnapshot["roles"]>>;

      listProfiles(): Promise<
        IpcEnvelope<{
          profiles: PortableProfile[];
          runtimes: AcpRuntime[];
          capabilities: string[];
        }>
      >;
      addProfile(rawJson: string): Promise<IpcEnvelope<PortableProfile>>;
      removeProfile(
        id: string,
        version?: string,
      ): Promise<IpcEnvelope<{ removed: boolean }>>;
      addRuntime(
        payload: Record<string, unknown>,
      ): Promise<IpcEnvelope<AcpRuntime>>;
      removeRuntime(id: string): Promise<IpcEnvelope<{ removed: boolean }>>;
      selfTestRuntime(id?: string): Promise<
        IpcEnvelope<{
          ok: boolean;
          runtimeId: string;
          agentName: string;
          agentVersion: string;
          source: string;
          detail: string;
        }>
      >;

      listMachines(): Promise<IpcEnvelope<MachinesSnapshot>>;
      addMachine(
        payload: Record<string, unknown>,
      ): Promise<IpcEnvelope<ExecutionMachine>>;
      updateMachine(
        id: string,
        patch: Record<string, unknown>,
      ): Promise<IpcEnvelope<ExecutionMachine>>;
      removeMachine(id: string): Promise<IpcEnvelope<{ removed: boolean }>>;
      testMachine(
        id: string,
        options?: { provision?: boolean },
      ): Promise<IpcEnvelope<ExecutionMachine>>;
      provisionMachine(id: string): Promise<
        IpcEnvelope<{
          executablePath: string;
          platform: string;
          uploaded: boolean;
        }>
      >;
      browseDirectory(
        machineId: string,
        dirPath?: string,
      ): Promise<IpcEnvelope<DirectoryBrowseResult>>;
      createDirectory(
        machineId: string,
        parentPath: string,
        folderName: string,
      ): Promise<IpcEnvelope<{ path: string }>>;

      getConnectors(): Promise<IpcEnvelope<ConnectorsConfig>>;
      saveSplunk(payload: {
        url: string;
        defaultIndex?: string;
        token?: string;
      }): Promise<IpcEnvelope<ConnectorsConfig>>;
      removeSplunk(): Promise<IpcEnvelope<ConnectorsConfig>>;
      testSplunk(): Promise<IpcEnvelope<{ ok: boolean; status: number }>>;
      saveTarget(payload: {
        subject: RedSubject;
        value: string;
        label?: string;
      }): Promise<IpcEnvelope<ConnectorsConfig>>;
      removeTarget(
        subject: RedSubject,
        value: string,
      ): Promise<IpcEnvelope<ConnectorsConfig>>;
      saveLogin(payload: {
        label: string;
        notes?: string;
      }): Promise<IpcEnvelope<ConnectorsConfig>>;

      watch(fn: (event: StudioEvent) => void): () => void;
    };
  }
}

export class StudioApiError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

export const ERROR_MESSAGES: Record<string, string> = {
  credential_locked:
    "The credential vault is locked. Unlock it under Settings → Keys.",
  credential_not_created:
    "Create and unlock the passphrase vault under Settings → Keys first.",
  credential_exists: "A passphrase vault already exists; unlock it instead.",
  credential_invalid_secret: "Passphrase must be at least 12 characters.",
  credential_permission_denied:
    "Vault access refused or passphrase was incorrect.",
  credential_unavailable:
    "Selected credential store is unavailable in this session.",
  api_key_required: "Enter the API key.",
  profile_exists: "A provider profile with this name already exists.",
  profile_missing: "That provider profile no longer exists.",
  consent_required:
    "Explicit consent is required for this endpoint or local login.",
};

export const CHECK_MESSAGES: Record<string, string> = {
  models_listed: "Reachable: models listed.",
  authentication_denied: "The provider refused the API key (401/403).",
  rate_limited: "Rate limited; try again shortly.",
  manual_model_required:
    "Endpoint reachable, but does not list models — enter model ID manually.",
  unexpected_redirect:
    "The server redirected unexpectedly; check the endpoint URL.",
  invalid_provider_response: "Unexpected response from the server.",
  timeout: "Connection timed out.",
  connection_unavailable: "Could not connect to the server.",
};

export function describeError(err: unknown): string {
  if (err instanceof StudioApiError) {
    return err.message || ERROR_MESSAGES[err.code] || "Request failed.";
  }
  return err instanceof Error ? err.message : "Request failed.";
}

async function unwrap<T>(promise: Promise<IpcEnvelope<T>>): Promise<T> {
  const res = await promise;
  if (!res.ok) {
    throw new StudioApiError(res.error.code, res.error.message);
  }
  return res.data;
}

// The preload exposes one closed workspace dispatcher, not arbitrary IPC.
const workspace = <T>(op: string, ...args: unknown[]) =>
  unwrap(window.studio.workspace(op, ...args) as Promise<IpcEnvelope<T>>);
export const studio = {
  saveDraft: (id: string, text: string, files: SourceFile[]) =>
    workspace<void>("draft", id, text, files),
  markRead: (id: string) => workspace<void>("read", id),
  visit: (id: string | null) => workspace<CaseDetail | null>("visit", id),
  submit: (id: string, options: Record<string, unknown>) =>
    workspace<CaseDetail>("submit", id, {
      ...options,
      operationId: options.operationId ?? crypto.randomUUID(),
    }),
  queue: (id: string, op: string, itemId?: string, text?: string) =>
    workspace<CaseDetail>("queue", id, op, itemId, text),
  branch: (id: string, kind: string, runId?: string) =>
    workspace<CaseDetail>("branch", id, kind, runId),
  fresh: (id: string) => workspace<CaseDetail>("fresh", id),
  searchThreads: (q: string) =>
    workspace<{ id: string; runId?: string; snippet: string }[]>("search", q),
  usage: () => workspace<UsageRow[]>("usage"),
  review: (id: string, op: string, payload?: unknown) =>
    workspace<unknown>("review", id, op, payload),
  catalog: (id: string, op: string, payload?: unknown) =>
    workspace<unknown>("catalog", id, op, payload),
  files: (id: string, op: string, payload?: unknown) =>
    workspace<unknown>("files", id, op, payload),
  transfer: (action: string, id?: string) =>
    workspace<string>("transfer", action, id),
  notify: (id: string, sound: boolean) => workspace<void>("notify", id, sound),
  relocate: (id: string, folderPath?: string, machineId?: string) =>
    workspace<CaseDetail | null>("relocate", id, folderPath, machineId),

  bootstrap: () => unwrap(window.studio.bootstrap()),
  updateUi: (patch: Partial<BootstrapPayload["ui"]>) =>
    unwrap(window.studio.updateUi(patch)),
  pickDirectory: () => unwrap(window.studio.pickDirectory()),

  createProject: (name: string) => unwrap(window.studio.createProject(name)),
  renameProject: (id: string, name: string) =>
    unwrap(window.studio.renameProject(id, name)),
  deleteProject: (id: string) => unwrap(window.studio.deleteProject(id)),

  listCases: () => unwrap(window.studio.listCases()),
  getCase: (caseId: string) => unwrap(window.studio.getCase(caseId)),
  previewEvidence: (
    config: Partial<CaseConfig>,
    options?: Record<string, unknown>,
  ) => unwrap(window.studio.previewEvidence(config, options)),
  createCase: (input: Record<string, unknown>) =>
    unwrap(window.studio.createCase(input)),
  startRun: (caseId: string, options?: Record<string, unknown>) =>
    unwrap(window.studio.startRun(caseId, options)),
  stopRun: (caseId: string, runId?: string) =>
    unwrap(window.studio.stopRun(caseId, runId)),
  setPermissionMode: (caseId: string, modeId: PermissionModeId) =>
    unwrap(window.studio.setPermissionMode(caseId, modeId)),
  respondPermission: (
    caseId: string,
    requestId: string,
    optionId: string | null,
  ) => unwrap(window.studio.respondPermission(caseId, requestId, optionId)),
  refreshEvidence: (caseId: string, options?: Record<string, unknown>) =>
    unwrap(window.studio.refreshEvidence(caseId, options)),
  updateCase: (caseId: string, patch: Record<string, unknown>) =>
    unwrap(window.studio.updateCase(caseId, patch)),
  deleteCase: (caseId: string) => unwrap(window.studio.deleteCase(caseId)),
  acceptFinding: (caseId: string, payload: Record<string, unknown>) =>
    unwrap(window.studio.acceptFinding(caseId, payload)),
  removeFinding: (caseId: string, findingId: string) =>
    unwrap(window.studio.removeFinding(caseId, findingId)),
  exportReport: (caseId: string) => unwrap(window.studio.exportReport(caseId)),

  credentialsStatus: (probe = false) =>
    unwrap(window.studio.credentialsStatus(probe)),
  selectCredentialBackend: (backend: CredentialBackend) =>
    unwrap(window.studio.selectCredentialBackend(backend)),
  createPassphrase: (passphrase: string) =>
    unwrap(window.studio.createPassphrase(passphrase)),
  unlockCredentials: (passphrase: string) =>
    unwrap(window.studio.unlockCredentials(passphrase)),
  lockCredentials: () => unwrap(window.studio.lockCredentials()),

  listProviders: () => unwrap(window.studio.listProviders()),
  probeProvider: (payload: Parameters<typeof window.studio.probeProvider>[0]) =>
    unwrap(window.studio.probeProvider(payload)),
  addProvider: (payload: Parameters<typeof window.studio.addProvider>[0]) =>
    unwrap(window.studio.addProvider(payload)),
  testProvider: (name: string) => unwrap(window.studio.testProvider(name)),
  updateProviderModel: (name: string, model: string) =>
    unwrap(window.studio.updateProviderModel(name, model)),
  updateProviderLimits: (
    name: string,
    limits: Parameters<typeof window.studio.updateProviderLimits>[1],
  ) => unwrap(window.studio.updateProviderLimits(name, limits)),
  replaceProviderKey: (name: string, apiKey: string) =>
    unwrap(window.studio.replaceProviderKey(name, apiKey)),
  removeProvider: (name: string) => unwrap(window.studio.removeProvider(name)),
  updateRoles: (roles: {
    default: string | null;
    red: string | null;
    blue: string | null;
    coding?: string | null;
  }) => unwrap(window.studio.updateRoles(roles)),

  listProfiles: () => unwrap(window.studio.listProfiles()),
  addProfile: (rawJson: string) => unwrap(window.studio.addProfile(rawJson)),
  removeProfile: (id: string, version?: string) =>
    unwrap(window.studio.removeProfile(id, version)),
  addRuntime: (payload: Record<string, unknown>) =>
    unwrap(window.studio.addRuntime(payload)),
  removeRuntime: (id: string) => unwrap(window.studio.removeRuntime(id)),
  selfTestRuntime: (id?: string) => unwrap(window.studio.selfTestRuntime(id)),

  listMachines: () => unwrap(window.studio.listMachines()),
  addMachine: (payload: Record<string, unknown>) =>
    unwrap(window.studio.addMachine(payload)),
  updateMachine: (id: string, patch: Record<string, unknown>) =>
    unwrap(window.studio.updateMachine(id, patch)),
  removeMachine: (id: string) => unwrap(window.studio.removeMachine(id)),
  testMachine: (id: string, options?: { provision?: boolean }) =>
    unwrap(window.studio.testMachine(id, options)),
  provisionMachine: (id: string) => unwrap(window.studio.provisionMachine(id)),
  browseDirectory: (machineId: string, dirPath = "") =>
    unwrap(window.studio.browseDirectory(machineId, dirPath)),
  createDirectory: (
    machineId: string,
    parentPath: string,
    folderName: string,
  ) => unwrap(window.studio.createDirectory(machineId, parentPath, folderName)),

  getConnectors: () => unwrap(window.studio.getConnectors()),
  saveSplunk: (payload: {
    url: string;
    defaultIndex?: string;
    token?: string;
  }) => unwrap(window.studio.saveSplunk(payload)),
  removeSplunk: () => unwrap(window.studio.removeSplunk()),
  testSplunk: () => unwrap(window.studio.testSplunk()),
  saveTarget: (payload: {
    subject: RedSubject;
    value: string;
    label?: string;
  }) => unwrap(window.studio.saveTarget(payload)),
  removeTarget: (subject: RedSubject, value: string) =>
    unwrap(window.studio.removeTarget(subject, value)),
  saveLogin: (payload: { label: string; notes?: string }) =>
    unwrap(window.studio.saveLogin(payload)),

  watch: (fn: (event: StudioEvent) => void) => window.studio.watch(fn),
};

export function matchRuntimeCompatibility(
  profile: PortableProfile,
  runtime: AcpRuntime,
) {
  const caps = new Set(runtime.capabilities || []);
  const missingRequired = (profile.requires || []).filter((r) => !caps.has(r));
  const missingOptional = (profile.optional || []).filter((o) => !caps.has(o));
  return {
    compatible:
      Boolean(runtime.available) &&
      !runtime.referenceOnly &&
      missingRequired.length === 0,
    missingRequired,
    missingOptional,
    reason: !runtime.available
      ? "Runtime binary unavailable"
      : missingRequired.length > 0
        ? `Missing capability: ${missingRequired.join(", ")}`
        : runtime.referenceOnly
          ? "Reference capability guard"
          : "",
  };
}

export function formatAge(iso: string): string {
  const time = Date.parse(iso);
  if (!Number.isFinite(time)) return "now";
  const sec = Math.max(0, Math.floor((Date.now() - time) / 1000));
  if (sec < 45) return "now";
  if (sec < 3600) return `${Math.floor(sec / 60)}m`;
  if (sec < 86400) return `${Math.floor(sec / 3600)}h`;
  return `${Math.floor(sec / 86400)}d`;
}

export async function readSafeTextAttachments(
  existing: SourceFile[],
  incoming: File[],
): Promise<SourceFile[]> {
  if (existing.length + incoming.length > 6) {
    throw new Error("Attach up to six text/evidence files per turn.");
  }
  const next = [...existing];
  let totalBytes = next.reduce(
    (acc, f) => acc + new TextEncoder().encode(f.text).length,
    0,
  );

  for (const item of incoming) {
    if (!item.size || item.size > 128 * 1024) {
      throw new Error("Choose non-empty UTF-8 files up to 128 KiB each.");
    }
    if (
      /^(\.env($|\.)|\.npmrc$|\.netrc$|id_(rsa|dsa|ecdsa|ed25519)$)|\.(pem|key|p12|pfx|der)$/i.test(
        item.name,
      )
    ) {
      throw new Error(
        "Leave credentials and private keys out of investigation attachments.",
      );
    }
    const text = new TextDecoder("utf-8", { fatal: true }).decode(
      await item.arrayBuffer(),
    );
    if (text.includes("\0") || /-----BEGIN [^\n]*PRIVATE KEY-----/.test(text)) {
      throw new Error("Select UTF-8 text without embedded private keys.");
    }
    totalBytes += new TextEncoder().encode(text).length;
    if (totalBytes > 230 * 1024) {
      throw new Error("Combined file attachments must stay under 230 KiB.");
    }
    next.push({ name: item.name, text });
  }
  return next;
}
