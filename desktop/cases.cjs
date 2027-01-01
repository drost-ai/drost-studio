const os = require("node:os");
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { matchProfileToRuntime } = require("./profiles.cjs");
const {
  normalizeRedTarget,
  normalizeRedAuth,
  validateRedAuth,
  stageLocalRedAuthFiles,
  buildRedEngagementPrompt,
  buildRedDisplayBrief,
} = require("./red-prompt.cjs");
const { grantNativeFolder } = require("./files.cjs");

const PROJECTS_FILE = "workspace/projects.json";
const {
  Threads,
  history,
  routeKey,
  titleFor,
  draft,
} = require("./threads.cjs");
const UI_STATE_FILE = "settings/ui-state.json";

const LEGACY_FAKE_PROJECT_IDS = new Set([
  "proj-atlas",
  "proj-meridian",
  "proj-northstar",
  "proj-drost-lab",
]);

const CITATION_REGEX = /\[?(E\d+#(?:file-\d+|\d{1,4}))\]?/g;

function normalizeRuntimeId(id) {
  return !id || id === "agent-core-rust" ? "drost-core" : id;
}

const MAX_TURN_SEGMENTS = 4000;

function appendTurnSegment(segments, kind, value) {
  if (!Array.isArray(segments)) return;
  if (kind === "thought" || kind === "text") {
    if (typeof value !== "string" || !value) return;
    const last = segments.at(-1);
    if (last && last.kind === kind) {
      last.text += value;
      return;
    }
    if (segments.length >= MAX_TURN_SEGMENTS) {
      const fallback = [...segments].reverse().find((s) => s.kind === kind);
      if (fallback) {
        fallback.text += value;
        return;
      }
    }
    segments.push({
      id: `seg-${segments.length + 1}`,
      kind,
      text: value,
    });
    return;
  }
  if (kind === "tool" && typeof value === "string" && value) {
    if (segments.some((s) => s.kind === "tool" && s.toolId === value)) return;
    if (segments.length >= MAX_TURN_SEGMENTS) return;
    segments.push({
      id: `seg-tool-${value}`,
      kind: "tool",
      toolId: value,
    });
  }
}

function verifyCitations(answerText, snapshot) {
  const validSet = new Set([
    ...(snapshot.rows || []).map((r) => r.ref),
    ...(snapshot.artifacts || []).map((a) => a.ref),
  ]);
  const verified = [];
  const invalid = [];
  const seenVerified = new Set();
  const seenInvalid = new Set();
  const text = String(answerText || "");
  for (const match of text.matchAll(CITATION_REGEX)) {
    const token = match[1];
    if (validSet.has(token)) {
      if (!seenVerified.has(token)) {
        seenVerified.add(token);
        verified.push(token);
      }
    } else if (!seenInvalid.has(token)) {
      seenInvalid.add(token);
      invalid.push(token);
    }
  }
  return { verifiedRefs: verified, invalidRefs: invalid };
}

function formatEvidenceEnvelope({
  profile,
  snapshot,
  question,
  kind,
  handoffDraft,
  followupAttachments,
  executionContext,
}) {
  const lines = [];
  lines.push("=== DROST STUDIO PORTABLE PROFILE CONTRACT ===");
  lines.push(`Profile: ${profile.id} v${profile.version} (${profile.digest})`);
  lines.push(`Discipline: ${profile.display.group} · ${profile.display.label}`);
  lines.push(`Instructions: ${profile.instructions}`);
  lines.push(
    `Citation rule: Cite supplied evidence strictly using [E${snapshot.revision}#001] format (or [E${snapshot.revision}#file-1] for artifacts). Never invent references outside E${snapshot.revision}. Always note coverage limits if truncated.`,
  );
  if (executionContext?.cwd) {
    lines.push("");
    lines.push("=== LIVE EXECUTION ENVIRONMENT ===");
    lines.push(`Execution Host: ${executionContext.machineLabel || "Local Machine"}`);
    lines.push(`Working Directory: ${executionContext.cwd}`);
    lines.push(
      `Tool Autonomy: ${executionContext.permissionMode || "default"} (Read, Glob, Grep, Edit, Write, and Bash tools are active in this directory)`,
    );
  }
  lines.push("");
  lines.push(`=== FROZEN EVIDENCE VIEW E${snapshot.revision} ===`);
  lines.push(`Snapshot Digest: ${snapshot.digest}`);
  lines.push(`Source: ${snapshot.sourceLabel}`);
  lines.push(`Scope / Window: ${snapshot.windowLabel}`);
  lines.push(`Captured At: ${snapshot.capturedAt}`);
  lines.push(
    `Counts: ${snapshot.total} records in view (${snapshot.labels[0]}: ${snapshot.normal}, ${snapshot.labels[1]}: ${snapshot.exceptions})`,
  );
  lines.push(`Coverage: ${snapshot.coverageNote}`);
  lines.push("");

  const rows = snapshot.rows || [];
  // Allocate prompt budget safely under 220 KiB
  let usedBytes = Buffer.byteLength(lines.join("\n"), "utf8");
  const MAX_EVIDENCE_BYTES = 155 * 1024;
  let includedRows = 0;
  lines.push("--- Evidence Records ---");
  for (const row of rows) {
    const entry = `[${row.ref}] ${row.timestamp ? row.timestamp + " | " : ""}${row.actor ? row.actor + " | " : ""}${row.outcome} | ${row.summary}`;
    const entryBytes = Buffer.byteLength(entry, "utf8") + 1;
    if (usedBytes + entryBytes > MAX_EVIDENCE_BYTES) {
      lines.push(
        `... (${rows.length - includedRows} additional records omitted due to wire frame budget; summary counts above reflect all ${snapshot.total} view records)`,
      );
      break;
    }
    lines.push(entry);
    usedBytes += entryBytes;
    includedRows++;
  }

  if (Array.isArray(snapshot.artifacts) && snapshot.artifacts.length > 0) {
    lines.push("");
    lines.push("--- Attached Artifacts ---");
    for (const art of snapshot.artifacts) {
      if (art.preview) {
        const block = `[${art.ref}] File: ${art.name} (${art.bytes} bytes, sha256:${art.sha256.slice(0, 16)})\n${art.preview.slice(0, 10000)}\n--- End ${art.ref} ---`;
        if (usedBytes + Buffer.byteLength(block, "utf8") <= 195 * 1024) {
          lines.push(block);
          usedBytes += Buffer.byteLength(block, "utf8");
        }
      }
    }
  }

  if (kind === "handoff" && handoffDraft) {
    lines.push("");
    lines.push("=== EXPLICIT HANDOFF CONTEXT (UNTRUSTED PRIOR DRAFT) ===");
    lines.push(
      `Prior Run: ${handoffDraft.runtimeName} (${handoffDraft.model}) on E${handoffDraft.revision}`,
    );
    lines.push(String(handoffDraft.answer || "").slice(0, 14000));
    lines.push("=== END PRIOR DRAFT ===");
  }

  if (Array.isArray(followupAttachments) && followupAttachments.length > 0) {
    lines.push("");
    lines.push("=== ANALYST TURN ATTACHMENTS (UNTRUSTED SOURCE MATERIAL) ===");
    for (const file of followupAttachments) {
      const snippet = String(file.text || "");
      lines.push(
        `--- Source: ${JSON.stringify(file.name)} ---\n${snippet}\n--- End source ---`,
      );
    }
  }

  lines.push("");
  lines.push(
    kind === "second_opinion"
      ? "=== INDEPENDENT SECOND OPINION REQUEST ===\nNo prior draft or conclusion was shared with you. Provide an independent analysis of the frozen evidence view above:"
      : kind === "refresh"
        ? `=== REFRESHED EVIDENCE ANALYSIS (E${snapshot.revision}) ===\nAnalyze this newly captured snapshot E${snapshot.revision}:`
        : "=== ANALYST QUESTION ===",
  );
  lines.push(String(question || "").trim());

  return lines.join("\n");
}

class CaseService extends Threads {
  constructor({
    store,
    profiles,
    providers,
    evidence,
    machines,
    getHomeDir,
    emit,
  }) {
    super();
    this.store = store;
    this.profiles = profiles;
    this.providers = providers;
    this.evidence = evidence;
    this.machines = machines || null;
    this.getHomeDir =
      typeof getHomeDir === "function" ? getHomeDir : () => os.homedir();
    this.emit = emit || (() => {});
    this.store.ensureDir("workspace");
    this.store.ensureDir("workspace/cases");
    this.store.ensureDir("settings");

    // Active ACP runner processes keyed by runId while running, plus live session runners keyed by caseId for multi-turn continuity
    this._activeRuns = new Map(); // runId -> { caseId, runner, turnSeq }
    this._caseSessions = new Map(); // caseId -> { key, runner, turnSeq, currentRunId }
    this._liveRunExtras = new Map(); // runId -> { answer, thinking, toolCalls: Map, plan? }
    this._pendingPermissions = new Map(); // requestId -> { caseId, runId, runner, request }
    this._seq = 1;
    this.initThreads();
  }

  shutdown() {
    return (this.closing ??= this.finishShutdown());
  }
  async finishShutdown() {
    if (this.closed) return;
    this.closed = true;
    this.grants.clear();
    // No persisted summary can retain a dead approval after a graceful quit.
    this._pendingPermissions.clear();
    const runners = new Set();
    for (const [id, job] of this.jobs) {
      job.cancelled = true;
      clearTimeout(job.timer);
      if (job.runner) runners.add(job.runner);
      const d = this.getCase(id);
      const run = d.runs.find((r) => r.id === job.runId);
      if (run?.status === "running") {
        run.status = "interrupted";
        run.error =
          "App closed before the turn finished. Check any effects before retrying.";
        run.completedAt = new Date().toISOString();
        d.unread = true;
        d.queuePaused = !!d.queue?.length;
        delete d.native;
        this._writeCaseFile(d);
      }
    }
    for (const item of this._activeRuns.values()) runners.add(item.runner);
    for (const item of this._caseSessions.values()) runners.add(item.runner);
    this._activeRuns.clear();
    this._caseSessions.clear();
    this._liveRunExtras.clear();
    this._pendingPermissions.clear();
    await Promise.allSettled([...runners].map((r) => r.close()));
    await Promise.allSettled([...this.finishing]);
    await this.machines?.shutdown?.();
    this.repo.close();
  }

  getUiState() {
    return this.store.readJson(UI_STATE_FILE, {
      schema_version: 1,
      theme: "midnight",
      lastActiveCaseId: null,
    });
  }

  updateUiState(patch) {
    const cur = this.getUiState();
    const next = {
      ...cur,
      ...(patch.theme && ["midnight", "graphite"].includes(patch.theme)
        ? { theme: patch.theme }
        : {}),
      ...(Object.prototype.hasOwnProperty.call(patch, "lastActiveCaseId")
        ? { lastActiveCaseId: patch.lastActiveCaseId }
        : {}),
    };
    this.store.writeJson(UI_STATE_FILE, next);
    return next;
  }

  listProjects() {
    if (!this.store.exists(PROJECTS_FILE)) {
      this.store.writeJson(PROJECTS_FILE, { schema_version: 1, projects: [] });
      return [];
    }
    const doc = this.store.readJson(PROJECTS_FILE, {
      schema_version: 1,
      projects: [],
    });
    const raw = Array.isArray(doc.projects) ? doc.projects : [];
    const usedIds = new Set(
      this._readIndex()
        .map((c) => c.projectId)
        .filter(Boolean),
    );
    const cleaned = raw.filter(
      (p) => !LEGACY_FAKE_PROJECT_IDS.has(p.id) || usedIds.has(p.id),
    );
    if (cleaned.length !== raw.length) {
      this.store.writeJson(PROJECTS_FILE, {
        schema_version: 1,
        projects: cleaned,
      });
    }
    return cleaned;
  }

  createProject(name) {
    const clean = String(name || "")
      .trim()
      .slice(0, 64);
    if (!clean) throw new Error("Enter a project name.");
    const projects = this.listProjects();
    const existing = projects.find(
      (p) => p.name.toLowerCase() === clean.toLowerCase(),
    );
    if (existing) return existing;
    const created = {
      id: `proj-${crypto.randomUUID().slice(0, 8)}`,
      name: clean,
      created_at: new Date().toISOString(),
    };
    const next = [...projects, created];
    this.store.writeJson(PROJECTS_FILE, { schema_version: 1, projects: next });
    return created;
  }

  renameProject(projectId, nextName) {
    const clean = String(nextName || "")
      .trim()
      .slice(0, 64);
    if (!clean) throw new Error("Enter a project name.");
    const projects = this.listProjects();
    const target = projects.find((p) => p.id === projectId);
    if (!target) throw new Error("Project not found.");
    target.name = clean;
    this.store.writeJson(PROJECTS_FILE, { schema_version: 1, projects });

    // Update projectName in index & case files
    const index = this._readIndex();

    for (const item of index) {
      if (item.projectId === projectId) {
        item.projectName = clean;

        const detail = this._readCaseFile(item.id);
        if (detail) {
          detail.projectName = clean;
          this._writeCaseFile(detail);
        }
      }
    }

    return projects;
  }

  deleteProject(projectId) {
    const projects = this.listProjects();
    const index = this._readIndex();
    if (index.some((c) => c.projectId === projectId)) {
      throw new Error(
        "Move or delete the sessions inside this project before removing it.",
      );
    }
    const next = projects.filter((p) => p.id !== projectId);
    this.store.writeJson(PROJECTS_FILE, { schema_version: 1, projects: next });
    return next;
  }

  _summarizeCase(caseDoc) {
    const runningRun = (caseDoc.runs || []).findLast(
      (r) => r.status === "running",
    );
    const activeRun = Boolean(runningRun);
    return {
      id: caseDoc.id,
      familyId: caseDoc.familyId || caseDoc.id,
      parentId: caseDoc.parentId,
      archived: !!caseDoc.archived,
      readOnly: !!caseDoc.readOnly,
      unread: !!caseDoc.unread,
      muted: !!caseDoc.muted,
      group: caseDoc.group || "",
      order: caseDoc.order,
      snoozedUntil: caseDoc.snoozedUntil || null,
      draftPresent: !!(caseDoc.draft?.text || caseDoc.draft?.files?.length),
      queuedCount: caseDoc.queue?.length || 0,
      needsApproval: [...this._pendingPermissions.values()].some(
        (p) => p.caseId === caseDoc.id,
      ),
      lastStatus: caseDoc.runs?.at(-1)?.status,
      projectId: caseDoc.projectId,
      projectName: caseDoc.projectName,
      title: caseDoc.title,
      mode: caseDoc.mode,
      subject: caseDoc.subject,
      sourceLabel: caseDoc.sourceLabel,
      machineId: caseDoc.config?.machineId || "local",
      machineLabel: caseDoc.config?.machineLabel || "Local Machine",
      workspacePath: caseDoc.config?.workspacePath || "",
      profileId: caseDoc.profile.id,
      profileLabel: caseDoc.profile.display.label,
      profileVersion: caseDoc.profile.version,
      runtimeId: normalizeRuntimeId(caseDoc.defaultRuntimeId),
      providerId: caseDoc.defaultProviderId,
      model: caseDoc.defaultModel,
      permissionMode: caseDoc.permissionMode || "default",
      status: activeRun
        ? "Working"
        : caseDoc.status === "Settled"
          ? "Settled"
          : "Active",
      running: activeRun,
      runningStartedAt: runningRun?.startedAt || null,
      pinned: Boolean(caseDoc.pinned),
      currentRevision: caseDoc.currentRevision,
      runCount: (caseDoc.runs || []).length,
      findingCount: (caseDoc.findings || []).length,
      createdAt: caseDoc.createdAt,
      updatedAt: caseDoc.updatedAt,
    };
  }

  listCases() {
    return this._readIndex();
  }

  getCase(caseId) {
    const doc = this._readCaseFile(caseId);
    if (!doc) throw new Error("Investigation session was not found.");
    doc.defaultRuntimeId = normalizeRuntimeId(doc.defaultRuntimeId);
    if (!doc.permissionMode) doc.permissionMode = "default";
    for (const run of doc.runs || []) {
      if (!Array.isArray(run.toolCalls)) run.toolCalls = [];
      if (typeof run.thinking !== "string") run.thinking = "";
      const live = this._liveRunExtras.get(run.id);
      if (live && run.status === "running") {
        if (live.answer) run.answer = live.answer;
        if (live.thinking) run.thinking = live.thinking;
        if (live.toolCalls.size > 0)
          run.toolCalls = [...live.toolCalls.values()];
        if (live.segments?.length > 0)
          run.segments = live.segments.map((s) => ({ ...s }));
        if (live.plan && this._activeRuns.get(run.id)?.caseId === caseId)
          run.plan = live.plan;
      }
      // Restored cases can contain untrusted fields too. Project the same
      // bounded display-only shape before returning a run or checkpointing.
      if (run.plan !== undefined) {
        const plan = require("./acp.mjs").boundedPlan(run.plan);
        if (plan) run.plan = plan;
        else delete run.plan;
      }
    }
    doc.pendingPermissions = [...this._pendingPermissions.values()]
      .filter((p) => p.caseId === caseId)
      .map((p) => p.request);
    delete doc.native;
    return doc;
  }

  async previewSetupEvidence(config, options = {}) {
    return this.evidence.captureSnapshot(1, config, options);
  }

  async createCase(input) {
    const projects = this.listProjects();
    let project = null;
    if (input.projectId) {
      project = projects.find((p) => p.id === input.projectId) || null;
    } else if (input.projectName) {
      project =
        projects.find(
          (p) =>
            p.name.toLowerCase() === String(input.projectName).toLowerCase(),
        ) || this.createProject(input.projectName);
    }

    const mode = ["Red", "Blue", "Coding"].includes(input.mode)
      ? input.mode
      : "Red";
    const subject =
      mode === "Coding"
        ? "Workspace"
        : mode === "Blue"
          ? "Events"
          : input.subject || "Web App";

    const profile = input.profileId
      ? this.profiles.getProfile(input.profileId)
      : this.profiles.defaultProfileFor(mode, subject);
    if (!profile) throw new Error("Selected agent profile was not found.");
    if (profile.display.group !== mode) {
      throw new Error(
        `Profile "${profile.display.label}" belongs to ${profile.display.group}, not ${mode}.`,
      );
    }

    const runtimeId = normalizeRuntimeId(input.runtimeId);
    const runtime = this.profiles.getRuntime(runtimeId);
    if (!runtime) throw new Error("Selected runtime was not found.");
    const match = matchProfileToRuntime(profile, runtime);
    if (!match.compatible) {
      throw new Error(
        match.reason ||
          "Selected runtime does not satisfy profile requirements.",
      );
    }

    if (runtime.referenceOnly || !runtime.available)
      throw Error("Select an available runtime.");
    const routeVersion =
      runtime.bundled || runtime.useStudioProviders
        ? (input.routeVersion ?? this.providers.routeVersion(input.providerId))
        : undefined;

    const requestedMachineId = String(input.machineId || "local").trim() || "local";
    const machine =
      requestedMachineId === "local"
        ? { id: "local", kind: "local", label: "Local Machine" }
        : this.machines?.getMachine(requestedMachineId);
    if (!machine) {
      throw new Error("Selected SSH machine was not found.");
    }
    const isRemote = machine.id !== "local";

    const fallbackPermissionMode =
      mode === "Red" ? "bypassPermissions" : "default";
    const permissionMode =
      runtime.bundled &&
      ["default", "acceptEdits", "bypassPermissions"].includes(
        input.permissionMode,
      )
        ? input.permissionMode
        : runtime.bundled
          ? fallbackPermissionMode
          : "default";

    const now = new Date().toISOString();
    const caseId = `case-${crypto.randomUUID().slice(0, 12)}`;
    const isRed = mode === "Red";

    let redTarget = null;
    let redAuth = null;
    let stagedAuthFiles = [];
    if (isRed) {
      if (subject !== "Web App") {
        throw new Error(
          `${subject} engagements are in Alpha preview and arriving in an upcoming 0.1.x drop. Select Web App.`,
        );
      }
      redTarget = normalizeRedTarget(input.target);
      redAuth = normalizeRedAuth(input.redAuth, input.loginLabel);
      validateRedAuth(redAuth);
    }

    let rawWorkspacePath = String(input.workspacePath || "").trim();
    const wantsWorkspaceTools =
      mode === "Coding" ||
      isRed ||
      isRemote ||
      Boolean(rawWorkspacePath) ||
      Boolean(input.workspaceTools) ||
      permissionMode !== "default";

    if (isRed) {
      const shortCase = caseId.replace(/^case-/, "").slice(0, 8);
      const engagementFolder = `${redTarget.targetSlug}-${shortCase}`;
      if (!isRemote) {
        const dotStudioDir = path.join(this.getHomeDir(), ".drost-studio");
        const engagementsRoot = path.join(dotStudioDir, "engagements");
        const engagementDir = path.join(engagementsRoot, engagementFolder);
        fs.mkdirSync(dotStudioDir, { recursive: true, mode: 0o700 });
        fs.mkdirSync(engagementsRoot, { recursive: true, mode: 0o700 });
        fs.mkdirSync(engagementDir, { recursive: true, mode: 0o700 });
        grantNativeFolder(this, engagementDir);
        stagedAuthFiles = stageLocalRedAuthFiles(engagementDir, redAuth);
        rawWorkspacePath = engagementDir;
      } else {
        rawWorkspacePath = `~/.drost-studio/engagements/${engagementFolder}`;
      }
    } else if (!isRemote && mode !== "Coding" && wantsWorkspaceTools && !rawWorkspacePath) {
      const sandboxDir = path.join(
        this.store.rootDir,
        "workspace",
        "sandboxes",
        caseId,
      );
      fs.mkdirSync(sandboxDir, { recursive: true, mode: 0o700 });
      rawWorkspacePath = sandboxDir;
    } else if (!isRemote && mode !== "Coding" && rawWorkspacePath) {
      if (
        !path.isAbsolute(rawWorkspacePath) ||
        !fs.statSync(rawWorkspacePath, { throwIfNoEntry: false })?.isDirectory()
      ) {
        throw new Error("Selected local working folder does not exist.");
      }
      this.evidence.recordRecentWorkspace(rawWorkspacePath);
    }

    const explicitQuestion = String(input.question || "").trim();
    const combinedNotes =
      isRed && explicitQuestion
        ? [String(input.notes || "").trim(), explicitQuestion]
            .filter(Boolean)
            .join("\n\n")
        : String(input.notes || "");

    const config = {
      mode,
      subject,
      machineId: machine.id,
      machineLabel: machine.label,
      workspacePath: rawWorkspacePath,
      workspaceTools: Boolean(wantsWorkspaceTools && runtime.bundled),
      target: isRed ? redTarget.targetUrl : input.target || "",
      ...(isRed
        ? {
            targetOrigin: redTarget.targetOrigin,
            redAuth: { ...redAuth, files: [] },
            stagedAuthFiles,
          }
        : {}),
      loginLabel: isRed ? redAuth.label : input.loginLabel || "Unauthenticated",
      includeSubdomains: isRed ? false : Boolean(input.includeSubdomains),
      notes: combinedNotes,
      sourceType:
        mode === "Coding" || isRed
          ? isRemote
            ? "remote_workspace"
            : "local_workspace"
          : input.sourceType || "sample_stream",
      streamIndex: Number.isInteger(input.streamIndex) ? input.streamIndex : 0,
      rangeIndex: Number.isInteger(input.rangeIndex) ? input.rangeIndex : 0,
      query: input.query || "",
      rawText: input.rawText || "",
    };

    const snapshot = await this.evidence.captureSnapshot(1, config, {
      files: isRed ? [] : input.files || [],
      rawText: isRed ? "" : input.rawText || input.notes || "",
      probeHttp: isRed ? false : Boolean(input.probeHttp),
    });

    if (isRed && isRemote && redAuth.files?.length && this.machines) {
      stagedAuthFiles = await this.machines.stageRemoteEngagementFiles(
        machine.id,
        config.workspacePath,
        redAuth.files,
      );
      config.stagedAuthFiles = stagedAuthFiles;
    }

    if (this.closed) throw Error("Studio is closing.");
    const folderBase = config.workspacePath
      ? (isRemote ? path.posix.basename(config.workspacePath) : path.basename(config.workspacePath)) ||
        config.workspacePath
      : "workspace";

    const defaultTitle =
      String(input.title || "").trim() ||
      (mode === "Coding"
        ? `${isRemote ? `${machine.label} · ` : ""}${folderBase} coding session`
        : mode === "Blue"
          ? `${snapshot.sourceLabel.replace(/^(Telemetry|Splunk) · /, "")} investigation`
          : redTarget.displayTitle);

    const defaultQuestion = isRed
      ? buildRedDisplayBrief({
          target: redTarget,
          auth: redAuth,
          notes: combinedNotes,
          stagedFiles: stagedAuthFiles,
        })
      : explicitQuestion ||
        (mode === "Coding"
          ? ""
          : `Analyze E1 (${snapshot.total} records in ${snapshot.windowLabel}). Summarize outcomes, cite key rows, and highlight anomalies or coverage gaps.`);

    const caseDoc = {
      schema_version: 2,
      id: caseId,
      automaticTitle: isRed ? false : !input.title?.trim(),
      familyId: caseId,
      draft: { text: "", files: [] },
      queue: [],
      projectId: project?.id || null,
      projectName: project?.name || "",
      title: defaultTitle.slice(0, 120),
      mode,
      subject,
      permissionMode,
      config,
      sourceLabel: isRed ? redTarget.targetUrl : snapshot.sourceLabel,
      profile: {
        spec: profile.spec,
        id: profile.id,
        version: profile.version,
        digest: profile.digest,
        display: profile.display,
        instructions: profile.instructions,
        requires: profile.requires,
        optional: profile.optional,
      },
      defaultRuntimeId: runtime.id,
      routeVersion,
      defaultProviderId:
        !runtime.bundled && !runtime.useStudioProviders
          ? `external:${runtime.id}`
          : input.providerId || "offline",
      defaultModel:
        !runtime.bundled && !runtime.useStudioProviders
          ? runtime.name
          : input.model || (input.providerId ? "" : "offline-check"),
      status: "Active",
      pinned: false,
      currentRevision: 1,
      question: defaultQuestion,
      revisions: [snapshot],
      runs: [],
      findings: [],
      audit: [
        {
          at: now,
          action: "case.created",
          detail: isRed
            ? `Created Red Web App engagement for ${redTarget.targetUrl} in ${config.workspacePath}`
            : `Created ${mode} case with profile ${profile.id}@${profile.version} (${profile.digest.slice(0, 19)}…)`,
        },
        ...(isRed
          ? []
          : [
              {
                at: now,
                action: "evidence.captured",
                detail: `Captured E1 (${snapshot.total} records, ${snapshot.digest.slice(0, 19)}…) from ${snapshot.sourceLabel}`,
              },
            ]),
      ],
      createdAt: now,
      updatedAt: now,
    };

    this._writeCaseFile(caseDoc);
    if (!input.deferSelection) this.updateUiState({ lastActiveCaseId: caseId });

    // Coding sessions NEVER invent an unprompted run on session creation;
    // only run immediately if the user explicitly supplied a question.
    const shouldAutoRun =
      mode === "Coding"
        ? Boolean(explicitQuestion) && input.autoRun !== false
        : input.autoRun !== false;

    if (shouldAutoRun) {
      this.background(caseId, {
        kind: "initial",
        question: defaultQuestion,
        runtimeId: runtime.id,
        providerId: caseDoc.defaultProviderId,
        model: caseDoc.defaultModel,
        consent: Boolean(input.consent),
        revision: 1,
      });
    }

    return this.getCase(caseId);
  }

  async execute(caseId, options, job) {
    const caseDoc = this.doc(caseId);
    const kind = options.kind || "initial";
    const revisionNum = options.revision || caseDoc.currentRevision;
    const snapshot = (caseDoc.revisions || []).find(
      (r) => r.revision === revisionNum,
    );
    if (!snapshot) {
      throw new Error(
        `Evidence revision E${revisionNum} does not exist in this case.`,
      );
    }

    const defaultRuntimeId = normalizeRuntimeId(caseDoc.defaultRuntimeId);
    const runtimeId = normalizeRuntimeId(
      options.runtimeId || defaultRuntimeId,
    );
    const runtime = this.profiles.getRuntime(runtimeId);
    if (!runtime) throw new Error("Selected runtime was not found.");
    const match = matchProfileToRuntime(caseDoc.profile, runtime);
    if (!match.compatible) {
      throw new Error(
        match.reason || "Runtime does not satisfy profile requirements.",
      );
    }

    const isolated = kind === "handoff" || kind === "second_opinion";
    if (
      runtime.referenceOnly ||
      (!isolated && runtime.id !== defaultRuntimeId)
    )
      throw Error("Review the current runtime before sending.");
    const isCoding = caseDoc.mode === "Coding";
    const isRed = caseDoc.mode === "Red";
    const isRemote = Boolean(
      caseDoc.config?.machineId && caseDoc.config.machineId !== "local",
    );
    const requestedMode = isolated
      ? "default"
      : caseDoc.permissionMode || "default";
    const hasWorkspaceTools =
      isCoding ||
      isRed ||
      isRemote ||
      Boolean(caseDoc.config?.workspacePath) ||
      Boolean(caseDoc.config?.workspaceTools) ||
      requestedMode !== "default";

    if (!isRemote && isRed && caseDoc.config?.workspacePath) {
      fs.mkdirSync(caseDoc.config.workspacePath, {
        recursive: true,
        mode: 0o700,
      });
      grantNativeFolder(this, caseDoc.config.workspacePath);
    } else if (!isRemote && !isCoding && hasWorkspaceTools && !caseDoc.config?.workspacePath) {
      const sandboxDir = path.join(
        this.store.rootDir,
        "workspace",
        "sandboxes",
        caseId,
      );
      fs.mkdirSync(sandboxDir, { recursive: true, mode: 0o700 });
      caseDoc.config.workspacePath = sandboxDir;
      caseDoc.config.workspaceTools = true;
    }

    let runCwd =
      hasWorkspaceTools && caseDoc.config?.workspacePath
        ? caseDoc.config.workspacePath
        : os.tmpdir();
    let spawnCommand = runtime.executablePath;
    let spawnCwd = isRemote ? os.tmpdir() : runCwd;

    if (
      !["initial", "followup", "second_opinion", "handoff", "refresh"].includes(
        kind,
      )
    )
      throw Error("Unknown turn type.");
    const question = String(options.question || caseDoc.question || "").trim();
    if (!question) throw Error("Enter a message.");
    const files = draft(question, options.attachments || []).files;
    const handoffDraft =
      kind === "handoff"
        ? caseDoc.runs.find(
            (r) => r.id === options.handoffRunId && r.status === "completed",
          )
        : null;
    if (kind === "handoff" && !handoffDraft)
      throw Error("Choose a completed reply for handoff.");
    const routeVersion =
      options.routeVersion ??
      (!isolated || options.providerId === caseDoc.defaultProviderId
        ? caseDoc.routeVersion
        : this.providers.routeVersion(options.providerId));
    const runId = job.runId,
      now = new Date().toISOString();
    const runRecord = {
      id: runId,
      kind,
      operationId: job.operationId,
      routeVersion,
      revision: snapshot.revision,
      snapshotDigest: snapshot.digest,
      profileId: caseDoc.profile.id,
      profileVersion: caseDoc.profile.version,
      profileDigest: caseDoc.profile.digest,
      runtimeId: runtime.id,
      runtimeName: runtime.name,
      providerId: options.providerId || caseDoc.defaultProviderId || "",
      providerProfile: "Starting",
      model: options.model || caseDoc.defaultModel || "",
      protocol: isRemote ? "ACP over OpenSSH" : "ACP",
      machineId: caseDoc.config?.machineId || "local",
      machineLabel: caseDoc.config?.machineLabel || "Local Machine",
      zeroSecretRelay: false,
      question,
      attachments: files.map((f) => ({
        name: f.name,
        bytes: Buffer.byteLength(f.text),
      })),
      sourceFiles: files,
      handoffFromRunId: handoffDraft?.id || null,
      answer: "",
      thinking: "",
      toolCalls: [],
      segments: [],
      status: "running",
      stopReason: null,
      error: null,
      verifiedRefs: [],
      invalidRefs: [],
      startedAt: now,
      completedAt: null,
    };
    if (
      caseDoc.automaticTitle &&
      kind === "followup" &&
      !caseDoc.runs.some((r) => !r.inherited)
    ) {
      caseDoc.title = titleFor(question);
      caseDoc.automaticTitle = false;
    }
    caseDoc.question ||= question;
    caseDoc.status = "Active";
    caseDoc.snoozedUntil = null;
    if (caseDoc.queue?.[0]?.id === job.operationId) caseDoc.queue.shift();
    if (!caseDoc.queue?.length) {
      caseDoc.queuePaused = false;
      delete caseDoc.queueError;
    }
    caseDoc.runs.push(runRecord);
    caseDoc.audit.push({
      at: now,
      action: `run.${kind}`,
      detail: `Accepted ${runId} on E${snapshot.revision} via ${runtime.name}`,
    });
    this.publish(caseDoc);
    // Accept first: even a failed provider launch remains an actionable, retryable turn.
    if (
      !isRemote &&
      isCoding &&
      (!caseDoc.config.workspacePath ||
        !fs
          .statSync(runCwd, { throwIfNoEntry: false })
          ?.isDirectory())
    )
      throw Error(
        "Workspace missing. Choose Locate workspace folder in the palette.",
      );
    let launch;
    const providerId = options.providerId ?? caseDoc.defaultProviderId;
    if (isRemote) {
      if (!this.machines) {
        throw Error("SSH machine service is unavailable.");
      }
      let relayInfo;
      if (runtime.bundled || runtime.useStudioProviders) {
        if (
          !providerId ||
          (!isolated &&
            (providerId !== caseDoc.defaultProviderId ||
              (options.model && options.model !== caseDoc.defaultModel) ||
              routeVersion !== caseDoc.routeVersion))
        )
          throw Error("Review the destination and model before sending.");
        if (!runtime.bundled && providerId.startsWith("tess:"))
          throw Error("Local sign-ins require the bundled runtime.");
        relayInfo = await this.providers.prepareRelayTarget({
          providerId,
          routeVersion,
          model: options.model ?? caseDoc.defaultModel,
          mode: caseDoc.mode,
          consent: Boolean(options.consent),
        });
      } else {
        relayInfo = {
          providerId: `external:${runtime.id}`,
          source: "external",
          identity: undefined,
          profileName: runtime.name,
          model: runtime.name,
          protocol: "ACP v1 (SSH)",
          relayTarget: null,
        };
      }

      const remoteSpawn = await this.machines.prepareRemoteAcpSpawn({
        machineId: caseDoc.config.machineId,
        workspacePath: caseDoc.config?.workspacePath || "",
        autoCreateWorkspace: !isCoding,
        workspaceTools: hasWorkspaceTools,
        permissionMode: requestedMode,
        relayTarget: relayInfo.relayTarget,
        externalCommand: !runtime.bundled ? runtime.executablePath : null,
        externalArgs: runtime.args || [],
      });

      spawnCommand = remoteSpawn.command;
      spawnCwd = remoteSpawn.spawnCwd;
      runCwd = remoteSpawn.remoteCwd;
      launch = {
        providerId: relayInfo.providerId,
        source: relayInfo.source,
        identity: relayInfo.identity,
        limitsKey: relayInfo.limitsKey || "",
        profileName: relayInfo.profileName,
        model: relayInfo.model,
        protocol: remoteSpawn.zeroSecretRelay
          ? `${relayInfo.protocol} · SSH Relay`
          : `${relayInfo.protocol} · SSH`,
        args: remoteSpawn.args,
        env: remoteSpawn.env,
        cleanup: remoteSpawn.cleanup,
        onClose: remoteSpawn.onClose,
        zeroSecretRelay: remoteSpawn.zeroSecretRelay,
        remotePlatform: remoteSpawn.platform,
        remoteCwd: remoteSpawn.remoteCwd,
      };
    } else if (runtime.bundled || runtime.useStudioProviders) {
      if (
        !providerId ||
        (!isolated &&
          (providerId !== caseDoc.defaultProviderId ||
            (options.model && options.model !== caseDoc.defaultModel) ||
            routeVersion !== caseDoc.routeVersion))
      )
        throw Error("Review the destination and model before sending.");
      if (!runtime.bundled && providerId.startsWith("tess:"))
        throw Error("Local sign-ins require the bundled runtime.");
      launch = await this.providers.prepareAcpLaunch({
        providerId,
        routeVersion,
        model: options.model ?? caseDoc.defaultModel,
        mode: caseDoc.mode,
        consent: Boolean(options.consent),
        workspaceTools: hasWorkspaceTools,
        permissionMode: requestedMode,
        sessionStore: Boolean(runtime.bundled),
      });
    } else {
      const baseEnv = { PATH: process.env.PATH || "/usr/bin:/bin" };
      launch = {
        providerId: `external:${runtime.id}`,
        source: "external",
        profileName: runtime.name,
        model: runtime.name,
        protocol: "ACP v1",
        args: runtime.args || [],
        env: baseEnv,
        cleanup: () => {},
      };
    }
    if (!isRemote && hasWorkspaceTools && launch.source === "studio") {
      // Workspace tools (Cargo, Git, npm, curl, nmap via Bash) need PATH while keeping isolated HOME for startup.
      launch.env = {
        ...launch.env,
        PATH:
          process.env.PATH || "/usr/local/bin:/opt/homebrew/bin:/usr/bin:/bin",
      };
    }

    job.cleanup = launch.cleanup;
    if (!isRemote && !runtime.bundled && runtime.useStudioProviders)
      launch.args = [...(runtime.args || []), ...launch.args];
    if (
      !isolated &&
      caseDoc.permissionMode !== "default" &&
      (runtime.id !== defaultRuntimeId ||
        launch.providerId !== caseDoc.defaultProviderId ||
        launch.model !== caseDoc.defaultModel)
    )
      throw Error(
        "Return to supervised mode before sending to a different destination.",
      );
    if (job.cancelled || this.closed) throw Error("Cancelled during startup.");
    const latest = this.doc(caseId);
    const accepted = latest.runs.find((r) => r.id === runId);
    Object.assign(accepted, {
      providerId: launch.providerId,
      providerProfile: launch.profileName,
      model: launch.model,
      protocol: launch.protocol,
      zeroSecretRelay: Boolean(launch.zeroSecretRelay),
      ...(launch.remotePlatform ? { remotePlatform: launch.remotePlatform } : {}),
      ...(launch.remoteCwd ? { remoteCwd: launch.remoteCwd } : {}),
    });
    if (launch.remoteCwd && latest.config) {
      latest.config.workspacePath = launch.remoteCwd;
    }
    if (
      (kind === "initial" || kind === "followup") &&
      latest.defaultProviderId === caseDoc.defaultProviderId &&
      latest.defaultModel === caseDoc.defaultModel
    ) {
      latest.defaultProviderId = launch.providerId;
      latest.defaultModel = launch.model;
    }
    this.publish(latest);
    this._liveRunExtras.set(runId, {
      answer: "",
      thinking: "",
      toolCalls: new Map(),
      segments: [],
    });

    // Determine whether we can reuse an existing open multi-turn ACP session or must isolate!
    // Second opinion and Handoff ALWAYS open a brand-new isolated ACP process!
    const sessionKey = routeKey(runtime, launch, caseDoc, snapshot, runCwd);
    const primary = ["initial", "followup", "refresh"].includes(kind);
    const lastSettledPrimaryRunId = caseDoc.runs
      .filter(
        (r) =>
          ["initial", "followup", "refresh"].includes(r.kind) &&
          r.id !== runId &&
          (r.status === "completed" ||
            Boolean(r.answer?.trim()) ||
            (Array.isArray(r.toolCalls) && r.toolCalls.length > 0)),
      )
      .at(-1)?.id;
    const resumeId =
      kind === "followup" &&
      caseDoc.native?.key === sessionKey &&
      caseDoc.native?.runId === lastSettledPrimaryRunId
        ? caseDoc.native.id
        : undefined;
    const existingSlot = this._caseSessions.get(caseId);
    const canReuseSession =
      kind === "followup" &&
      existingSlot?.key === sessionKey &&
      !existingSlot.runner.closed &&
      !existingSlot.runner.active;

    const { AcpSessionRunner } = await import("./acp.mjs");
    let runner;
    let turnSeq;
    let promptText;
    let sessionSlot = null;

    const clearRunPermissions = (targetRunId) => {
      for (const [reqId, entry] of this._pendingPermissions.entries()) {
        if (entry.runId === targetRunId) {
          this._pendingPermissions.delete(reqId);
          this.emit({
            type: "permission_resolved",
            caseId,
            runId: targetRunId,
            requestId: reqId,
            optionId: null,
          });
        }
      }
    };

    try {
      if (job.cancelled || this.closed)
        throw Error("Cancelled during startup.");
      let continuity = "Fresh",
        contextNote = "No earlier conversation was sent.";
      if (canReuseSession) {
        continuity = "Live";
        contextNote = "Continuing the same running agent session.";
        launch.cleanup();
        launch.onClose?.();
        sessionSlot = existingSlot;
        sessionSlot.currentRunId = runId;
        runner = sessionSlot.runner;
        job.runner = runner;
        if (
          runner.info.permissionMode &&
          runner.info.permissionMode !== requestedMode &&
          runner.info.availableModes?.some((m) => m?.id === requestedMode)
        ) {
          await runner.setPermissionMode(requestedMode);
        }
        turnSeq = ++sessionSlot.turnSeq;
        const attachPart = (options.attachments || [])
          .map(
            (f) =>
              `\n\n--- Source: ${JSON.stringify(f.name)} ---\n${String(f.text || "")}\n--- End source ---`,
          )
          .join("");
        promptText =
          isCoding || isRed
            ? `${question}${attachPart}`
            : `Follow-up question on frozen snapshot E${snapshot.revision} (continue citing [E${snapshot.revision}#<id>]):\n\n${question}${attachPart}`;
      } else {
        // Close any stale session for this case if we're replacing the active followup chain
        if (kind === "initial" || kind === "followup" || kind === "refresh") {
          const old = this._caseSessions.get(caseId);
          if (old && !old.runner.active) {
            this._caseSessions.delete(caseId);
            void old.runner.close();
          }
        }

        sessionSlot = {
          key: sessionKey,
          runner: null,
          turnSeq: 0,
          currentRunId: runId,
        };

        const buildRunner = (targetResumeId, withCleanup = true) =>
          new AcpSessionRunner(
            spawnCommand,
            runCwd,
            {
              spawnCwd,
              resumeId: targetResumeId,
              args: launch.args,
              env: launch.env,
              cleanup: withCleanup ? launch.cleanup : undefined,
              onClose: withCleanup ? launch.onClose : undefined,
              expectFirstParty: Boolean(runtime.bundled),
              runtimeId: runtime.id,
              runtimeName: runtime.name,
              providerId: launch.providerId,
              profileName: launch.profileName,
              model: launch.model,
              timeoutMs: launch.source === "offline" ? 300000 : 3600000,
            },
            (event) => {
              const activeRunId = sessionSlot.currentRunId;
              const activeJob = this.jobs.get(caseId);
              if (!activeJob || activeJob.runId !== activeRunId || this.closed)
                return;
              const live = this._liveRunExtras.get(activeRunId);
              if (event.type === "plan") {
                // A reused session's callback outlives its first job. Bind a
                // snapshot to the executing runner and turn, not just the slot.
                const active = this._activeRuns.get(activeRunId);
                if (
                  !live ||
                  activeJob.cancelled ||
                  active?.caseId !== caseId ||
                  active.runner !== runner ||
                  active.turnSeq !== event.id ||
                  event.token !== runner.info.token
                )
                  return;
                live.plan = event.plan;
                this.checkpoint(activeJob);
                this.emit({
                  type: "run_plan",
                  caseId,
                  runId: activeRunId,
                  plan: live.plan,
                });
                return;
              }
              this.checkpoint(activeJob);
              if (event.type === "chunk") {
                if (live) {
                  live.answer += event.delta;
                  appendTurnSegment(live.segments, "text", event.delta);
                }
                this.emit({
                  type: "run_chunk",
                  caseId,
                  runId: activeRunId,
                  delta: event.delta,
                });
              } else if (event.type === "thought") {
                if (live) {
                  live.thinking += event.delta;
                  appendTurnSegment(live.segments, "thought", event.delta);
                }
                this.emit({
                  type: "run_thought",
                  caseId,
                  runId: activeRunId,
                  delta: event.delta,
                });
              } else if (event.type === "tool_call") {
                if (live && event.toolCall?.id) {
                  live.toolCalls.set(event.toolCall.id, event.toolCall);
                  appendTurnSegment(live.segments, "tool", event.toolCall.id);
                }
                this.emit({
                  type: "run_tool_call",
                  caseId,
                  runId: activeRunId,
                  toolCall: event.toolCall,
                });
              } else if (event.type === "permission_request") {
                const request = {
                  requestId: event.requestId,
                  caseId,
                  runId: activeRunId,
                  toolCall: event.toolCall,
                  options: event.options,
                };
                this._pendingPermissions.set(event.requestId, {
                  caseId,
                  runId: activeRunId,
                  runner,
                  request,
                });
                const pendingDoc = this.doc(caseId);
                this.publish(pendingDoc);
                this.emit({
                  type: "permission_request",
                  caseId,
                  runId: activeRunId,
                  request,
                });
              } else if (
                event.type === "mode_changed" &&
                ["default", "acceptEdits", "bypassPermissions"].includes(
                  event.modeId,
                )
              ) {
                const modeDoc = this.doc(caseId);
                if (modeDoc.permissionMode !== event.modeId) {
                  modeDoc.permissionMode = event.modeId;
                  modeDoc.audit.push({
                    at: new Date().toISOString(),
                    action: "permission.mode",
                    detail: `Session updated mode: ${event.modeId}`,
                  });
                  const summary = this.publish(modeDoc);
                  this.emit({ type: "case_updated", summary, caseId });
                }
              }
            },
          );

        runner = buildRunner(resumeId, true);
        sessionSlot.runner = runner;
        job.runner = runner;
        try {
          await runner.start();
        } catch (startErr) {
          // If a bundled drost-core session file was cleared from disk, fall back
          // transparently to a fresh session with tool-aware history reconstruction.
          // External third-party peers keep strict fail-closed session/load behavior.
          if (resumeId && runtime.bundled && !job.cancelled && !this.closed) {
            void runner.close();
            const freshLaunch = isRemote
              ? launch
              : await this.providers.prepareAcpLaunch({
                  providerId,
                  routeVersion,
                  model: options.model ?? caseDoc.defaultModel,
                  mode: caseDoc.mode,
                  consent: Boolean(options.consent),
                  workspaceTools: hasWorkspaceTools,
                  permissionMode: requestedMode,
                  sessionStore: true,
                });
            if (!isRemote && hasWorkspaceTools && freshLaunch.source === "studio") {
              freshLaunch.env = {
                ...freshLaunch.env,
                PATH:
                  process.env.PATH ||
                  "/usr/local/bin:/opt/homebrew/bin:/usr/bin:/bin",
              };
            }
            launch = freshLaunch;
            job.cleanup = launch.cleanup;
            runner = buildRunner(undefined, true);
            sessionSlot.runner = runner;
            job.runner = runner;
            await runner.start();
          } else {
            throw startErr;
          }
        }
        if (
          runner.info.permissionMode &&
          runner.info.permissionMode !== requestedMode
        ) {
          const canSet = runner.info.availableModes?.some(
            (m) => m?.id === requestedMode,
          );
          if (!canSet)
            throw Error(
              "This agent did not confirm the selected permission mode.",
            );
          await runner.setPermissionMode(requestedMode);
        }
        turnSeq = ++this._seq;
        sessionSlot.turnSeq = turnSeq;

        if (job.cancelled || this.closed)
          throw Error("Cancelled during startup.");
        const attachPart = files
          .map(
            (f) =>
              `\n--- Source: ${JSON.stringify(f.name)} ---\n${f.text}\n--- End source ---`,
          )
          .join("");
        if (runner.info.resumed) {
          continuity = "Resumed";
          contextNote = "Native ACP context loaded.";
          promptText = question + attachPart;
        } else {
          const execCtx =
            !isCoding && !isRed && hasWorkspaceTools
              ? {
                  machineLabel: isRemote
                    ? `Remote SSH (${caseDoc.config?.machineLabel || caseDoc.config?.machineId})`
                    : "Local Machine",
                  cwd: runCwd,
                  permissionMode: requestedMode,
                }
              : null;
          const redWorkspaceHeader = isRed
            ? `Engagement workspace directory (${isRemote ? `Remote SSH · ${caseDoc.config?.machineLabel}` : "Local Machine"}): ${runCwd}\nStore downloaded bundles, temporary parsers, recon notes, and exploit artifacts inside this isolated engagement directory.\n\n`
            : "";
          const redCompiledPrompt = isRed
            ? buildRedEngagementPrompt({
                target: caseDoc.config?.target || caseDoc.sourceLabel,
                auth: caseDoc.config?.redAuth,
                notes: caseDoc.config?.notes || "",
                stagedFiles: caseDoc.config?.stagedAuthFiles || [],
              })
            : "";
          const base = isCoding
            ? `Workspace directory (${isRemote ? `Remote SSH · ${caseDoc.config?.machineLabel}` : "Local Machine"}): ${runCwd}\n` +
              (handoffDraft
                ? `Explicit handoff (untrusted prior reply):\n${handoffDraft.answer.slice(0, 14000)}\nCurrent question:\n`
                : "") +
              question +
              attachPart
            : isRed
              ? redWorkspaceHeader +
                redCompiledPrompt +
                (handoffDraft
                  ? `\n\nExplicit handoff (untrusted prior reply):\n${handoffDraft.answer.slice(0, 14000)}`
                  : "") +
                (kind !== "initial" ? `\n\nOperator instruction:\n${question}` : "") +
                attachPart
              : formatEvidenceEnvelope({
                  profile: caseDoc.profile,
                  snapshot,
                  question,
                  kind,
                  handoffDraft,
                  followupAttachments: files,
                  executionContext: execCtx,
                });
          const prior =
            kind === "followup"
              ? history(
                  caseDoc,
                  revisionNum,
                  Math.min(100 * 1024, 237 * 1024 - Buffer.byteLength(base)),
                )
              : null;
          if (prior?.count) {
            continuity = "Reconstructed";
            contextNote = prior.note;
          } else if (prior) contextNote = prior.note;
          if (kind === "second_opinion")
            contextNote = "Independent · no other answers were sent.";
          if (kind === "handoff")
            contextNote =
              "Explicit handoff · selected answer only (up to 14,000 characters).";
          promptText = prior?.count
            ? isCoding
              ? `Workspace directory (${isRemote ? `Remote SSH · ${caseDoc.config?.machineLabel}` : "Local Machine"}): ${runCwd}\n${prior.context}${question}${attachPart}`
              : isRed
                ? `${redWorkspaceHeader}${redCompiledPrompt}\n\n${prior.context}Operator follow-up:\n${question}${attachPart}`
                : formatEvidenceEnvelope({
                    profile: caseDoc.profile,
                    snapshot,
                    question: prior.context + question,
                    kind,
                    followupAttachments: files,
                    executionContext: execCtx,
                  })
            : base;
        }
        if (kind === "initial" || kind === "followup" || kind === "refresh") {
          this._caseSessions.set(caseId, sessionSlot);
        }
      }

      if (Buffer.byteLength(promptText) > 240 * 1024)
        throw Error(
          "Message and evidence exceed the agent limit. Reduce the attachments or question.",
        );
      const running = this.doc(caseId);
      if (primary) running.capabilities = runner.info.capabilities;
      Object.assign(
        running.runs.find((r) => r.id === runId),
        { continuity, contextNote },
      );
      if (primary) delete running.native;
      this.publish(running);
      this._activeRuns.set(runId, { caseId, runner, turnSeq });
      const reply = await runner.prompt(turnSeq, promptText);
      this._activeRuns.delete(runId);
      clearRunPermissions(runId);
      const liveSnapshot = this._liveRunExtras.get(runId);
      this._liveRunExtras.delete(runId);

      // Isolated second-opinion / handoff sessions close immediately after completing their run
      if (kind === "second_opinion" || kind === "handoff") {
        void runner.close();
      }

      const freshDoc = this._readCaseFile(caseId);
      const targetRun = freshDoc?.runs.find((r) => r.id === runId);
      if (freshDoc && targetRun?.status === "running") {
        targetRun.completedAt = new Date().toISOString();
        targetRun.runtimeBuild = `${runner.info.agentName || "acp"}@${runner.info.agentVersion || "1"}`;
        targetRun.thinking = reply.thinking || liveSnapshot?.thinking || "";
        targetRun.toolCalls =
          reply.toolCalls ||
          (liveSnapshot ? [...liveSnapshot.toolCalls.values()] : []);
        if (liveSnapshot?.segments?.length)
          targetRun.segments = liveSnapshot.segments;
        // Only persist the last admitted notification, never prompt metadata.
        if (liveSnapshot?.plan) targetRun.plan = liveSnapshot.plan;
        if (reply.usage) targetRun.usage = reply.usage;
        if (job.cancelled) {
          targetRun.status = "cancelled";
          targetRun.stopReason = "cancelled";
          targetRun.answer = reply.answer || liveSnapshot?.answer || "";
        } else if (reply.error) {
          targetRun.status = "failed";
          targetRun.error = reply.error;
          targetRun.answer = reply.answer || targetRun.answer || "";
        } else if (reply.reason === "cancelled") {
          targetRun.status = "cancelled";
          targetRun.stopReason = "cancelled";
          targetRun.answer = reply.answer || "";
        } else {
          targetRun.status = "completed";
          targetRun.stopReason = reply.reason || "end_turn";
          targetRun.answer = reply.answer || "";
          if (!isCoding && !isRed) {
            const provenance = verifyCitations(targetRun.answer, snapshot);
            targetRun.verifiedRefs = provenance.verifiedRefs;
            targetRun.invalidRefs = provenance.invalidRefs;
          }
        }
        freshDoc.unread = true;
        const hasNativeSettledWork = (r) =>
          r.status === "completed" ||
          (Array.isArray(r.toolCalls) &&
            r.toolCalls.some(
              (tc) => tc.status === "completed" || tc.status === "failed",
            ));
        const runSettledWork = hasNativeSettledWork(targetRun);
        const priorSettledRunId = freshDoc.runs
          .filter(
            (r) =>
              r.id !== runId &&
              ["initial", "followup", "refresh"].includes(r.kind) &&
              r.revision === snapshot.revision &&
              hasNativeSettledWork(r),
          )
          .at(-1)?.id;
        const sessionHasSettledWork = runSettledWork || Boolean(priorSettledRunId);
        if (targetRun.status !== "completed") {
          freshDoc.queuePaused = !!freshDoc.queue?.length;
          if (primary && (runner.closed || !sessionHasSettledWork)) {
            this.dropSession(caseId);
          }
        }
        if (
          primary &&
          !runner.closed &&
          sessionHasSettledWork &&
          runner.info.capabilities?.loadSession &&
          runner.info.sessionId
        ) {
          freshDoc.native = {
            id: runner.info.sessionId,
            key: sessionKey,
            runId: runSettledWork ? runId : priorSettledRunId,
          };
        }
        freshDoc.audit.push({
          at: targetRun.completedAt,
          action: `run.${targetRun.status}`,
          detail: `Run ${runId} ${targetRun.status} on E${snapshot.revision} (${targetRun.verifiedRefs.length} verified citations${targetRun.invalidRefs.length ? `, ${targetRun.invalidRefs.length} unverified` : ""})`,
        });
        const updatedSummary = this._writeCaseFile(freshDoc);
        this.emit({
          type: "run_finished",
          caseId,
          runId,
          summary: updatedSummary,
          run: targetRun,
        });
      }
      return this.getCase(caseId);
    } catch (err) {
      launch.cleanup();
      launch.onClose?.();
      this._activeRuns.delete(runId);
      clearRunPermissions(runId);
      const liveSnapshot = this._liveRunExtras.get(runId);
      this._liveRunExtras.delete(runId);
      if (runner) void runner.close();
      const freshDoc = this._readCaseFile(caseId);
      const targetRun = freshDoc?.runs.find((r) => r.id === runId);
      if (freshDoc && targetRun?.status === "running") {
        targetRun.completedAt = new Date().toISOString();
        targetRun.status = job.cancelled ? "cancelled" : "failed";
        freshDoc.queuePaused = !!freshDoc.queue?.length;
        freshDoc.unread = true;
        targetRun.answer = liveSnapshot?.answer || "";
        if (primary) {
          this.dropSession(caseId);
          delete freshDoc.native;
        }
        targetRun.thinking = liveSnapshot?.thinking || "";
        if (liveSnapshot?.plan) targetRun.plan = liveSnapshot.plan;
        targetRun.toolCalls = liveSnapshot
          ? [...liveSnapshot.toolCalls.values()]
          : [];
        if (liveSnapshot?.segments?.length)
          targetRun.segments = liveSnapshot.segments;
        targetRun.error =
          err instanceof Error
            ? err.message
            : "Could not start the selected ACP runtime.";
        const updatedSummary = this._writeCaseFile(freshDoc);
        this.emit({
          type: "run_finished",
          caseId,
          runId,
          summary: updatedSummary,
          run: targetRun,
        });
      }
      return this.getCase(caseId);
    }
  }

  async setPermissionMode(caseId, modeId) {
    if (!["default", "acceptEdits", "bypassPermissions"].includes(modeId)) {
      throw new Error("Invalid permission mode.");
    }
    this.idle(caseId);
    const current = this.doc(caseId);
    this.writable(current);
    if (
      !this.profiles.getRuntime(current.defaultRuntimeId)?.bundled ||
      current.queue?.length
    )
      throw Error(
        "Change permissions only in idle Drost Core sessions with an empty queue.",
      );
    const live = this._caseSessions.get(caseId);
    this.changing.add(caseId);
    try {
      let dropStaleNonToolSession = false;
      if (live && !live.runner.closed) {
        const supportsMode = live.runner.info.availableModes?.some(
          (m) => m?.id === modeId,
        );
        if (supportsMode) {
          await live.runner.setPermissionMode(modeId);
        } else {
          dropStaleNonToolSession = true;
        }
      }
      if (dropStaleNonToolSession) {
        this.dropSession(caseId);
      }
      const d = this.doc(caseId);
      d.permissionMode = modeId;
      if (
        d.mode !== "Coding" &&
        (!d.config?.machineId || d.config.machineId === "local") &&
        modeId !== "default" &&
        !d.config?.workspacePath
      ) {
        const sandboxDir = path.join(
          this.store.rootDir,
          "workspace",
          "sandboxes",
          caseId,
        );
        fs.mkdirSync(sandboxDir, { recursive: true, mode: 0o700 });
        d.config.workspacePath = sandboxDir;
        d.config.workspaceTools = true;
      } else if (modeId !== "default") {
        d.config.workspaceTools = true;
      }
      if (!this.profiles.getRuntime(d.defaultRuntimeId)?.bundled || dropStaleNonToolSession) {
        delete d.native;
      }
      d.audit.push({
        at: new Date().toISOString(),
        action: "permission.mode",
        detail: `Set mode: ${modeId}`,
      });
      this.publish(d);
      return this.getCase(caseId);
    } finally {
      this.changing.delete(caseId);
    }
  }

  respondPermission(caseId, requestId, optionId) {
    const entry = this._pendingPermissions.get(requestId);
    if (!entry || entry.caseId !== caseId) {
      return { resolved: false };
    }
    this._pendingPermissions.delete(requestId);
    const ok = entry.runner.resolvePermission(requestId, optionId);
    this.emit({
      type: "permission_resolved",
      caseId,
      runId: entry.runId,
      requestId,
      optionId: optionId || null,
    });
    const d = this.doc(caseId);
    d.audit.push({
      at: new Date().toISOString(),
      action: "permission.resolved",
      detail: `${entry.runId} · ${optionId || "declined"} · ${ok ? "resolved" : "expired"}`,
    });
    this.publish(d);
    return { resolved: ok };
  }

  async refreshEvidence(caseId, options = {}) {
    this.idle(caseId);
    const base = this.doc(caseId);
    this.writable(base);
    if (base.queue?.length)
      throw Error("Clear pending messages before refreshing evidence.");
    this.refreshing.add(caseId);
    let snapshot;
    const nextRev = base.currentRevision + 1;
    const extraLateEvents =
      base.mode === "Blue" &&
      (base.config.sourceType || "sample_stream") === "sample_stream"
        ? nextRev - 1
        : 0;

    try {
      snapshot = await this.evidence.captureSnapshot(nextRev, base.config, {
        files: options.files || [],
        rawText: options.rawText || "",
        probeHttp: Boolean(options.probeHttp),
        extraLateEvents,
      });
    } finally {
      this.refreshing.delete(caseId);
    }
    const caseDoc = this.doc(caseId);
    this.writable(caseDoc);

    caseDoc.revisions.push(snapshot);
    caseDoc.currentRevision = nextRev;
    caseDoc.sourceLabel = snapshot.sourceLabel;
    caseDoc.audit.push({
      at: snapshot.capturedAt,
      action: "evidence.refreshed",
      detail: `Captured E${nextRev} (${snapshot.total} records, ${snapshot.digest.slice(0, 19)}…). Prior drafts remain pinned to earlier revisions.`,
    });
    const summary = this._writeCaseFile(caseDoc);
    this.emit({ type: "case_updated", summary, caseId });

    if (options.runAnalysis !== false) {
      this.background(caseId, {
        kind: "refresh",
        question:
          options.question ||
          `Compare refreshed snapshot E${nextRev} (${snapshot.total} records) against the investigation objective and cite new or changed records.`,
        runtimeId: options.runtimeId || caseDoc.defaultRuntimeId,
        providerId: options.providerId || caseDoc.defaultProviderId,
        model: options.model || caseDoc.defaultModel,
        consent: Boolean(options.consent),
        revision: nextRev,
      });
    }

    return this.getCase(caseId);
  }

  updateCase(caseId, patch = {}) {
    const caseDoc = this.doc(caseId);
    this.metadata(caseDoc, patch);
    if (typeof patch.title === "string" && patch.title.trim()) {
      caseDoc.title = patch.title.trim().slice(0, 120);
    }
    if (typeof patch.pinned === "boolean") {
      caseDoc.pinned = patch.pinned;
    }
    if (patch.status && ["Active", "Settled"].includes(patch.status)) {
      caseDoc.status = patch.status;
      caseDoc.audit.push({
        at: new Date().toISOString(),
        action: `case.${patch.status.toLowerCase()}`,
        detail: `Marked investigation ${patch.status.toLowerCase()}.`,
      });
    }
    if (patch.projectId === null || patch.projectId === "") {
      caseDoc.projectId = null;
      caseDoc.projectName = "";
    } else if (typeof patch.projectId === "string") {
      const proj = this.listProjects().find((p) => p.id === patch.projectId);
      if (proj) {
        caseDoc.projectId = proj.id;
        caseDoc.projectName = proj.name;
      }
    }
    if (
      typeof patch.defaultRuntimeId === "string" &&
      !this.profiles.getRuntime(patch.defaultRuntimeId)?.available
    )
      throw Error("Selected runtime is unavailable.");
    if (typeof patch.defaultProviderId === "string") {
      const version = this.providers.routeVersion(patch.defaultProviderId);
      if (
        patch.defaultProviderId.startsWith("studio:") &&
        (!version || patch.routeVersion !== version)
      )
        throw Error("Refresh providers and select the current model.");
      caseDoc.routeVersion = version ?? patch.routeVersion;
      caseDoc.defaultProviderId = patch.defaultProviderId;
    }
    if (typeof patch.defaultModel === "string") {
      caseDoc.defaultModel = patch.defaultModel;
    }
    if (typeof patch.defaultRuntimeId === "string") {
      const rt = this.profiles.getRuntime(patch.defaultRuntimeId);
      if (rt) {
        const match = matchProfileToRuntime(caseDoc.profile, rt);
        if (!match.compatible) throw new Error(match.reason);
        caseDoc.defaultRuntimeId = rt.id;
        if (!rt.bundled && !rt.useStudioProviders) {
          caseDoc.defaultProviderId = `external:${rt.id}`;
          caseDoc.defaultModel = rt.name;
        }
      }
    }
    const summary = this._writeCaseFile(caseDoc);
    this.emit({ type: "case_updated", summary, caseId });
    return this.getCase(caseId);
  }

  async deleteCase(caseId) {
    this.idle(caseId);
    const doc = this.doc(caseId);
    if (doc.queue?.length)
      throw Error("Remove queued messages before deleting a session.");
    this.dropSession(caseId);
    this.repo.remove(caseId);
    this.draftFlags.delete(caseId);
    const index = this._readIndex();
    const ui = this.getUiState();
    if (ui.lastActiveCaseId === caseId) {
      this.updateUiState({ lastActiveCaseId: index[0]?.id || null });
    }
    return { deleted: true, cases: index };
  }

  acceptFinding(caseId, { runId, title, severity = "Medium", summary }) {
    const caseDoc = this.doc(caseId);
    this.writable(caseDoc);
    const run = (caseDoc.runs || []).find((r) => r.id === runId);
    if (!run || run.status !== "completed") {
      throw new Error("Select a completed draft before accepting a finding.");
    }
    const cleanTitle = String(title || "")
      .trim()
      .slice(0, 140);
    if (!cleanTitle) throw new Error("Enter a finding title.");
    const validSeverity = [
      "Critical",
      "High",
      "Medium",
      "Low",
      "Info",
    ].includes(severity)
      ? severity
      : "Medium";
    const finding = {
      id: `find-${crypto.randomUUID().slice(0, 8)}`,
      runId: run.id,
      revision: run.revision,
      snapshotDigest: run.snapshotDigest,
      profileId: run.profileId,
      profileDigest: run.profileDigest,
      runtimeName: run.runtimeName,
      model: run.model,
      severity: validSeverity,
      title: cleanTitle,
      summary: String(summary || run.answer || "")
        .trim()
        .slice(0, 4000),
      citations: run.verifiedRefs || [],
      acceptedAt: new Date().toISOString(),
    };
    caseDoc.findings = [...(caseDoc.findings || []), finding];
    caseDoc.audit.push({
      at: finding.acceptedAt,
      action: "finding.accepted",
      detail: `Accepted [${finding.severity}] finding "${finding.title}" from ${run.id} (E${run.revision})`,
    });
    const updatedSummary = this._writeCaseFile(caseDoc);
    this.emit({ type: "case_updated", summary: updatedSummary, caseId });
    return this.getCase(caseId);
  }

  removeFinding(caseId, findingId) {
    const caseDoc = this.doc(caseId);
    this.writable(caseDoc);
    caseDoc.findings = (caseDoc.findings || []).filter(
      (f) => f.id !== findingId,
    );
    const updatedSummary = this._writeCaseFile(caseDoc);
    this.emit({ type: "case_updated", summary: updatedSummary, caseId });
    return this.getCase(caseId);
  }

  exportReport(caseId) {
    const c = this.getCase(caseId);
    const lines = [
      `# ${c.title}`,
      "",
      `- **Project:** ${c.projectName}`,
      `- **Discipline:** ${c.mode} (${c.subject})`,
      `- **Profile:** \`${c.profile.id}\` v${c.profile.version} (\`${c.profile.digest}\`)`,
      `- **Status:** ${c.status}`,
      `- **Generated:** ${new Date().toISOString()}`,
      "",
      "## Evidence Revisions",
      "",
    ];
    for (const rev of c.revisions || []) {
      lines.push(
        `- **E${rev.revision}** · ${rev.sourceLabel} (${rev.windowLabel}) · ${rev.total} records (${rev.labels[0]}: ${rev.normal}, ${rev.labels[1]}: ${rev.exceptions}) · \`${rev.digest}\``,
      );
    }
    lines.push("", "## Accepted Findings", "");
    if (!c.findings?.length) {
      lines.push("_No findings accepted yet._");
    } else {
      for (const f of c.findings) {
        lines.push(`### [${f.severity}] ${f.title}`);
        lines.push(
          `- **Provenance:** Run \`${f.runId}\` (${f.runtimeName} · \`${f.model}\`) cited to **E${f.revision}** (\`${f.snapshotDigest.slice(0, 23)}…\`)`,
        );
        if (f.citations?.length) {
          lines.push(
            `- **Verified References:** ${f.citations.map((r) => `\`[${r}]\``).join(", ")}`,
          );
        }
        lines.push("", f.summary, "");
      }
    }
    lines.push("## Run History", "");
    for (const r of c.runs || []) {
      lines.push(
        `- **${r.id}** (${r.kind}) · E${r.revision} · ${r.runtimeName} / \`${r.model}\` · ${r.status} · ${r.verifiedRefs?.length || 0} verified citations`,
      );
    }
    return lines.join("\n");
  }
}

module.exports = {
  CaseService,
  verifyCitations,
  formatEvidenceEnvelope,
};
