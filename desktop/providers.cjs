const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const net = require("node:net");
const crypto = require("node:crypto");
const { execFile } = require("node:child_process");
const {
  resolveTessRelayTarget,
  resolveStudioRelayTarget,
} = require("./llm-relay.cjs");

const PROVIDERS_FILE = "settings/providers.json";
const CATALOGS_FILE = "settings/provider-catalogs.json";

const NON_CHAT_MODEL_TOKENS = [
  "embedding",
  "embed-",
  "e5-",
  "bge-",
  "text2vec",
  "moderation",
  "whisper",
  "tts-",
  "dall-e",
  "gpt-image",
  "sora",
  "babbage",
  "davinci-002",
  "realtime",
  "transcribe",
  "audio-preview",
  "imagen",
  "veo",
  "rerank",
];

const DEFAULT_BASE_URLS = {
  openai: "https://api.openai.com/v1",
  anthropic: "https://api.anthropic.com/v1",
  google: "https://generativelanguage.googleapis.com/v1beta/openai",
};

class ProviderError extends Error {
  constructor(code, message, detail = {}) {
    super(message || code);
    this.code = code;
    this.detail = detail;
  }
}

function isChatModelId(modelId) {
  const clean = String(modelId || "")
    .trim()
    .toLowerCase();
  if (!clean || clean === "aqa") return false;
  return !NON_CHAT_MODEL_TOKENS.some((tok) => clean.includes(tok));
}

function isValidProfileName(name) {
  return (
    typeof name === "string" &&
    /^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/.test(name) &&
    !name.toLowerCase().startsWith("embeddings-")
  );
}

function isValidModelId(model) {
  return (
    typeof model === "string" &&
    model.trim().length > 0 &&
    model.trim().length <= 200 &&
    /^[A-Za-z0-9._:/-]+$/.test(model.trim())
  );
}

function parseOptionalTokenLimit(raw, label, min, max) {
  if (raw === undefined || raw === null || raw === "") return null;
  const text = typeof raw === "string" ? raw.trim().replace(/[,_\s]/g, "") : raw;
  if (text === "") return null;
  const num = Number(text);
  if (!Number.isInteger(num) || num < min || num > max) {
    throw new ProviderError(
      "invalid_configuration",
      `${label} must be a whole number between ${min.toLocaleString("en-US")} and ${max.toLocaleString("en-US")} tokens (or left blank for automatic).`,
    );
  }
  return num;
}

function normalizeTokenLimits(input = {}) {
  const maxContextLength = parseOptionalTokenLimit(
    input.max_context_length,
    "Context window",
    8_000,
    100_000_000,
  );
  const maxOutputTokens = parseOptionalTokenLimit(
    input.max_output_tokens,
    "Max output tokens",
    256,
    1_000_000,
  );
  const compactionThresholdTokens = parseOptionalTokenLimit(
    input.compaction_threshold_tokens,
    "Compaction threshold",
    10_000,
    100_000_000,
  );
  if (
    maxContextLength !== null &&
    maxOutputTokens !== null &&
    maxOutputTokens > maxContextLength
  ) {
    throw new ProviderError(
      "invalid_configuration",
      "Max output tokens cannot exceed the context window.",
    );
  }
  if (
    maxContextLength !== null &&
    compactionThresholdTokens !== null &&
    compactionThresholdTokens > maxContextLength
  ) {
    throw new ProviderError(
      "invalid_configuration",
      "Compaction threshold cannot exceed the context window.",
    );
  }
  return {
    max_context_length: maxContextLength,
    max_output_tokens: maxOutputTokens,
    compaction_threshold_tokens: compactionThresholdTokens,
  };
}

function buildRustLimitFields(rec) {
  const out = {};
  if (Number.isInteger(rec?.max_context_length) && rec.max_context_length > 0) {
    out.maxContextLength = rec.max_context_length;
  }
  if (Number.isInteger(rec?.max_output_tokens) && rec.max_output_tokens > 0) {
    out.maxOutputTokens = rec.max_output_tokens;
  }
  if (
    Number.isInteger(rec?.compaction_threshold_tokens) &&
    rec.compaction_threshold_tokens > 0
  ) {
    out.compactionThresholdTokens = rec.compaction_threshold_tokens;
  }
  return out;
}

function limitsSignature(rec) {
  const c = Number.isInteger(rec?.max_context_length) ? rec.max_context_length : "";
  const o = Number.isInteger(rec?.max_output_tokens) ? rec.max_output_tokens : "";
  const t = Number.isInteger(rec?.compaction_threshold_tokens)
    ? rec.compaction_threshold_tokens
    : "";
  return c || o || t ? `${c}:${o}:${t}` : "";
}

