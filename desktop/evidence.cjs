const fs = require("node:fs");
const path = require("node:path");
const { canonicalJson, sha256 } = require("./store.cjs");

const CONNECTORS_FILE = "settings/connectors.json";
const LEGACY_FAKE_TARGETS = new Set([
  "https://portal.example.test",
  "10.40.0.0/22 · Office VLAN",
  "edge-gw-01 (PAN-OS 11.1)",
]);
const MAX_VIEW_ROWS = 400;
const MAX_ARTIFACT_PREVIEW_CHARS = 12000;

const SAMPLE_STREAMS = ["Authentication", "Gateway", "Application"];
const SAMPLE_RANGES = ["15 minutes", "1 hour", "24 hours"];
const SAMPLE_RANGES_UTC = ["09:00 – 09:15 UTC", "08:15 – 09:15 UTC", "09:15 – 09:15 (+1d) UTC"];

const EXCEPTION_PATTERN =
  /\b(fail|failed|failure|reject|rejected|deny|denied|block|blocked|error|err|warn|warning|unauthorized|forbidden|invalid|locked|alert|critical|timeout|anomaly)\b/i;

function padRef(index) {
  return String(index).padStart(3, "0");
}

function makeRef(revision, index) {
  return `E${revision}#${padRef(index)}`;
}

function computeSnapshotDigest(snapshotCore) {
  return "sha256:" + sha256(canonicalJson(snapshotCore));
}

function isExceptionRow(outcome, status, summary) {
  const statusNum = Number(status);
  if (Number.isFinite(statusNum) && statusNum >= 400) return true;
  const text = `${outcome || ""} ${status || ""} ${summary || ""}`;
  return EXCEPTION_PATTERN.test(text);
}

function buildHistogramBins(rows, bucketCount = 24) {
  if (!rows.length) return Array(bucketCount).fill(0);
  const timestamps = rows
    .map((r) => Date.parse(r.timestamp))
    .filter((t) => Number.isFinite(t));
  const bins = Array(bucketCount).fill(0);
  if (timestamps.length >= Math.ceil(rows.length * 0.5)) {
    const min = Math.min(...timestamps);
    const max = Math.max(...timestamps);
    const span = Math.max(1, max - min);
    for (const r of rows) {
      const t = Date.parse(r.timestamp);
      const idx = Number.isFinite(t)
        ? Math.min(bucketCount - 1, Math.floor(((t - min) / span) * bucketCount))
        : 0;
      bins[idx]++;
    }
    return bins;
  }
  // Evenly distribute by row order when timestamps are relative or absent
  for (let i = 0; i < rows.length; i++) {
    const idx = Math.min(bucketCount - 1, Math.floor((i / rows.length) * bucketCount));
    bins[idx]++;
  }
  return bins;
}

function parseStructuredEventText(text) {
  const trimmed = String(text || "").trim();
  if (!trimmed) return [];

  // 1. JSON array
  if (trimmed.startsWith("[")) {
    try {
      const arr = JSON.parse(trimmed);
      if (Array.isArray(arr)) {
        return arr.map((item) => normalizeEventObject(item));
      }
    } catch {
      /* fall through */
    }
  }

  const lines = trimmed.split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (!lines.length) return [];

  // 2. JSONL / NDJSON
  if (lines[0].trim().startsWith("{")) {
    const parsedJsonl = [];
    let ok = true;
    for (const line of lines) {
      try {
        const obj = JSON.parse(line);
        parsedJsonl.push(normalizeEventObject(obj.result && typeof obj.result === "object" ? obj.result : obj));
      } catch {
        ok = false;
        break;
      }
    }
    if (ok && parsedJsonl.length > 0) return parsedJsonl;
  }

  // 3. CSV with header
  if (lines.length >= 2 && lines[0].includes(",") && !lines[0].includes("  ")) {
    const headers = splitCsvLine(lines[0]).map((h) => h.trim().toLowerCase());
    if (
      headers.length >= 2 &&
      headers.some((h) =>
        ["timestamp", "time", "_time", "ts", "event", "action", "status", "outcome", "user", "ip", "message"].includes(h),
      )
    ) {
      return lines.slice(1).map((line) => {
        const cols = splitCsvLine(line);
        const obj = {};
        headers.forEach((h, idx) => {
          obj[h] = cols[idx] ?? "";
        });
        return normalizeEventObject(obj);
      });
    }
  }

  // 4. Plaintext / Syslog / Key=Value / HTTP access logs
  return lines.map((line) => parsePlainLogLine(line));
}

