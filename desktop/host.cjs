const { app, dialog, safeStorage } = require("electron");
const path = require("node:path");
const os = require("node:os");
const { pathToFileURL } = require("node:url");
const {
  resolveBundledRuntime,
  resolveRuntimeForArch,
} = require("./runtime-resolver.cjs");
const { HostStore } = require("./store.cjs");
const { CredentialService } = require("./credentials.cjs");
const { ProviderService } = require("./providers.cjs");
const { SshMachineService } = require("./ssh.cjs");
const {
  ProfileRegistry,
  ALL_CAPABILITIES,
  matchProfileToRuntime,
} = require("./profiles.cjs");
const {
  EvidenceService,
  SAMPLE_STREAMS,
  SAMPLE_RANGES,
  SAMPLE_RANGES_UTC,
} = require("./evidence.cjs");
const { CaseService } = require("./cases.cjs");

function sanitizeError(err) {
  const code = typeof err?.code === "string" ? err.code : "operation_failed";
  const rawMsg =
    err instanceof Error && typeof err.message === "string"
      ? err.message
      : "Operation could not be completed.";
  // Redact any accidental bearer/key-like substrings
  const message = rawMsg
    .replace(/\b(sk-[A-Za-z0-9_-]{8,}|Bearer\s+\S+)\b/gi, "[redacted]")
    .slice(0, 320);
  return { ok: false, error: { code, message } };
}

function bind(wc, file, channel, handler) {
  const expected = pathToFileURL(file).href;
  wc.ipc.handle(channel, async (event, ...args) => {
    if (
      !event.senderFrame ||
      event.senderFrame !== wc.mainFrame ||
      event.senderFrame.url.split("?")[0] !== expected
    ) {
      throw new Error("Invalid window");
    }
    try {
      const data = await handler(...args);
      return { ok: true, data };
    } catch (err) {
      return sanitizeError(err);
    }
  });
}