function classifyHttpAddress(rawUrl) {
  if (typeof rawUrl !== "string" || !rawUrl.trim() || rawUrl.length > 2048) {
    throw new ProviderError(
      "invalid_configuration",
      "Enter a valid server URL.",
    );
  }
  const clean = rawUrl.trim().replace(/\/+$/, "");
  let parsed;
  try {
    parsed = new URL(clean);
  } catch {
    throw new ProviderError(
      "invalid_configuration",
      "Enter a valid http:// or https:// URL.",
    );
  }
  if (
    !parsed.hostname ||
    parsed.username ||
    parsed.password ||
    parsed.search ||
    parsed.hash ||
    !["http:", "https:"].includes(parsed.protocol)
  ) {
    throw new ProviderError(
      "invalid_configuration",
      "Server URL must not include credentials, query parameters, or fragments.",
    );
  }
  if (parsed.protocol === "https:") {
    return { url: clean, access: "https" };
  }
  const host = parsed.hostname.replace(/^\[|\]$/g, "");
  if (host === "localhost" || host === "127.0.0.1" || host === "::1") {
    return { url: clean, access: "local" };
  }
  const ipVersion = net.isIP(host);
  if (ipVersion === 4) {
    const parts = host.split(".").map(Number);
    if (parts[0] === 127) return { url: clean, access: "local" };
    if (
      parts[0] === 10 ||
      (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) ||
      (parts[0] === 192 && parts[1] === 168)
    ) {
      return { url: clean, access: "private-http" };
    }
  } else if (
    ipVersion === 6 &&
    (host.toLowerCase().startsWith("fc") || host.toLowerCase().startsWith("fd"))
  ) {
    return { url: clean, access: "private-http" };
  }
  throw new ProviderError(
    "invalid_configuration",
    "Plaintext HTTP is only permitted for localhost/127.0.0.1 or explicit private LAN IPs.",
  );
}

function listTessProfiles(binaryPath, homeDir) {
  return new Promise((resolve) => {
    const empty = { revision: "", profiles: [] };
    if (!binaryPath || !homeDir) return resolve(empty);
    execFile(
      binaryPath,
      ["--list-tess-profiles"],
      {
        env: { HOME: homeDir },
        cwd: os.tmpdir(),
        timeout: 5000,
        maxBuffer: 256 * 1024,
        encoding: "utf8",
      },
      (err, output) => {
        if (err) return resolve(empty);
        try {
          const { revision, profiles } = JSON.parse(output);
          if (
            !/^[0-9-]{1,100}$/.test(revision) ||
            !Array.isArray(profiles) ||
            profiles.length > 256
          ) {
            return resolve(empty);
          }
          const rows = profiles.map(
            ({ name, model, access, protocol, default: preferred }) => {
              if (
                typeof name !== "string" ||
                !/^[A-Za-z0-9][A-Za-z0-9._-]{0,95}$/.test(name) ||
                typeof model !== "string" ||
                !/^[a-zA-Z0-9._:/-]{0,256}$/.test(model) ||
                ![
                  "settings",
                  "local",
                  "private-http",
                  "codex",
                  "embedding",
                  "missing",
                  "invalid",
                ].includes(access) ||
                ![
                  "Chat Completions",
                  "Responses",
                  "Codex",
                  "Messages",
                  "Unavailable",
                ].includes(protocol)
              ) {
                throw new Error("Invalid Tess profile entry");
              }
              return {
                id: `tess:${name}`,
                source: "tess",
                name,
                model,
                access,
                protocol,
                default: preferred === true,
                selectable: [
                  "settings",
                  "local",
                  "private-http",
                  "codex",
                ].includes(access),
                requiresConsent: ["private-http", "codex"].includes(access),
              };
            },
          );
          rows.sort(
            (a, b) =>
              Number(b.default) - Number(a.default) ||
              a.name.localeCompare(b.name),
          );
          resolve({ revision, profiles: rows });
        } catch {
          resolve(empty);
        }
      },
    );
  });
}