function splitCsvLine(line) {
  const out = [];
  let cur = "";
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      quoted = !quoted;
    } else if (ch === "," && !quoted) {
      out.push(cur);
      cur = "";
    } else {
      cur += ch;
    }
  }
  out.push(cur);
  return out;
}

function normalizeEventObject(obj) {
  if (!obj || typeof obj !== "object") {
    return parsePlainLogLine(String(obj ?? ""));
  }
  const timestamp = String(
    obj.timestamp ?? obj._time ?? obj.time ?? obj["@timestamp"] ?? obj.ts ?? obj.date ?? "",
  ).trim();
  const actor = String(
    obj.user ?? obj.actor ?? obj.principal ?? obj.username ?? obj.src_ip ?? obj.ip ?? obj.client_ip ?? obj.host ?? "",
  ).trim();
  const action = String(
    obj.action ?? obj.event ?? obj.event_type ?? obj.operation ?? obj.method ?? obj.sourcetype ?? "event",
  ).trim();
  const outcome = String(
    obj.outcome ?? obj.result ?? obj.status ?? obj.decision ?? obj.level ?? obj.severity ?? "",
  ).trim();
  const status = obj.status_code ?? obj.code ?? obj.http_status ?? "";
  const summary = String(
    obj.message ?? obj.summary ?? obj.reason ?? obj.detail ?? obj.path ?? obj._raw ?? JSON.stringify(obj).slice(0, 260),
  ).trim();
  const exception = isExceptionRow(outcome, status, summary);
  return {
    timestamp,
    actor,
    action,
    outcome: outcome || (exception ? "Exception" : "Observed"),
    exception,
    summary: summary.slice(0, 360),
  };
}

function parsePlainLogLine(line) {
  const clean = line.trim();
  const isoMatch = clean.match(/^(\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})?)\s+(.*)$/);
  const syslogMatch = !isoMatch && clean.match(/^([A-Z][a-z]{2}\s+\d+\s+\d{2}:\d{2}:\d{2})\s+(\S+)\s+(.*)$/);
  const timestamp = isoMatch ? isoMatch[1] : syslogMatch ? syslogMatch[1] : "";
  const rest = isoMatch ? isoMatch[2] : syslogMatch ? `${syslogMatch[2]} ${syslogMatch[3]}` : clean;
  const httpStatus = rest.match(/\s([2345]\d{2})(?:\s|$)/)?.[1] || "";
  const ipMatch = rest.match(/\b(?:\d{1,3}\.){3}\d{1,3}\b/)?.[0] || "";
  const exception = isExceptionRow("", httpStatus, rest);
  return {
    timestamp,
    actor: ipMatch,
    action: "log",
    outcome: exception ? "Flagged" : "Normal",
    exception,
    summary: rest.slice(0, 360),
  };
}

/**
 * Generates deterministic, realistic row-level event snapshots matching the
 * conformance example in 04-profile-contract.md (e.g. 120 Completed + 8 Rejected = 128 events
 * for Authentication 15m in initial capture, plus late-arriving event on refresh!).
 */