function createStudioBackend({
  stateDir,
  isPackaged = false,
  resourcesPath = "",
  studioRoot = path.resolve(__dirname, ".."),
  homeDir = os.homedir(),
  safeStorageAdapter = null,
  emit = () => {},
}) {
  const store = new HostStore(stateDir);
  const getRuntime = () =>
    resolveBundledRuntime({
      isPackaged,
      resourcesPath,
      studioRoot,
      homeDir,
    });

  const credentials = new CredentialService(store, safeStorageAdapter);
  const machines = new SshMachineService({
    store,
    credentials,
    getRuntimeForArch: (arch) =>
      resolveRuntimeForArch(arch, {
        isPackaged,
        resourcesPath,
        studioRoot,
        homeDir,
      }),
    getHomeDir: () => homeDir,
  });
  const providers = new ProviderService(
    store,
    credentials,
    getRuntime,
    () => homeDir,
  );
  const profiles = new ProfileRegistry(store, getRuntime);
  const evidence = new EvidenceService(store, credentials, () => machines);
  const cases = new CaseService({
    store,
    profiles,
    providers,
    evidence,
    machines,
    getHomeDir: () => homeDir,
    emit,
  });

  async function selfTestRuntime(runtimeId = "drost-core") {
    const rt = profiles.getRuntime(runtimeId);
    if (!rt || !rt.available || !rt.executablePath) {
      throw new Error("Selected runtime executable is not available.");
    }
    const { AcpSessionRunner } = await import("./acp.mjs");
    const args = rt.bundled ? ["--offline"] : rt.args || [];
    const runner = new AcpSessionRunner(
      rt.executablePath,
      os.tmpdir(),
      {
        args,
        env: rt.bundled ? {} : { PATH: process.env.PATH || "/usr/bin:/bin" },
        expectFirstParty: Boolean(rt.bundled),
        runtimeId: rt.id,
        runtimeName: rt.name,
        timeoutMs: 15000,
      },
      () => {},
    );
    try {
      const info = await runner.start();
      if (rt.bundled) {
        const turn1 = await runner.prompt(1, "Diagnostic self-test turn 1");
        const turn2 = await runner.prompt(2, "Diagnostic self-test turn 2");
        if (
          turn1.error ||
          turn2.error ||
          !/turn 1\./.test(turn1.answer || "") ||
          !/turn 2\./.test(turn2.answer || "")
        ) {
          throw new Error(
            "Bundled Rust ACP diagnostic response did not match expected turn sequence.",
          );
        }
        return {
          ok: true,
          runtimeId: rt.id,
          agentName: info.agentName,
          agentVersion: info.agentVersion,
          source: rt.source,
          detail: `Verified ACP v1 handshake + 2 multi-turn kernel round-trips (${info.agentName}@${info.agentVersion}).`,
        };
      }
      return {
        ok: true,
        runtimeId: rt.id,
        agentName: info.agentName,
        agentVersion: info.agentVersion,
        source: rt.source,
        detail: `ACP v1 ${info.agentName}@${info.agentVersion} · native load ${info.capabilities?.loadSession ? "available" : "unavailable"} · ${info.availableModes?.length || 0} permission modes. Protocol check only, not profile conformance.`,
      };
    } finally {
      await runner.close();
    }
  }

  async function bootstrap() {
    const providerData = await providers.listAll();
    // Snapshot only after discovery: runs can finish or be deleted while it waits.
    const projects = cases.listProjects(),
      caseList = cases.listCases();
    const ui = cases.getUiState();
    const activeId =
      (ui.lastActiveCaseId &&
      caseList.some((c) => c.id === ui.lastActiveCaseId && !c.archived)
        ? ui.lastActiveCaseId
        : caseList.find((c) => !c.archived)?.id) || null;
    const activeCase = activeId ? cases.getCase(activeId) : null;
    const profileList = profiles.listProfiles();
    const runtimeList = profiles.listRuntimes();

    return {
      version: "0.1.0-alpha",
      ui: { ...ui, lastActiveCaseId: activeId },
      runtime: getRuntime(),
      machines: machines.listMachines(),
      projects,
      cases: caseList,
      activeCase,
      providers: providerData,
      credentials: credentials.status(false),
      profiles: profileList,
      runtimes: runtimeList,
      capabilities: ALL_CAPABILITIES,
      connectors: evidence.getConnectorsConfig(),
      constants: {
        sampleStreams: SAMPLE_STREAMS,
        sampleRanges: SAMPLE_RANGES,
        sampleRangesUtc: SAMPLE_RANGES_UTC,
      },
    };
  }

  return {
    store,
    credentials,
    machines,
    providers,
    profiles,
    evidence,
    cases,
    getRuntime,
    selfTestRuntime,
    bootstrap,
    matchProfileToRuntime,
  };
}

