const { contextBridge, ipcRenderer } = require("electron");

const invoke = (channel, ...args) =>
  ipcRenderer.invoke(`studio:${channel}`, ...args);

contextBridge.exposeInMainWorld("studio", {
  workspace: (op, ...args) => invoke("workspace", op, ...args),
  bootstrap: () => invoke("bootstrap"),
  updateUi: (patch) => invoke("ui:update", patch),
  pickDirectory: () => invoke("pickDirectory"),

  createProject: (name) => invoke("projects:create", name),
  renameProject: (id, name) => invoke("projects:rename", id, name),
  deleteProject: (id) => invoke("projects:delete", id),

  listCases: () => invoke("cases:list"),
  getCase: (caseId) => invoke("cases:get", caseId),
  previewEvidence: (config, options) =>
    invoke("cases:previewEvidence", config, options),
  createCase: (input) => invoke("cases:create", input),
  startRun: (caseId, options) => invoke("cases:startRun", caseId, options),
  stopRun: (caseId, runId) => invoke("cases:stopRun", caseId, runId),
  setPermissionMode: (caseId, modeId) =>
    invoke("cases:setPermissionMode", caseId, modeId),
  respondPermission: (caseId, requestId, optionId) =>
    invoke("cases:respondPermission", caseId, requestId, optionId),
  refreshEvidence: (caseId, options) =>
    invoke("cases:refreshEvidence", caseId, options),
  updateCase: (caseId, patch) => invoke("cases:update", caseId, patch),
  deleteCase: (caseId) => invoke("cases:delete", caseId),
  acceptFinding: (caseId, payload) =>
    invoke("cases:acceptFinding", caseId, payload),
  removeFinding: (caseId, findingId) =>
    invoke("cases:removeFinding", caseId, findingId),
  exportReport: (caseId) => invoke("cases:exportReport", caseId),

  credentialsStatus: (probe = false) => invoke("credentials:status", probe),
  selectCredentialBackend: (backend) => invoke("credentials:select", backend),
  createPassphrase: (passphrase) =>
    invoke("credentials:createPassphrase", passphrase),
  unlockCredentials: (passphrase) => invoke("credentials:unlock", passphrase),
  lockCredentials: () => invoke("credentials:lock"),

  listProviders: () => invoke("providers:list"),
  probeProvider: (payload) => invoke("providers:probe", payload),
  addProvider: (payload) => invoke("providers:add", payload),
  testProvider: (name) => invoke("providers:test", name),
  updateProviderModel: (name, model) =>
    invoke("providers:updateModel", name, model),
  updateProviderLimits: (name, limits) =>
    invoke("providers:updateLimits", name, limits),
  replaceProviderKey: (name, apiKey) =>
    invoke("providers:replaceKey", name, apiKey),
  removeProvider: (name) => invoke("providers:remove", name),
  updateRoles: (roles) => invoke("providers:updateRoles", roles),

  listProfiles: () => invoke("profiles:list"),
  addProfile: (rawJson) => invoke("profiles:add", rawJson),
  removeProfile: (id, version) => invoke("profiles:remove", id, version),
  addRuntime: (payload) => invoke("runtimes:add", payload),
  removeRuntime: (id) => invoke("runtimes:remove", id),
  selfTestRuntime: (id) => invoke("runtimes:selfTest", id),

  listMachines: () => invoke("machines:list"),
  addMachine: (payload) => invoke("machines:add", payload),
  updateMachine: (id, patch) => invoke("machines:update", id, patch),
  removeMachine: (id) => invoke("machines:remove", id),
  testMachine: (id, options) => invoke("machines:test", id, options),
  provisionMachine: (id) => invoke("machines:provision", id),
  browseDirectory: (machineId, dirPath) =>
    invoke("machines:browseDir", machineId, dirPath),
  createDirectory: (machineId, parentPath, folderName) =>
    invoke("machines:mkdir", machineId, parentPath, folderName),

  getConnectors: () => invoke("connectors:get"),
  saveSplunk: (payload) => invoke("connectors:saveSplunk", payload),
  removeSplunk: () => invoke("connectors:removeSplunk"),
  testSplunk: () => invoke("connectors:testSplunk"),
  saveTarget: (payload) => invoke("connectors:saveTarget", payload),
  removeTarget: (subject, value) =>
    invoke("connectors:removeTarget", subject, value),
  saveLogin: (payload) => invoke("connectors:saveLogin", payload),

  watch: (callback) => {
    const handler = (_event, data) => callback(data);
    ipcRenderer.on("studio:event", handler);
    return () => ipcRenderer.removeListener("studio:event", handler);
  },
});