function buildSampleStreamRows({ streamIndex = 0, rangeIndex = 0, extraLateEvents = 0 }) {
  const baseBins = [
    4, 2, 3, 5, 6, 3, 4, 3, 6, 9, 7, 4, 2, 4, 3, 7, 6, 3, 5, 4, 7, 11, 12, 8,
  ];
  const bins = baseBins.map(
    (x, i) =>
      x +
      (i === 16 ? extraLateEvents : 0) +
      (i % 3 === 0 ? rangeIndex : 0) +
      (i % 4 === 0 ? streamIndex : 0),
  );
  const total = bins.reduce((sum, n) => sum + n, 0);
  const baseExceptionsCount = [8, 4, 3][streamIndex] + rangeIndex;
  const labels = [
    ["Completed", "Rejected"],
    ["Allowed", "Denied"],
    ["Info", "Warnings"],
  ][streamIndex];
  const streamName = SAMPLE_STREAMS[streamIndex] || "Authentication";

  const users = ["a.chen", "m.patel", "s.kovacs", "j.alvarez", "svc-checkout", "r.okafor", "k.lindqvist", "ops-sync"];
  const ips = ["198.51.100.14", "198.51.100.22", "203.0.113.45", "203.0.113.89", "192.0.2.19", "198.51.100.77"];

  // Place base exception indices deterministically across the initial window, then append late arrivals
  const baseTotal = total - extraLateEvents;
  const exceptionPositions = new Set();
  for (let e = 0; e < baseExceptionsCount; e++) {
    const pos = Math.min(baseTotal - 1, Math.floor(((e + 1) * baseTotal) / (baseExceptionsCount + 1)));
    exceptionPositions.add(pos);
  }
  for (let l = 0; l < extraLateEvents; l++) {
    exceptionPositions.add(baseTotal + l);
  }

  const rows = [];
  let cursor = 0;
  const startEpoch = Date.UTC(2026, 11, 26, 9, 0, 0);
  const stepSeconds = rangeIndex === 0 ? 7 : rangeIndex === 1 ? 25 : 600;

  for (let b = 0; b < bins.length; b++) {
    for (let j = 0; j < bins[b]; j++) {
      const idx = cursor++;
      const isLate = extraLateEvents > 0 && idx >= total - extraLateEvents;
      const isExc = exceptionPositions.has(idx);
      const ts = new Date(startEpoch + idx * stepSeconds * 1000).toISOString();
      const actor = `${users[idx % users.length]}@${ips[idx % ips.length]}`;
      const outcome = isExc ? labels[1] : labels[0];
      let summary;
      if (streamIndex === 0) {
        summary = isExc
          ? `${isLate ? "[Late arrival from edge forwarder] " : ""}Portal sign-in ${outcome.toLowerCase()} for ${users[idx % users.length]} from ${ips[idx % ips.length]} (reason: ${idx % 2 === 0 ? "mfa_challenge_expired" : "invalid_session_assertion"})`
          : `Portal SSO sign-in completed for ${users[idx % users.length]} from ${ips[idx % ips.length]} (factor: webauthn)`;
      } else if (streamIndex === 1) {
        summary = isExc
          ? `${isLate ? "[Late arrival] " : ""}Gateway policy ${outcome.toLowerCase()} request from ${ips[idx % ips.length]} to /admin/v2/export (status: 403)`
          : `Gateway routed GET /api/v1/orders for ${users[idx % users.length]} (status: 200)`;
      } else {
        summary = isExc
          ? `${isLate ? "[Late arrival] " : ""}Application worker warning: token introspection retry spike on node-${(idx % 3) + 1}`
          : `Application service request processed cleanly on node-${(idx % 3) + 1}`;
      }
      rows.push({
        timestamp: ts,
        actor,
        action: streamName.toLowerCase(),
        outcome,
        exception: isExc,
        summary,
      });
    }
  }

  return { rows, bins, labels };
}

async function probeWebAppHeaders(targetUrl) {
  let urlText = String(targetUrl || "").trim();
  if (!/^https?:\/\//i.test(urlText)) {
    urlText = `https://${urlText}`;
  }
  const parsed = new URL(urlText);
  if (!["http:", "https:"].includes(parsed.protocol)) {
    throw new Error("Only HTTP/HTTPS URLs can be probed.");
  }

  const response = await fetch(parsed.toString(), {
    method: "HEAD",
    redirect: "manual",
    signal: AbortSignal.timeout(8000),
  });

  const securityHeaders = [
    "strict-transport-security",
    "content-security-policy",
    "x-frame-options",
    "x-content-type-options",
    "referrer-policy",
    "permissions-policy",
    "access-control-allow-origin",
    "server",
  ];

  const rows = [
    {
      timestamp: new Date().toISOString(),
      actor: parsed.host,
      action: "http_probe",
      outcome: response.status >= 400 ? `HTTP ${response.status}` : `HTTP ${response.status}`,
      exception: response.status >= 400 || parsed.protocol === "http:",
      summary: `HEAD ${parsed.origin}${parsed.pathname} returned HTTP ${response.status}${parsed.protocol === "http:" ? " over unencrypted HTTP" : " over HTTPS"}.`,
    },
  ];

  for (const header of securityHeaders) {
    const val = response.headers.get(header);
    const missingCritical =
      !val &&
      ["strict-transport-security", "content-security-policy", "x-frame-options", "x-content-type-options"].includes(header);
    if (val || missingCritical) {
      rows.push({
        timestamp: new Date().toISOString(),
        actor: parsed.host,
        action: "header_check",
        outcome: val ? "Present" : "Missing",
        exception: missingCritical,
        summary: val
          ? `Header ${header}: ${val.slice(0, 220)}`
          : `Security header ${header} is missing on ${parsed.origin}.`,
      });
    }
  }

  const setCookie = response.headers.get("set-cookie");
  if (setCookie) {
    const lower = setCookie.toLowerCase();
    const flags = [
      lower.includes("httponly") ? "HttpOnly" : "missing HttpOnly",
      lower.includes("secure") ? "Secure" : "missing Secure",
      lower.includes("samesite") ? "SameSite" : "missing SameSite",
    ];
    const weak = flags.some((f) => f.startsWith("missing"));
    const cookieName = setCookie.split("=")[0]?.trim().slice(0, 48) || "cookie";
    rows.push({
      timestamp: new Date().toISOString(),
      actor: parsed.host,
      action: "cookie_policy",
      outcome: weak ? "Weak flags" : "Hardened",
      exception: weak,
      summary: `Set-Cookie "${cookieName}" attributes (value redacted): ${flags.join(", ")}.`,
    });
  }

  return rows;
}