function setup(win, entry) {
  const wc = win.webContents;
  const stateDir = path.join(app.getPath("userData"), "studio-state");
  const emit = (event) => {
    if (!wc.isDestroyed()) {
      wc.send("studio:event", event);
    }
  };

  const backend = createStudioBackend({
    stateDir,
    isPackaged: app.isPackaged,
    resourcesPath: process.resourcesPath,
    studioRoot: path.resolve(__dirname, ".."),
    homeDir: os.homedir(),
    safeStorageAdapter: safeStorage,
    emit,
  });

  // A quit may also destroy the webContents first. Both paths join the same shutdown.
  const teardown = () =>
    backend.cases.shutdown().catch(() => {
      console.error(
        "Studio could not finish closing its workspace. Check recovery on next launch.",
      );
    });
  // Reloading the renderer does not destroy the owner of live sessions.
  // The host still tears down all children on actual close or quit.
  wc.once("destroyed", teardown);
  app.once("before-quit", (event) => {
    event.preventDefault();
    const deadline = setTimeout(() => app.quit(), 4000);
    teardown().then(() => {
      clearTimeout(deadline);
      app.quit();
    });
  });

  const handle = (name, fn) => bind(wc, entry, `studio:${name}`, fn);

  // Bootstrap & UI State
  handle("bootstrap", () => backend.bootstrap());
  handle("ui:update", (patch) => backend.cases.updateUiState(patch || {}));
  handle("pickDirectory", async () => {
    const result = await dialog.showOpenDialog(win, {
      title: "Select workspace folder",
      buttonLabel: "Open Folder",
      properties: ["openDirectory", "createDirectory"],
    });
    if (result.canceled || !result.filePaths?.length) {
      return { canceled: true, path: null };
    }
    const chosen = result.filePaths[0];
    require("./files.cjs").grantNativeFolder(backend.cases, chosen);
    backend.evidence.recordRecentWorkspace(chosen);
    return { canceled: false, path: chosen };
  });

  // Projects
  handle("projects:create", (name) => backend.cases.createProject(name));
  handle("projects:rename", (id, name) =>
    backend.cases.renameProject(id, name),
  );
  handle("projects:delete", (id) => backend.cases.deleteProject(id));

  // Cases & Investigation Runs
  handle("cases:list", () => backend.cases.listCases());
  handle("cases:get", (id) => backend.cases.getCase(id));
  const c = backend.cases;
  const notices = new Map();
  handle("workspace", async (op, id, a, b, x) => {
    switch (op) {
      case "catalog":
        return require("./catalog.cjs").catalog(c, id, a, b);
      case "draft":
        return c.saveDraft(id, a, b);
      case "read":
        c.visit(id, false);
        return;
      case "visit":
        return c.visit(id);
      case "submit":
        return c.submit(id, a);
      case "queue":
        return c.queueAction(id, a, b, x);
      case "branch":
        return c.branch(id, a, b);
      case "fresh":
        return c.fresh(id);
      case "search":
        return c.repo.search(String(id || "").slice(0, 200));
      case "usage":
        return c.repo.usage();
      case "review":
        return require("./review.cjs").review(c, id, a, b, win);
      case "files":
        return require("./files.cjs").files(c, id, a, b, win);
      case "transfer":
        return require("./transfer.cjs").transfer(c, id, a, win);
      case "relocate": {
        const curDoc = c.doc(id);
        if (curDoc.config?.machineId && curDoc.config.machineId !== "local") {
          if (!a || typeof a !== "string") {
            throw Error("Select a remote folder in the Folder Browser.");
          }
          return c.fresh(id, a, b || curDoc.config.machineId);
        }
        if (typeof a === "string" && a.trim()) {
          return c.fresh(id, a.trim(), b || "local");
        }
        const answer = await dialog.showOpenDialog(win, {
          title:
            "Use a new working folder • starts fresh context, no files are moved",
          properties: ["openDirectory"],
        });
        if (answer.canceled) return null;
        return c.fresh(id, answer.filePaths[0], "local");
      }
      case "notify": {
        const { Notification } = require("electron");
        const d = c.getCase(id);
        if (
          !Notification.isSupported() ||
          d.muted ||
          d.archived ||
          Date.parse(d.snoozedUntil) > Date.now()
        )
          return;
        const pending = d.pendingPermissions?.length;
        const msg = new Notification({
          title: "Drost Studio",
          body: pending
            ? "A conversation needs approval."
            : d.runs.at(-1)?.status === "completed"
              ? "A reply is ready."
              : "A conversation needs attention.",
          silent: !a,
        });
        notices.get(id)?.close();
        notices.set(id, msg);
        msg.on("close", () => {
          if (notices.get(id) === msg) notices.delete(id);
        });
        msg.on("click", () => {
          if (!win.isDestroyed()) {
            win.show();
            win.focus();
            emit({ type: "navigate", caseId: id });
          }
        });
        msg.show();
        return;
      }
      default:
        throw Error("Unknown workspace operation.");
    }
  });
  handle("cases:previewEvidence", (config, options) =>
    backend.cases.previewSetupEvidence(config || {}, options || {}),
  );
  handle("cases:create", (input) => backend.cases.createCase(input || {}));
  handle("cases:startRun", (caseId, options) => {
    const d = c.doc(caseId);
    c.idle(caseId);
    c.writable(d);
    if (d.queue?.length) throw Error("Finish queued messages first.");
    c.background(caseId, { ...options, operationId: undefined });
    return c.getCase(caseId);
  });
  handle("cases:stopRun", (caseId, runId) =>
    backend.cases.stopRun(caseId, runId),
  );
  handle("cases:setPermissionMode", (caseId, modeId) =>
    backend.cases.setPermissionMode(caseId, modeId),
  );
  handle("cases:respondPermission", (caseId, requestId, optionId) =>
    backend.cases.respondPermission(caseId, requestId, optionId),
  );
  handle("cases:refreshEvidence", (caseId, options) =>
    backend.cases.refreshEvidence(caseId, options || {}),
  );
  handle("cases:update", (caseId, patch) =>
    backend.cases.updateCase(caseId, patch || {}),
  );
  handle("cases:delete", (caseId) => backend.cases.deleteCase(caseId));
  handle("cases:acceptFinding", (caseId, payload) =>
    backend.cases.acceptFinding(caseId, payload || {}),
  );
  handle("cases:removeFinding", (caseId, findingId) =>
    backend.cases.removeFinding(caseId, findingId),
  );
  handle("cases:exportReport", (caseId) => backend.cases.exportReport(caseId));

  // Settings: Credential Storage
  handle("credentials:status", (probe) =>
    backend.credentials.status(Boolean(probe)),
  );
  handle("credentials:select", (backendName) =>
    backend.credentials.selectBackend(backendName),
  );
  handle("credentials:createPassphrase", (passphrase) =>
    backend.credentials.createPassphrase(passphrase),
  );
  handle("credentials:unlock", (passphrase) =>
    backend.credentials.unlock(passphrase),
  );
  handle("credentials:lock", () => backend.credentials.lock());

  // Settings: Model Providers
  handle("providers:list", () => backend.providers.listAll());
  handle("providers:probe", (payload) =>
    backend.providers.probe(payload || {}),
  );
  handle("providers:add", (payload) => backend.providers.add(payload || {}));
  handle("providers:test", (name) => backend.providers.test(name));
  handle("providers:updateModel", (name, model) =>
    backend.providers.updateModel(name, model),
  );
  handle("providers:updateLimits", (name, limits) =>
    backend.providers.updateLimits(name, limits || {}),
  );
  handle("providers:replaceKey", (name, apiKey) =>
    backend.providers.replaceKey(name, apiKey),
  );
  handle("providers:remove", (name) => backend.providers.remove(name));
  handle("providers:updateRoles", (roles) =>
    backend.providers.updateRoles(roles || {}),
  );

  // Settings: Portable Profiles & Runtimes
  handle("profiles:list", () => ({
    profiles: backend.profiles.listProfiles(),
    runtimes: backend.profiles.listRuntimes(),
    capabilities: ALL_CAPABILITIES,
  }));
  handle("profiles:add", (rawJson) =>
    backend.profiles.addCustomProfile(rawJson),
  );
  handle("profiles:remove", (id, version) =>
    backend.profiles.removeCustomProfile(id, version),
  );
  handle("runtimes:add", (payload) =>
    backend.profiles.addExternalRuntime(payload || {}),
  );
  handle("runtimes:remove", (id) => backend.profiles.removeExternalRuntime(id));
  handle("runtimes:selfTest", (id) => backend.selfTestRuntime(id));

  // Settings & New Session: Execution Machines (OpenSSH + Folder Browser)
  handle("machines:list", () => backend.machines.listMachines());
  handle("machines:add", (payload) =>
    backend.machines.addMachine(payload || {}),
  );
  handle("machines:update", (id, patch) =>
    backend.machines.updateMachine(id, patch || {}),
  );
  handle("machines:remove", (id) => backend.machines.removeMachine(id));
  handle("machines:test", (id, options) =>
    backend.machines.testMachine(id, options || {}),
  );
  handle("machines:provision", (id) =>
    backend.machines.ensureRemoteRuntime(id),
  );
  handle("machines:browseDir", (machineId, dirPath) =>
    backend.machines.browseDirectory(machineId, dirPath || ""),
  );
  handle("machines:mkdir", (machineId, parentPath, folderName) =>
    backend.machines.createDirectory(machineId, parentPath || "", folderName),
  );

  // Settings: Connectors & Scope Presets
  handle("connectors:get", () => backend.evidence.getConnectorsConfig());
  handle("connectors:saveSplunk", (payload) =>
    backend.evidence.saveSplunkConnector(payload || {}),
  );
  handle("connectors:removeSplunk", () =>
    backend.evidence.removeSplunkConnector(),
  );
  handle("connectors:testSplunk", () => backend.evidence.testSplunkConnector());
  handle("connectors:saveTarget", (payload) =>
    backend.evidence.saveTargetPreset(payload || {}),
  );
  handle("connectors:removeTarget", (subject, value) =>
    backend.evidence.removeTargetPreset(subject, value),
  );
  handle("connectors:saveLogin", (payload) =>
    backend.evidence.saveLoginProfile(payload || {}),
  );

  return backend;
}

module.exports = { setup, createStudioBackend };