async function fetchProviderModels({ kind, baseUrl, apiKey, noAuth }) {
  const effectiveUrl =
    baseUrl || DEFAULT_BASE_URLS[kind] || DEFAULT_BASE_URLS.openai;
  const endpoint = `${effectiveUrl.replace(/\/+$/, "")}/models`;
  const headers = { Accept: "application/json" };
  if (kind === "anthropic") {
    if (apiKey) headers["x-api-key"] = apiKey;
    headers["anthropic-version"] = "2023-06-01";
  } else if (!noAuth && apiKey) {
    headers.Authorization = `Bearer ${apiKey}`;
  }

  let response;
  try {
    response = await fetch(endpoint, {
      method: "GET",
      headers,
      redirect: "manual",
      signal: AbortSignal.timeout(10000),
    });
  } catch (err) {
    if (err && (err.name === "TimeoutError" || err.name === "AbortError")) {
      return { state: "failed", code: "timeout", models: [] };
    }
    return { state: "failed", code: "connection_unavailable", models: [] };
  }

  if (response.status >= 300 && response.status < 400) {
    return { state: "failed", code: "unexpected_redirect", models: [] };
  }
  if (response.status === 401 || response.status === 403) {
    return { state: "failed", code: "authentication_denied", models: [] };
  }
  if (response.status === 429) {
    return { state: "failed", code: "rate_limited", models: [] };
  }
  if (
    response.status === 404 ||
    response.status === 405 ||
    response.status === 501
  ) {
    return { state: "unsupported", code: "manual_model_required", models: [] };
  }
  if (!response.ok) {
    return { state: "failed", code: "invalid_provider_response", models: [] };
  }

  let payload;
  try {
    payload = await response.json();
  } catch {
    return { state: "failed", code: "invalid_provider_response", models: [] };
  }

  const rawItems = Array.isArray(payload?.data)
    ? payload.data
    : Array.isArray(payload?.models)
      ? payload.models
      : null;
  if (!rawItems) {
    return { state: "unsupported", code: "manual_model_required", models: [] };
  }

  const models = [];
  const seen = new Set();
  for (const entry of rawItems) {
    let id =
      typeof entry === "string"
        ? entry
        : typeof entry?.id === "string"
          ? entry.id
          : typeof entry?.name === "string"
            ? entry.name
            : "";
    id = id.trim().replace(/^models\//, "");
    if (id && isValidModelId(id) && isChatModelId(id) && !seen.has(id)) {
      seen.add(id);
      models.push(id);
    }
  }

  if (models.length === 0) {
    return { state: "unsupported", code: "manual_model_required", models: [] };
  }
  return { state: "available", code: "models_listed", models };
}

// A non-secret generation identifier, not credential material. A deleted and
// re-created profile with the same display name is a different destination.
function generation(rec) {
  if (!rec) return undefined;
  return crypto
    .createHash("sha256")
    .update(
      JSON.stringify([
        rec.generation,
        rec.created_at,
        rec.kind,
        rec.base_url,
        rec.api_mode,
        rec.access,
        rec.no_auth,
      ]),
    )
    .digest("hex");
}
class ProviderService {
  routeVersion(id) {
    if (id?.startsWith("studio:"))
      return generation(this._readDoc().profiles?.[id.slice(7)]);
  }
  constructor(
    store,
    credentials,
    getRuntimePath,
    getHomeDir = () => os.homedir(),
  ) {
    this.store = store;
    this.credentials = credentials;
    this.getRuntimePath = getRuntimePath;
    this.getHomeDir = getHomeDir;
    this.store.ensureDir("settings");
  }

  _readDoc() {
    return this.store.readJson(PROVIDERS_FILE, {
      schema_version: 1,
      profiles: {},
      roles: { default: null, red: null, blue: null, coding: null },
    });
  }

  _writeDoc(doc) {
    this.store.writeJson(PROVIDERS_FILE, doc);
  }

  _readCatalogs() {
    const doc = this.store.readJson(CATALOGS_FILE, {
      schema_version: 1,
      profiles: {},
    });
    return doc?.profiles && typeof doc.profiles === "object"
      ? doc.profiles
      : {};
  }

  saveCatalog(profileName, models) {
    if (!Array.isArray(models) || !models.length) return;
    const cleaned = models.filter((m) => isValidModelId(m) && isChatModelId(m));
    if (!cleaned.length) return;
    const current = this._readCatalogs();
    current[profileName] = cleaned.slice(0, 200);
    this.store.writeJson(CATALOGS_FILE, {
      schema_version: 1,
      profiles: current,
    });
  }

  dropCatalog(profileName) {
    const current = this._readCatalogs();
    if (Object.prototype.hasOwnProperty.call(current, profileName)) {
      delete current[profileName];
      this.store.writeJson(CATALOGS_FILE, {
        schema_version: 1,
        profiles: current,
      });
    }
  }

  _rolesUsing(doc, targetId) {
    const roles = doc.roles || {};
    const used = [];
    for (const [role, val] of Object.entries(roles)) {
      const id = typeof val === "string" ? val : val?.id;
      if (id === targetId) used.push(role);
    }
    return used;
  }

  async listAll() {
    const doc = this._readDoc();
    const catalogs = this._readCatalogs();
    const studioProfiles = [];
    for (const [name, rec] of Object.entries(doc.profiles || {})) {
      const id = `studio:${name}`;
      const models = Array.from(
        new Set([rec.model, ...(catalogs[name] || [])]),
      ).filter(Boolean);
      studioProfiles.push({
        id,
        source: "studio",
        name,
        kind: rec.kind,
        api_mode: rec.api_mode,
        protocol:
          rec.kind === "anthropic"
            ? "Messages"
            : rec.api_mode === "responses"
              ? "Responses"
              : "Chat Completions",
        model: rec.model,
        models,
        base_url: rec.base_url || null,
        access: rec.access || "https",
        no_auth: Boolean(rec.no_auth),
        allow_private_http: Boolean(rec.allow_private_http),
        managed_key: Boolean(rec.auth?.credentialRef),
        max_context_length: Number.isInteger(rec.max_context_length)
          ? rec.max_context_length
          : null,
        max_output_tokens: Number.isInteger(rec.max_output_tokens)
          ? rec.max_output_tokens
          : null,
        compaction_threshold_tokens: Number.isInteger(
          rec.compaction_threshold_tokens,
        )
          ? rec.compaction_threshold_tokens
          : null,
        editable: true,
        selectable: true,
        requiresConsent:
          rec.access === "private-http" && !rec.allow_private_http,
        roles: this._rolesUsing(doc, id),
      });
    }

    const runtime = this.getRuntimePath();
    const tess = runtime.available
      ? await listTessProfiles(runtime.path, this.getHomeDir())
      : { revision: "", profiles: [] };

    // Build unified model choices for ModelPicker across Studio, Tess, and Offline
    const choices = [];
    const defaultRoleId =
      (typeof doc.roles?.default === "string"
        ? doc.roles.default
        : doc.roles?.default?.id) || null;

    for (const prof of studioProfiles) {
      for (const m of prof.models) {
        choices.push({
          id: `${prof.id}::${m}`,
          providerId: prof.id,
          routeVersion: generation(doc.profiles[prof.name]),
          source: "studio",
          profile: prof.name,
          kind: prof.kind,
          protocol: prof.protocol,
          model: m,
          access: prof.access,
          requiresConsent: prof.requiresConsent,
          default:
            defaultRoleId === prof.id
              ? m === prof.model
              : !defaultRoleId &&
                studioProfiles[0]?.id === prof.id &&
                m === prof.model,
        });
      }
    }

    for (const tp of tess.profiles) {
      if (!tp.selectable) continue;
      choices.push({
        id: `${tp.id}::${tp.model}`,
        providerId: tp.id,
        routeVersion: tess.revision,
        source: "tess",
        profile: tp.name,
        kind: tp.protocol === "Messages" ? "anthropic" : "openai",
        protocol: tp.protocol,
        model: tp.model,
        access: tp.access,
        requiresConsent: tp.requiresConsent,
        default: !defaultRoleId && studioProfiles.length === 0 && tp.default,
      });
    }

    choices.push({
      id: "offline::offline-check",
      providerId: "offline",
      source: "offline",
      profile: "Offline Diagnostic",
      kind: "offline",
      protocol: "ACP Local",
      model: "offline-check",
      access: "offline",
      requiresConsent: false,
      default: choices.length === 0,
    });

    return {
      schema_version: 1,
      studioProfiles,
      tessProfiles: tess.profiles,
      tessRevision: tess.revision,
      roles: doc.roles || { default: null, red: null, blue: null },
      choices,
    };
  }

  async probe({ kind, base_url, api_key, no_auth }) {
    const cleanKind = kind === "local" ? "openai_compatible" : kind;
    if (
      !["openai", "anthropic", "google", "openai_compatible"].includes(
        cleanKind,
      )
    ) {
      throw new ProviderError(
        "invalid_configuration",
        "Select a supported provider type.",
      );
    }
    const localNoAuth = Boolean(no_auth || kind === "local");
    let resolvedUrl = null;
    if (cleanKind === "google") {
      resolvedUrl = DEFAULT_BASE_URLS.google;
    } else if (base_url && String(base_url).trim()) {
      const checked = classifyHttpAddress(base_url);
      if (localNoAuth && checked.access !== "local") {
        throw new ProviderError(
          "invalid_configuration",
          "Keyless connections are only permitted for localhost / 127.0.0.1 servers.",
        );
      }
      resolvedUrl = checked.url;
    } else if (cleanKind === "openai_compatible" || localNoAuth) {
      throw new ProviderError(
        "invalid_configuration",
        "Enter the server URL (for example http://127.0.0.1:11434/v1).",
      );
    }

    const cleanKey = typeof api_key === "string" ? api_key.trim() : "";
    if (!localNoAuth && !cleanKey) {
      throw new ProviderError("api_key_required", "Enter the API key first.");
    }

    return fetchProviderModels({
      kind: cleanKind,
      baseUrl: resolvedUrl,
      apiKey: localNoAuth ? null : cleanKey,
      noAuth: localNoAuth,
    });
  }

  async add({
    profile,
    kind,
    api_mode,
    model,
    detected_models = [],
    base_url,
    api_key,
    no_auth = false,
    allow_private_http = false,
    max_context_length = null,
    max_output_tokens = null,
    compaction_threshold_tokens = null,
  }) {
    const tokenLimits = normalizeTokenLimits({
      max_context_length,
      max_output_tokens,
      compaction_threshold_tokens,
    });
    const cleanName = String(profile || "").trim();
    if (!isValidProfileName(cleanName)) {
      throw new ProviderError(
        "invalid_configuration",
        "Profile name must start with a letter or digit and use only letters, digits, ., -, and _.",
      );
    }
    if (!isValidModelId(model)) {
      throw new ProviderError(
        "invalid_configuration",
        "Enter a valid model ID.",
      );
    }
    const cleanModel = model.trim();
    const localNoAuth = Boolean(no_auth || kind === "local");
    const effectiveKind = kind === "local" ? "openai_compatible" : kind;
    if (
      !["openai", "anthropic", "google", "openai_compatible"].includes(
        effectiveKind,
      )
    ) {
      throw new ProviderError(
        "invalid_configuration",
        "Unsupported provider kind.",
      );
    }

    const doc = this._readDoc();
    const lower = cleanName.toLowerCase();
    if (
      Object.keys(doc.profiles || {}).some(
        (existing) => existing.toLowerCase() === lower,
      )
    ) {
      throw new ProviderError(
        "profile_exists",
        `A provider named "${cleanName}" already exists.`,
      );
    }

    let resolvedUrl = null;
    let access = "https";
    if (effectiveKind === "google") {
      resolvedUrl = DEFAULT_BASE_URLS.google;
      access = "https";
    } else if (base_url && String(base_url).trim()) {
      const checked = classifyHttpAddress(base_url);
      resolvedUrl = checked.url;
      access = checked.access;
    } else if (effectiveKind === "openai_compatible" || localNoAuth) {
      throw new ProviderError(
        "invalid_configuration",
        "Server address is required for custom or local endpoints.",
      );
    }

    if (localNoAuth && access !== "local") {
      throw new ProviderError(
        "invalid_configuration",
        "No-key mode is restricted to loopback addresses (localhost / 127.0.0.1).",
      );
    }
    if (access === "private-http" && !allow_private_http) {
      throw new ProviderError(
        "consent_required",
        "Confirm plaintext private-network HTTP before saving this endpoint.",
      );
    }

    let secretRef = null;
    if (!localNoAuth) {
      if (typeof api_key !== "string" || !api_key.trim()) {
        throw new ProviderError("api_key_required", "Enter the API key.");
      }
      secretRef = this.credentials.putSecret(
        "provider_api_key",
        api_key.trim(),
      );
    }

    const resolvedApiMode =
      effectiveKind === "anthropic"
        ? "messages"
        : effectiveKind === "google" ||
            effectiveKind === "openai_compatible" ||
            localNoAuth
          ? api_mode === "responses"
            ? "responses"
            : "chat_completions"
          : api_mode === "chat_completions"
            ? "chat_completions"
            : "responses";

    try {
      doc.profiles[cleanName] = {
        kind: effectiveKind,
        api_mode: resolvedApiMode,
        model: cleanModel,
        base_url: resolvedUrl,
        access,
        no_auth: localNoAuth,
        allow_private_http: Boolean(allow_private_http),
        ...tokenLimits,
        auth: localNoAuth
          ? { kind: "none" }
          : {
              kind:
                effectiveKind === "anthropic"
                  ? "anthropic_api_key"
                  : effectiveKind === "google"
                    ? "google_api_key"
                    : "openai_api_key",
              credentialRef: secretRef,
            },
        generation: crypto.randomUUID(),
        created_at: new Date().toISOString(),
      };

      const providerId = `studio:${cleanName}`;
      if (!doc.roles) doc.roles = { default: null, red: null, blue: null };
      if (!doc.roles.default) doc.roles.default = providerId;
      this._writeDoc(doc);
      this.saveCatalog(cleanName, [
        cleanModel,
        ...(Array.isArray(detected_models) ? detected_models : []),
      ]);
      return { profile: cleanName, providerId };
    } catch (err) {
      if (secretRef) this.credentials.deleteSecret(secretRef);
      throw err;
    }
  }

  async test(name) {
    const doc = this._readDoc();
    const rec = doc.profiles?.[name];
    if (!rec)
      throw new ProviderError(
        "profile_missing",
        "Provider profile was not found.",
      );
    const apiKey = rec.no_auth
      ? null
      : this.credentials.getSecret(rec.auth?.credentialRef, "provider_api_key");
    const result = await fetchProviderModels({
      kind: rec.kind,
      baseUrl: rec.base_url,
      apiKey,
      noAuth: Boolean(rec.no_auth),
    });
    if (result.models.length > 0) {
      this.saveCatalog(name, result.models);
    }
    return result;
  }

  updateModel(name, model) {
    if (!isValidModelId(model)) {
      throw new ProviderError(
        "invalid_configuration",
        "Enter a valid model ID.",
      );
    }
    const doc = this._readDoc();
    const rec = doc.profiles?.[name];
    if (!rec)
      throw new ProviderError(
        "profile_missing",
        "Provider profile was not found.",
      );
    rec.model = model.trim();
    this._writeDoc(doc);
    const existing = this._readCatalogs()[name] || [];
    this.saveCatalog(name, [rec.model, ...existing]);
    return { profile: name, model: rec.model };
  }

  updateLimits(name, payload = {}) {
    const doc = this._readDoc();
    const rec = doc.profiles?.[name];
    if (!rec)
      throw new ProviderError(
        "profile_missing",
        "Provider profile was not found.",
      );
    const tokenLimits = normalizeTokenLimits(payload);
    rec.max_context_length = tokenLimits.max_context_length;
    rec.max_output_tokens = tokenLimits.max_output_tokens;
    rec.compaction_threshold_tokens = tokenLimits.compaction_threshold_tokens;
    this._writeDoc(doc);
    return {
      profile: name,
      ...tokenLimits,
    };
  }

  replaceKey(name, apiKey) {
    if (typeof apiKey !== "string" || !apiKey.trim()) {
      throw new ProviderError("api_key_required", "Enter the new API key.");
    }
    const doc = this._readDoc();
    const rec = doc.profiles?.[name];
    if (!rec)
      throw new ProviderError(
        "profile_missing",
        "Provider profile was not found.",
      );
    if (rec.no_auth) {
      throw new ProviderError(
        "profile_not_editable",
        "This local server profile is configured without an API key.",
      );
    }
    const oldRef = rec.auth?.credentialRef;
    const nextRef = this.credentials.putSecret(
      "provider_api_key",
      apiKey.trim(),
    );
    try {
      rec.auth = { ...rec.auth, credentialRef: nextRef };
      rec.generation = crypto.randomUUID();
      this._writeDoc(doc);
    } catch (err) {
      this.credentials.deleteSecret(nextRef);
      throw err;
    }
    if (oldRef) this.credentials.deleteSecret(oldRef);
    return { profile: name };
  }

  remove(name, force = false) {
    const doc = this._readDoc();
    const rec = doc.profiles?.[name];
    if (!rec)
      throw new ProviderError(
        "profile_missing",
        "Provider profile was not found.",
      );
    const id = `studio:${name}`;
    const roles = this._rolesUsing(doc, id);
    if (roles.length > 0) {
      for (const r of roles) doc.roles[r] = null;
    }
    delete doc.profiles[name];
    const remainingIds = Object.keys(doc.profiles).map((k) => `studio:${k}`);
    if (!doc.roles.default && remainingIds.length > 0) {
      doc.roles.default = remainingIds[0];
    }
    this._writeDoc(doc);
    if (rec.auth?.credentialRef) {
      this.credentials.deleteSecret(rec.auth.credentialRef);
    }
    this.dropCatalog(name);
    return { profile: name };
  }

  updateRoles(nextRoles) {
    const doc = this._readDoc();
    doc.roles = {
      default: nextRoles?.default || null,
      red: nextRoles?.red || null,
      blue: nextRoles?.blue || null,
      coding: nextRoles?.coding || null,
    };
    this._writeDoc(doc);
    return doc.roles;
  }

  /**
   * Resolves a provider/model selection into concrete process launch args + env
   * for `agent-core-acp`. Ephemeral secret files are created 0o600 in a private
   * 0o700 temp home and wiped by `cleanup()`.
   */
  async prepareAcpLaunch(selection = {}) {
    const runtime = this.getRuntimePath();
    const doc = this._readDoc();

    let providerId = selection.providerId || null;
    let requestedModel = selection.model || null;
    const permMode = ["default", "acceptEdits", "bypassPermissions"].includes(
      selection.permissionMode,
    )
      ? selection.permissionMode
      : "default";
    const sessionStoreEnv =
      selection.sessionStore === true
        ? {
            DROST_ACP_SESSION_STORE: this.store.ensureDir(
              "workspace/acp-sessions",
            ),
          }
        : {};
    const workspaceFlag = selection.workspaceTools
      ? ["--workspace-tools", "--permission-mode", permMode]
      : [];
    const disciplineRole =
      selection.mode === "Red"
        ? doc.roles?.red
        : selection.mode === "Blue"
          ? doc.roles?.blue
          : selection.mode === "Coding"
            ? doc.roles?.coding
            : null;

    if (!providerId) {
      const all = await this.listAll();
      providerId =
        disciplineRole ||
        doc.roles?.default ||
        all.studioProfiles[0]?.id ||
        all.tessProfiles.find((p) => p.default && p.selectable)?.id ||
        all.tessProfiles.find((p) => p.selectable)?.id ||
        "offline";
    }

    if (providerId === "offline") {
      return {
        providerId: "offline",
        source: "offline",
        profileName: "Offline Diagnostic",
        model: "offline-check",
        protocol: "ACP Local",
        args: [...workspaceFlag, "--offline"],
        env: { ...sessionStoreEnv },
        cleanup: () => {},
      };
    }

    if (providerId.startsWith("tess:")) {
      const tessName = providerId.slice("tess:".length);
      const latest = await listTessProfiles(runtime.path, this.getHomeDir());
      const entry = latest.profiles.find((p) => p.name === tessName);
      if (!entry || !entry.selectable) {
        throw new ProviderError(
          "invalid_profile",
          `Tess profile "${tessName}" is unavailable or missing credentials.`,
        );
      }
      if (!selection.routeVersion || selection.routeVersion !== latest.revision)
        throw new ProviderError(
          "invalid_profile",
          "Local profile changed. Refresh and select the model again.",
        );
      if (requestedModel && requestedModel !== entry.model)
        throw new ProviderError(
          "invalid_profile",
          "Provider model changed. Review your selection before sending.",
        );
      if (entry.requiresConsent && selection.consent !== true) {
        throw new ProviderError(
          "consent_required",
          entry.access === "codex"
            ? `Explicit consent is required to use your local Codex sign-in for "${tessName}".`
            : `Explicit consent is required for plaintext private-network HTTP on "${tessName}".`,
        );
      }
      const args = [
        ...workspaceFlag,
        "--tess-profile",
        entry.name,
        "--revision",
        latest.revision,
      ];
      if (entry.access === "codex") args.push("--use-codex-login");
      if (entry.access === "private-http") args.push("--allow-private-http");
      return {
        providerId: entry.id,
        identity: latest.revision,
        source: "tess",
        profileName: entry.name,
        model: entry.model,
        protocol: entry.protocol,
        args,
        env: { HOME: this.getHomeDir(), ...sessionStoreEnv },
        cleanup: () => {},
      };
    }

    if (providerId.startsWith("studio:")) {
      const name = providerId.slice("studio:".length);
      const rec = doc.profiles?.[name];
      if (!rec) {
        throw new ProviderError(
          "profile_missing",
          `Studio provider "${name}" no longer exists.`,
        );
      }
      if (
        rec.access === "private-http" &&
        !rec.allow_private_http &&
        selection.consent !== true
      ) {
        throw new ProviderError(
          "consent_required",
          `Confirm plaintext private-network HTTP before sending data to "${name}".`,
        );
      }
      if (selection.routeVersion !== generation(rec))
        throw new ProviderError(
          "invalid_profile",
          "Provider changed. Refresh and select the model again.",
        );
      if (requestedModel && !isValidModelId(requestedModel))
        throw new ProviderError(
          "invalid_profile",
          "Model is unavailable. Review your selection.",
        );
      const model = requestedModel ? requestedModel.trim() : rec.model;
      const secret = rec.no_auth
        ? "studio-local-no-auth"
        : this.credentials.getSecret(
            rec.auth?.credentialRef,
            "provider_api_key",
          );

      // Materialize a single-use private 0o700 home containing only this selected profile
      const tempHome = fs.mkdtempSync(
        path.join(os.tmpdir(), "drost-acp-home-"),
      );
      fs.chmodSync(tempHome, 0o700);
      const tessDir = path.join(tempHome, ".tess");
      fs.mkdirSync(tessDir, { mode: 0o700 });

      const limitFields = buildRustLimitFields(rec);
      const rustRecord =
        rec.kind === "anthropic"
          ? {
              kind: "anthropic",
              defaultModel: model,
              ...(rec.base_url ? { baseUrl: rec.base_url } : {}),
              auth: {
                kind: rec.base_url ? "custom_bearer" : "anthropic_api_key",
                envVar: "STUDIO_SELECTED_KEY",
              },
              ...limitFields,
            }
          : {
              kind: "openai",
              apiMode:
                rec.api_mode === "responses" ? "responses" : "chat_completions",
              defaultModel: model,
              ...(rec.base_url ? { baseUrl: rec.base_url } : {}),
              auth: {
                kind: rec.base_url ? "custom_bearer" : "openai_api_key",
                envVar: "STUDIO_SELECTED_KEY",
              },
              ...limitFields,
            };

      const settingsPayload = JSON.stringify({
        provider: name,
        providerProfiles: { [name]: rustRecord },
        env: { STUDIO_SELECTED_KEY: secret },
      });
      const settingsPath = path.join(tessDir, "settings.json");
      fs.writeFileSync(settingsPath, settingsPayload, { mode: 0o600 });
      fs.chmodSync(settingsPath, 0o600);

      const args = [...workspaceFlag, "--tess-profile", name];
      if (rec.access === "private-http") args.push("--allow-private-http");

      let cleaned = false;
      const cleanup = () => {
        if (cleaned) return;
        cleaned = true;
        try {
          fs.rmSync(tempHome, { recursive: true, force: true });
        } catch {
          /* ignore */
        }
      };

      return {
        providerId,
        source: "studio",
        identity: generation(rec),
        limitsKey: limitsSignature(rec),
        profileName: name,
        model,
        protocol:
          rec.kind === "anthropic"
            ? "Messages"
            : rec.api_mode === "responses"
              ? "Responses"
              : "Chat Completions",
        args,
        env: {
          HOME: tempHome,
          DROST_REAL_HOME: this.getHomeDir(),
          ...sessionStoreEnv,
        },
        cleanup,
      };
    }

    throw new ProviderError(
      "invalid_profile",
      `Unrecognized provider "${providerId}".`,
    );
  }

  /**
   * Resolves a provider/model selection into an upstream target descriptor for
   * Studio Host's zero-secret `ssh -R` loopback LLM relay so real API keys never
   * leave this Mac when running `agent-core-acp` on a remote SSH machine.
   */
  async prepareRelayTarget(selection = {}) {
    const runtime = this.getRuntimePath();
    const doc = this._readDoc();

    let providerId = selection.providerId || null;
    const requestedModel = selection.model || null;
    const disciplineRole =
      selection.mode === "Red"
        ? doc.roles?.red
        : selection.mode === "Blue"
          ? doc.roles?.blue
          : selection.mode === "Coding"
            ? doc.roles?.coding
            : null;

    if (!providerId) {
      const all = await this.listAll();
      providerId =
        disciplineRole ||
        doc.roles?.default ||
        all.studioProfiles[0]?.id ||
        all.tessProfiles.find((p) => p.default && p.selectable)?.id ||
        all.tessProfiles.find((p) => p.selectable)?.id ||
        "offline";
    }

    if (providerId === "offline") {
      return {
        providerId: "offline",
        source: "offline",
        identity: undefined,
        profileName: "Offline Diagnostic",
        model: "offline-check",
        protocol: "ACP Local",
        relayTarget: null,
      };
    }

    if (providerId.startsWith("tess:")) {
      const tessName = providerId.slice("tess:".length);
      const latest = await listTessProfiles(runtime.path, this.getHomeDir());
      const entry = latest.profiles.find((p) => p.name === tessName);
      if (!entry || !entry.selectable) {
        throw new ProviderError(
          "invalid_profile",
          `Tess profile "${tessName}" is unavailable or missing credentials.`,
        );
      }
      if (!selection.routeVersion || selection.routeVersion !== latest.revision) {
        throw new ProviderError(
          "invalid_profile",
          "Local profile changed. Refresh and select the model again.",
        );
      }
      if (requestedModel && requestedModel !== entry.model) {
        throw new ProviderError(
          "invalid_profile",
          "Provider model changed. Review your selection before sending.",
        );
      }
      if (entry.requiresConsent && selection.consent !== true) {
        throw new ProviderError(
          "consent_required",
          entry.access === "codex"
            ? `Explicit consent is required to use your local Codex sign-in for "${tessName}".`
            : `Explicit consent is required for plaintext private-network HTTP on "${tessName}".`,
        );
      }
      const relayTarget = resolveTessRelayTarget({
        homeDir: this.getHomeDir(),
        profileName: entry.name,
        requestedModel: entry.model,
        consent: selection.consent === true,
      });
      return {
        providerId: entry.id,
        source: "tess",
        identity: latest.revision,
        profileName: entry.name,
        model: entry.model,
        protocol: entry.protocol,
        relayTarget,
      };
    }

    if (providerId.startsWith("studio:")) {
      const name = providerId.slice("studio:".length);
      const rec = doc.profiles?.[name];
      if (!rec) {
        throw new ProviderError(
          "profile_missing",
          `Studio provider "${name}" no longer exists.`,
        );
      }
      if (
        rec.access === "private-http" &&
        !rec.allow_private_http &&
        selection.consent !== true
      ) {
        throw new ProviderError(
          "consent_required",
          `Confirm plaintext private-network HTTP before sending data to "${name}".`,
        );
      }
      if (selection.routeVersion !== generation(rec)) {
        throw new ProviderError(
          "invalid_profile",
          "Provider changed. Refresh and select the model again.",
        );
      }
      if (requestedModel && !isValidModelId(requestedModel)) {
        throw new ProviderError(
          "invalid_profile",
          "Model is unavailable. Review your selection.",
        );
      }
      const model = requestedModel ? requestedModel.trim() : rec.model;
      const secret = rec.no_auth
        ? null
        : this.credentials.getSecret(
            rec.auth?.credentialRef,
            "provider_api_key",
          );
      const relayTarget = resolveStudioRelayTarget({
        name,
        record: rec,
        model,
        secret,
      });
      return {
        providerId,
        source: "studio",
        identity: generation(rec),
        limitsKey: limitsSignature(rec),
        profileName: name,
        model,
        protocol: relayTarget.protocol,
        relayTarget,
      };
    }

    throw new ProviderError(
      "invalid_profile",
      `Unrecognized provider "${providerId}".`,
    );
  }
}

module.exports = {
  ProviderService,
  ProviderError,
  listTessProfiles,
  isChatModelId,
  classifyHttpAddress,
};