class EvidenceService {
  constructor(store, credentials, getMachines = () => null) {
    this.store = store;
    this.credentials = credentials;
    this.getMachines = getMachines;
    this.store.ensureDir("settings");
  }

  getConnectorsConfig() {
    const doc = this.store.readJson(CONNECTORS_FILE, {
      schema_version: 1,
      splunk: null,
      savedTargets: [],
      recentWorkspaces: [],
      loginProfiles: [
        { label: "Unauthenticated", notes: "External unauthenticated vantage only" },
        { label: "Authenticated User", notes: "Standard tenant user role" },
        { label: "Read-only Auditor", notes: "Read-only configuration & posture viewer role" },
      ],
    });
    const cleanedTargets = (doc.savedTargets || []).filter(
      (t) => !LEGACY_FAKE_TARGETS.has(t.value),
    );
    if (cleanedTargets.length !== (doc.savedTargets || []).length) {
      doc.savedTargets = cleanedTargets;
      this.store.writeJson(CONNECTORS_FILE, doc);
    }
    return {
      schema_version: 1,
      splunk: doc.splunk
        ? {
            url: doc.splunk.url,
            defaultIndex: doc.splunk.defaultIndex || "main",
            configured: Boolean(doc.splunk.tokenRef),
          }
        : null,
      savedTargets: cleanedTargets,
      recentWorkspaces: (doc.recentWorkspaces || []).filter((p) => {
        try {
          return typeof p === "string" && path.isAbsolute(p) && fs.statSync(p).isDirectory();
        } catch {
          return false;
        }
      }),
      loginProfiles: doc.loginProfiles || [],
    };
  }

  recordRecentWorkspace(dirPath) {
    if (typeof dirPath !== "string" || !path.isAbsolute(dirPath)) return;
    const raw = this.store.readJson(CONNECTORS_FILE, {
      schema_version: 1,
      splunk: null,
      ...this.getConnectorsConfig(),
    });
    const existing = (raw.recentWorkspaces || []).filter((p) => p !== dirPath);
    raw.recentWorkspaces = [dirPath, ...existing].slice(0, 10);
    this.store.writeJson(CONNECTORS_FILE, raw);
  }

  saveSplunkConnector({ url, defaultIndex = "main", token }) {
    const cleanUrl = String(url || "").trim().replace(/\/+$/, "");
    let parsed;
    try {
      parsed = new URL(cleanUrl);
    } catch {
      throw new Error("Enter a valid Splunk management URL (e.g. https://splunk.internal:8089).");
    }
    if (!["https:", "http:"].includes(parsed.protocol)) {
      throw new Error("Splunk URL must use https:// (or http:// on local lab loopback).");
    }
    if (
      parsed.protocol === "http:" &&
      !["localhost", "127.0.0.1", "::1"].includes(parsed.hostname)
    ) {
      throw new Error("Plaintext HTTP Splunk connections are restricted to localhost / 127.0.0.1.");
    }

    const raw = this.store.readJson(CONNECTORS_FILE, {
      schema_version: 1,
      splunk: null,
      savedTargets: this.getConnectorsConfig().savedTargets,
      loginProfiles: this.getConnectorsConfig().loginProfiles,
    });
    const oldRef = raw.splunk?.tokenRef || null;
    let nextRef = oldRef;
    if (typeof token === "string" && token.trim()) {
      nextRef = this.credentials.putSecret("splunk_token", token.trim());
    }
    if (!nextRef) {
      throw new Error("Enter the Splunk Bearer / Session token.");
    }
    raw.splunk = {
      url: cleanUrl,
      defaultIndex: String(defaultIndex || "main").trim().slice(0, 80) || "main",
      tokenRef: nextRef,
      updated_at: new Date().toISOString(),
    };
    this.store.writeJson(CONNECTORS_FILE, raw);
    if (oldRef && oldRef !== nextRef) {
      this.credentials.deleteSecret(oldRef);
    }
    return this.getConnectorsConfig();
  }

  removeSplunkConnector() {
    const raw = this.store.readJson(CONNECTORS_FILE, null);
    if (raw?.splunk?.tokenRef) {
      this.credentials.deleteSecret(raw.splunk.tokenRef);
    }
    if (raw) {
      raw.splunk = null;
      this.store.writeJson(CONNECTORS_FILE, raw);
    }
    return this.getConnectorsConfig();
  }

  async testSplunkConnector() {
    const raw = this.store.readJson(CONNECTORS_FILE, null);
    if (!raw?.splunk?.tokenRef) {
      throw new Error("Configure the Splunk connector first.");
    }
    const token = this.credentials.getSecret(raw.splunk.tokenRef, "splunk_token");
    const endpoint = `${raw.splunk.url}/services/server/info?output_mode=json`;
    const resp = await fetch(endpoint, {
      method: "GET",
      headers: { Authorization: `Bearer ${token}`, Accept: "application/json" },
      signal: AbortSignal.timeout(8000),
    });
    if (resp.status === 401 || resp.status === 403) {
      throw new Error("Splunk rejected the token (401/403).");
    }
    if (!resp.ok) {
      throw new Error(`Splunk answered with HTTP ${resp.status}.`);
    }
    return { ok: true, status: resp.status };
  }

  saveTargetPreset({ subject, value, label }) {
    if (!["Web App", "Network", "Appliance"].includes(subject)) {
      throw new Error("Invalid target category.");
    }
    const cleanValue = String(value || "").trim().slice(0, 240);
    const cleanLabel = String(label || cleanValue).trim().slice(0, 80);
    if (!cleanValue) throw new Error("Enter a target URL, CIDR, or device identifier.");
    const raw = this.store.readJson(CONNECTORS_FILE, {
      schema_version: 1,
      splunk: null,
      ...this.getConnectorsConfig(),
    });
    raw.savedTargets = [
      ...(raw.savedTargets || []).filter((t) => !(t.subject === subject && t.value === cleanValue)),
      { subject, value: cleanValue, label: cleanLabel },
    ];
    this.store.writeJson(CONNECTORS_FILE, raw);
    return this.getConnectorsConfig();
  }

  removeTargetPreset(subject, value) {
    const raw = this.store.readJson(CONNECTORS_FILE, null);
    if (raw) {
      raw.savedTargets = (raw.savedTargets || []).filter(
        (t) => !(t.subject === subject && t.value === value),
      );
      this.store.writeJson(CONNECTORS_FILE, raw);
    }
    return this.getConnectorsConfig();
  }

  saveLoginProfile({ label, notes }) {
    const cleanLabel = String(label || "").trim().slice(0, 80);
    if (!cleanLabel) throw new Error("Enter a login profile label.");
    const raw = this.store.readJson(CONNECTORS_FILE, {
      schema_version: 1,
      splunk: null,
      ...this.getConnectorsConfig(),
    });
    raw.loginProfiles = [
      ...(raw.loginProfiles || []).filter((l) => l.label !== cleanLabel),
      { label: cleanLabel, notes: String(notes || "").trim().slice(0, 240) },
    ];
    this.store.writeJson(CONNECTORS_FILE, raw);
    return this.getConnectorsConfig();
  }

  async captureSnapshot(revision, config, options = {}) {
    const capturedAt = new Date().toISOString();
    if (config.mode === "Coding") {
      return this._captureCodingSnapshot(revision, config, options, capturedAt);
    }
    if (config.mode === "Blue") {
      return this._captureBlueSnapshot(revision, config, options, capturedAt);
    }
    return this._captureRedSnapshot(revision, config, options, capturedAt);
  }

  async _captureCodingSnapshot(revision, config, options, capturedAt) {
    const workspacePath = String(config.workspacePath || "").trim();
    const isRemote = Boolean(config.machineId && config.machineId !== "local");

    if (isRemote) {
      if (!workspacePath) {
        throw new Error("Choose a remote VM workspace folder first.");
      }
      const machines = this.getMachines();
      if (!machines) {
        throw new Error("SSH machine service is unavailable.");
      }
      const remote = await machines.listTopLevelWorkspace(
        config.machineId,
        workspacePath,
        { autoCreate: false },
      );
      config.workspacePath = remote.resolvedPath;
      config.machineLabel = remote.machineLabel;

      const rawRows = [
        {
          timestamp: capturedAt,
          actor:
            path.posix.basename(remote.resolvedPath) || remote.resolvedPath,
          action: "workspace_root",
          outcome: "Mounted (SSH)",
          exception: false,
          summary: `Remote SSH workspace (${remote.machineLabel}): ${remote.resolvedPath} (${remote.entries.length} top-level entries visible to Agent Core Rust tools over OpenSSH).`,
        },
        ...remote.entries.map((entry) => ({
          timestamp: capturedAt,
          actor: entry.name,
          action: entry.isDir ? "directory" : "file",
          outcome: entry.isDir ? "Directory" : "File",
          exception: false,
          summary: `${entry.isDir ? "Folder" : "File"}: ${entry.name}`,
        })),
      ];

      const files = Array.isArray(options.files) ? options.files : [];
      const artifacts = files.map((f, i) => ({
        ref: `E${revision}#file-${i + 1}`,
        name: f.name,
        bytes: Buffer.byteLength(f.text || "", "utf8"),
        sha256: sha256(f.text || ""),
        preview: String(f.text || "").slice(0, MAX_ARTIFACT_PREVIEW_CHARS),
      }));

      return this._finalizeSnapshot({
        revision,
        capturedAt,
        sourceType: "remote_workspace",
        sourceLabel: `${remote.machineLabel}:${remote.resolvedPath}`,
        windowLabel: `SSH · ${remote.machineLabel} · ${path.posix.basename(remote.resolvedPath) || remote.resolvedPath}`,
        rawRows,
        labels: ["Workspace Items", "Flagged"],
        artifacts,
      });
    }

    if (!workspacePath || !path.isAbsolute(workspacePath)) {
      throw new Error("Choose a local workspace folder first.");
    }
    let stat;
    try {
      stat = fs.statSync(workspacePath);
    } catch {
      throw new Error("Selected workspace folder does not exist.");
    }
    if (!stat.isDirectory()) {
      throw new Error("Workspace path must be a directory.");
    }

    this.recordRecentWorkspace(workspacePath);

    let entries = [];
    try {
      entries = fs
        .readdirSync(workspacePath, { withFileTypes: true })
        .filter((d) => !["node_modules", ".git", "target", ".DS_Store"].includes(d.name))
        .slice(0, 60);
    } catch {
      entries = [];
    }

    const rawRows = [
      {
        timestamp: capturedAt,
        actor: path.basename(workspacePath) || workspacePath,
        action: "workspace_root",
        outcome: "Mounted",
        exception: false,
        summary: `Local workspace folder: ${workspacePath} (${entries.length} top-level entries visible to Agent Core Rust tools).`,
      },
      ...entries.map((entry) => ({
        timestamp: capturedAt,
        actor: entry.name,
        action: entry.isDirectory() ? "directory" : "file",
        outcome: entry.isDirectory() ? "Directory" : "File",
        exception: false,
        summary: `${entry.isDirectory() ? "Folder" : "File"}: ${entry.name}`,
      })),
    ];

    const files = Array.isArray(options.files) ? options.files : [];
    const artifacts = files.map((f, i) => ({
      ref: `E${revision}#file-${i + 1}`,
      name: f.name,
      bytes: Buffer.byteLength(f.text || "", "utf8"),
      sha256: sha256(f.text || ""),
      preview: String(f.text || "").slice(0, MAX_ARTIFACT_PREVIEW_CHARS),
    }));

    return this._finalizeSnapshot({
      revision,
      capturedAt,
      sourceType: "local_workspace",
      sourceLabel: workspacePath,
      windowLabel: `Workspace · ${path.basename(workspacePath) || workspacePath}`,
      rawRows,
      labels: ["Workspace Items", "Flagged"],
      artifacts,
    });
  }

  async _captureBlueSnapshot(revision, config, options, capturedAt) {
    if (config.machineId && config.machineId !== "local") {
      const machines = this.getMachines();
      if (machines) {
        const remote = await machines.listTopLevelWorkspace(
          config.machineId,
          config.workspacePath || "",
          { autoCreate: true },
        );
        config.workspacePath = remote.resolvedPath;
        config.machineLabel = remote.machineLabel;
      }
    }
    const sourceType = config.sourceType || "sample_stream";
    const files = Array.isArray(options.files) ? options.files : [];
    const pastedText = String(options.rawText || config.rawText || "").trim();

    if (sourceType === "splunk") {
      const raw = this.store.readJson(CONNECTORS_FILE, null);
      if (!raw?.splunk?.tokenRef) {
        throw new Error("Splunk connector is not configured. Add your Splunk URL and token in Settings → Connectors.");
      }
      const token = this.credentials.getSecret(raw.splunk.tokenRef, "splunk_token");
      const query = String(config.query || `index=${raw.splunk.defaultIndex || "main"}`).trim();
      const earliest = ["-15m", "-1h", "-24h"][config.rangeIndex ?? 0] || "-15m";
      const body = new URLSearchParams({
        search: query.startsWith("search ") || query.startsWith("|") ? query : `search ${query} | head ${MAX_VIEW_ROWS + 1}`,
        earliest_time: earliest,
        latest_time: "now",
        output_mode: "json",
      });
      const resp = await fetch(`${raw.splunk.url}/services/search/jobs/export`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/x-www-form-urlencoded",
        },
        body,
        signal: AbortSignal.timeout(20000),
      });
      if (!resp.ok) {
        throw new Error(`Splunk search failed with HTTP ${resp.status}.`);
      }
      const text = await resp.text();
      const parsed = parseStructuredEventText(text);
      return this._finalizeSnapshot({
        revision,
        capturedAt,
        sourceType: "splunk",
        sourceLabel: `Splunk · ${query.slice(0, 60)}`,
        windowLabel: SAMPLE_RANGES[config.rangeIndex ?? 0] || "Custom window",
        rawRows: parsed,
        labels: ["Normal", "Flagged"],
        artifacts: [],
      });
    }

    if (sourceType === "log_import" || files.length > 0 || pastedText.length > 0) {
      const combinedText = [
        pastedText,
        ...files.map((f) => f.text || ""),
      ]
        .filter(Boolean)
        .join("\n");
      const parsed = parseStructuredEventText(combinedText);
      if (!parsed.length) {
        throw new Error("Paste event lines or attach a non-empty log/JSONL/CSV file to capture an evidence snapshot.");
      }
      const labelSource = files.length
        ? files.map((f) => f.name).join(", ")
        : config.streamLabel || "Imported Events";
      return this._finalizeSnapshot({
        revision,
        capturedAt,
        sourceType: "log_import",
        sourceLabel: labelSource,
        windowLabel: SAMPLE_RANGES[config.rangeIndex ?? 0] || "Captured window",
        rawRows: parsed,
        labels: ["Normal", "Flagged"],
        artifacts: files.map((f, idx) => ({
          ref: `E${revision}#file-${idx + 1}`,
          name: f.name,
          bytes: Buffer.byteLength(f.text || "", "utf8"),
          sha256: sha256(f.text || ""),
        })),
      });
    }

    // Default deterministic telemetry stream (conformance-ready 128-event dataset + refresh support)
    const streamIndex = Number.isInteger(config.streamIndex) ? config.streamIndex : 0;
    const rangeIndex = Number.isInteger(config.rangeIndex) ? config.rangeIndex : 0;
    const extraLateEvents = Math.max(0, Number(options.extraLateEvents || 0));
    const sample = buildSampleStreamRows({ streamIndex, rangeIndex, extraLateEvents });
    return this._finalizeSnapshot({
      revision,
      capturedAt,
      sourceType: "sample_stream",
      sourceLabel: `Telemetry · ${SAMPLE_STREAMS[streamIndex] || "Authentication"}`,
      windowLabel: SAMPLE_RANGES_UTC[rangeIndex] || SAMPLE_RANGES_UTC[0],
      rawRows: sample.rows,
      binsOverride: sample.bins,
      labels: sample.labels,
      artifacts: [],
      isSample: true,
    });
  }

  async _captureRedSnapshot(revision, config, options, capturedAt) {
    const subject = config.subject || "Web App";
    const target = String(config.target || "portal.example.test").trim();
    const loginLabel = String(config.loginLabel || "Unauthenticated").trim();
    const includeSubdomains = Boolean(config.includeSubdomains);
    const notes = String(options.rawText ?? config.notes ?? "").trim();
    const files = Array.isArray(options.files) ? options.files : [];
    const isRemote = Boolean(config.machineId && config.machineId !== "local");

    if (isRemote) {
      const machines = this.getMachines();
      if (machines) {
        const remote = await machines.listTopLevelWorkspace(
          config.machineId,
          config.workspacePath || "",
          { autoCreate: true },
        );
        config.workspacePath = remote.resolvedPath;
        config.machineLabel = remote.machineLabel;
      }
    }

    const rawRows = [
      {
        timestamp: capturedAt,
        actor: loginLabel,
        action: "scope_declaration",
        outcome: "In Scope",
        exception: false,
        summary: `${subject} target: ${target} · Auth profile: ${loginLabel}${
          subject === "Web App"
            ? includeSubdomains
              ? " · Subdomains (*.domain) included"
              : " · Exact origin only (subdomains excluded)"
            : ""
        }`,
      },
    ];

    if (isRemote && config.workspacePath) {
      rawRows.push({
        timestamp: capturedAt,
        actor: config.machineLabel || config.machineId,
        action: "execution_host",
        outcome: "Remote SSH",
        exception: false,
        summary: `Remote execution VM: ${config.machineLabel || config.machineId} · Working folder: ${config.workspacePath} (live Agent Core Rust tools over OpenSSH).`,
      });
    } else if (config.workspacePath) {
      rawRows.push({
        timestamp: capturedAt,
        actor: "Local Machine",
        action: "execution_host",
        outcome: "Local Folder",
        exception: false,
        summary: `Local working folder: ${config.workspacePath} (live Agent Core Rust tools enabled).`,
      });
    }

    if (notes) {
      const noteLines = notes.split(/\r?\n/).filter((l) => l.trim());
      for (const line of noteLines) {
        const exc = isExceptionRow("", "", line);
        rawRows.push({
          timestamp: capturedAt,
          actor: target,
          action: "recon_note",
          outcome: exc ? "Risk Note" : "Observation",
          exception: exc,
          summary: line.trim().slice(0, 360),
        });
      }
    }

    if (subject === "Web App" && options.probeHttp) {
      const probed = await probeWebAppHeaders(target);
      rawRows.push(...probed);
    }

    const artifacts = [];
    for (let i = 0; i < files.length; i++) {
      const f = files[i];
      const text = String(f.text || "");
      const artRef = `E${revision}#file-${i + 1}`;
      artifacts.push({
        ref: artRef,
        name: f.name,
        bytes: Buffer.byteLength(text, "utf8"),
        sha256: sha256(text),
        preview: text.slice(0, MAX_ARTIFACT_PREVIEW_CHARS),
      });
      const lines = text.split(/\r?\n/).filter((l) => l.trim());
      const snippet = lines.slice(0, 4).join(" | ").slice(0, 320);
      rawRows.push({
        timestamp: capturedAt,
        actor: f.name,
        action: "attached_artifact",
        outcome: `${Math.ceil(Buffer.byteLength(text, "utf8") / 1024)} KiB`,
        exception: isExceptionRow("", "", text.slice(0, 4000)),
        summary: `Artifact ${f.name} (${artRef}): ${snippet}`,
      });
    }

    return this._finalizeSnapshot({
      revision,
      capturedAt,
      sourceType: options.probeHttp ? "http_surface_probe" : files.length || notes ? "target_evidence" : "target_scope",
      sourceLabel: `${subject} · ${target}`,
      windowLabel: `${loginLabel}${subject === "Web App" && includeSubdomains ? " · Subdomains" : ""}`,
      rawRows,
      labels: ["Observations", "Risk Indicators"],
      artifacts,
    });
  }

  _finalizeSnapshot({
    revision,
    capturedAt,
    sourceType,
    sourceLabel,
    windowLabel,
    rawRows,
    binsOverride = null,
    labels = ["Normal", "Flagged"],
    artifacts = [],
    isSample = false,
  }) {
    const totalSupplied = rawRows.length;
    const truncated = totalSupplied > MAX_VIEW_ROWS;
    const kept = rawRows.slice(0, MAX_VIEW_ROWS).map((row, index) => ({
      ref: makeRef(revision, index + 1),
      timestamp: row.timestamp || capturedAt,
      actor: row.actor || "",
      action: row.action || "record",
      outcome: row.outcome || "Observed",
      exception: Boolean(row.exception),
      summary: row.summary || "",
    }));

    const exceptions = kept.filter((r) => r.exception).length;
    const normal = kept.length - exceptions;
    const bins = binsOverride || buildHistogramBins(kept, 24);
    const coverageNote = truncated
      ? `Partial window: showing ${MAX_VIEW_ROWS} of ${totalSupplied} records (${totalSupplied - MAX_VIEW_ROWS} omitted).`
      : `Complete snapshot: ${kept.length} of ${kept.length} records captured.`;

    const core = {
      revision,
      sourceType,
      sourceLabel,
      windowLabel,
      total: kept.length,
      totalSupplied,
      truncated,
      normal,
      exceptions,
      labels,
      rows: kept,
      artifacts: artifacts.map(({ ref, name, bytes, sha256: fileHash }) => ({
        ref,
        name,
        bytes,
        sha256: fileHash,
      })),
    };

    return {
      ...core,
      capturedAt,
      bins,
      coverageNote,
      isSample,
      artifacts,
      digest: computeSnapshotDigest(core),
    };
  }
}

module.exports = {
  EvidenceService,
  SAMPLE_STREAMS,
  SAMPLE_RANGES,
  SAMPLE_RANGES_UTC,
  parseStructuredEventText,
  buildSampleStreamRows,
};
