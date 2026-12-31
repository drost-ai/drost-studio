const fs = require("node:fs");
const path = require("node:path");
const http = require("node:http");
const https = require("node:https");
const crypto = require("node:crypto");

const ANTHROPIC_DEFAULT_BASE = "https://api.anthropic.com/v1";
const OPENAI_DEFAULT_BASE = "https://api.openai.com/v1";
const OPENAI_CODEX_BASE = "https://chatgpt.com/backend-api/codex";

const HOP_BY_HOP_HEADERS = new Set([
  "connection",
  "keep-alive",
  "proxy-authenticate",
  "proxy-authorization",
  "te",
  "trailer",
  "transfer-encoding",
  "upgrade",
  "host",
  "authorization",
  "x-api-key",
]);

function constantTimeTokenMatch(expected, candidate) {
  if (typeof expected !== "string" || typeof candidate !== "string") {
    return false;
  }
  const a = Buffer.from(expected, "utf8");
  const b = Buffer.from(candidate, "utf8");
  if (a.length !== b.length || a.length === 0) return false;
  return crypto.timingSafeEqual(a, b);
}

function extractBearerOrApiKey(headers) {
  const auth = headers.authorization;
  if (typeof auth === "string") {
    const match = /^Bearer\s+(\S+)$/i.exec(auth.trim());
    if (match?.[1]) return match[1];
  }
  const apiKey = headers["x-api-key"];
  if (typeof apiKey === "string" && apiKey.trim()) {
    return apiKey.trim();
  }
  return "";
}

function readPrivateJsonFile(filePath, maxBytes = 2 * 1024 * 1024) {
  const stat = fs.lstatSync(filePath);
  if (!stat.isFile() || stat.isSymbolicLink() || stat.size > maxBytes) {
    throw new Error("Configuration file is unavailable or oversized.");
  }
  if (process.platform !== "win32" && (stat.mode & 0o077) !== 0) {
    throw new Error("Configuration file permissions must be private (0600).");
  }
  return JSON.parse(fs.readFileSync(filePath, "utf8"));
}

/**
 * Resolves a local `~/.tess/settings.json` profile into an upstream relay target
 * so real secrets stay on the Studio Host and never touch a remote SSH VM.
 */
function resolveTessRelayTarget({
  homeDir,
  profileName,
  requestedModel,
  consent = false,
}) {
  const settingsPath = path.join(homeDir, ".tess", "settings.json");
  const settings = readPrivateJsonFile(settingsPath);
  const raw = settings?.providerProfiles?.[profileName];
  if (!raw || typeof raw !== "object") {
    throw new Error(`Tess profile "${profileName}" was not found.`);
  }

  const kind = raw.kind === "anthropic" ? "anthropic" : "openai";
  const apiMode =
    kind === "anthropic"
      ? null
      : raw.apiMode === "chat_completions"
        ? "chat_completions"
        : raw.apiMode === "codex"
          ? "codex"
          : "responses";
  const model = (requestedModel || raw.defaultModel || "").trim();
  if (!model) {
    throw new Error(`Tess profile "${profileName}" has no default model.`);
  }

  let upstreamBaseUrl =
    typeof raw.baseUrl === "string" && raw.baseUrl.trim()
      ? raw.baseUrl.trim().replace(/\/+$/, "")
      : kind === "anthropic"
        ? ANTHROPIC_DEFAULT_BASE
        : apiMode === "codex"
          ? OPENAI_CODEX_BASE
          : OPENAI_DEFAULT_BASE;

  // Notice: in agent-core-rust, when baseUrl is omitted for Anthropic,
  // messages URL is https://api.anthropic.com/v1/messages?beta=true; when baseUrl
  // IS provided (e.g. https://api.kimi.com/coding or https://api.anthropic.com/v1),
  // agent-core-rust appends `/messages?beta=true` directly to baseUrl.
  // So upstreamBaseUrl already has the exact base path agent-core-rust expects!

  const authKind = raw.auth?.kind || (kind === "anthropic" ? "anthropic_api_key" : "openai_api_key");
  let upstreamHeaders = {};
  if (raw.headers && typeof raw.headers === "object" && !Array.isArray(raw.headers)) {
    for (const [k, v] of Object.entries(raw.headers)) {
      if (typeof v === "string" && v.trim()) {
        upstreamHeaders[k] = v.trim();
      }
    }
  }

  if (apiMode === "codex" && authKind === "openai_api_key_or_codex" && !raw.baseUrl) {
    if (!consent) {
      throw new Error("Codex requires explicit local login consent.");
    }
    const codexAuth = readPrivateJsonFile(path.join(homeDir, ".codex", "auth.json"));
    const token = codexAuth?.tokens?.access_token;
    if (typeof token !== "string" || !token.trim()) {
      throw new Error("Missing local Codex access token.");
    }
    upstreamHeaders.Authorization = `Bearer ${token.trim()}`;
  } else {
    const envKey = raw.auth?.envVar;
    const secret =
      envKey && typeof settings?.env?.[envKey] === "string"
        ? settings.env[envKey].trim()
        : "";
    if (!secret) {
      throw new Error(`Missing credentials for Tess profile "${profileName}".`);
    }
    if (authKind === "anthropic_api_key") {
      upstreamHeaders["x-api-key"] = secret;
    } else {
      upstreamHeaders.Authorization = `Bearer ${secret}`;
    }
  }

  // Build sanitized remote profile record pointing strictly to the ssh -R loopback relay
  const passthroughFields = {};
  for (const field of [
    "reasoningEffortEnabled",
    "maxContextLength",
    "maxOutputTokens",
    "compactionThresholdTokens",
    "compactionOutputTokens",
    "capabilities",
    "requestStartTimeoutMs",
    "streamIdleTimeoutMs",
    "chatTemplateKwargs",
    "openAiChatReasoning",
  ]) {
    if (raw[field] !== undefined) {
      passthroughFields[field] = raw[field];
    }
  }

  const remoteApiMode = apiMode === "codex" ? "responses" : apiMode;
  const protocol =
    kind === "anthropic"
      ? "Messages"
      : apiMode === "codex"
        ? "Codex"
        : remoteApiMode === "chat_completions"
          ? "Chat Completions"
          : "Responses";

  return {
    profileName,
    model,
    protocol,
    upstreamBaseUrl,
    upstreamHeaders,
    buildRemoteProfile(remoteRelayPort) {
      return {
        kind,
        ...(remoteApiMode ? { apiMode: remoteApiMode } : {}),
        defaultModel: model,
        baseUrl: `http://127.0.0.1:${remoteRelayPort}/relay`,
        auth: {
          kind: "custom_bearer",
          envVar: "DROST_RELAY_TOKEN",
        },
        ...passthroughFields,
      };
    },
  };
}

/**
 * Resolves a Studio-managed provider (`studio:<name>`) into an upstream relay target.
 */
function resolveStudioRelayTarget({
  name,
  record,
  model,
  secret,
}) {
  const kind = record.kind === "anthropic" ? "anthropic" : "openai";
  const apiMode =
    kind === "anthropic"
      ? null
      : record.api_mode === "responses"
        ? "responses"
        : "chat_completions";
  const upstreamBaseUrl = (
    record.base_url ||
    (kind === "anthropic" ? ANTHROPIC_DEFAULT_BASE : OPENAI_DEFAULT_BASE)
  )
    .trim()
    .replace(/\/+$/, "");

  const upstreamHeaders = {};
  if (!record.no_auth && secret) {
    if (kind === "anthropic" && !record.base_url) {
      upstreamHeaders["x-api-key"] = secret;
    } else {
      upstreamHeaders.Authorization = `Bearer ${secret}`;
    }
  }

  const protocol =
    kind === "anthropic"
      ? "Messages"
      : apiMode === "responses"
        ? "Responses"
        : "Chat Completions";

  const limitFields = {};
  if (Number.isInteger(record?.max_context_length) && record.max_context_length > 0) {
    limitFields.maxContextLength = record.max_context_length;
  }
  if (Number.isInteger(record?.max_output_tokens) && record.max_output_tokens > 0) {
    limitFields.maxOutputTokens = record.max_output_tokens;
  }
  if (
    Number.isInteger(record?.compaction_threshold_tokens) &&
    record.compaction_threshold_tokens > 0
  ) {
    limitFields.compactionThresholdTokens = record.compaction_threshold_tokens;
  }

  return {
    profileName: name,
    model,
    protocol,
    upstreamBaseUrl,
    upstreamHeaders,
    buildRemoteProfile(remoteRelayPort) {
      return {
        kind,
        ...(apiMode ? { apiMode } : {}),
        defaultModel: model,
        baseUrl: `http://127.0.0.1:${remoteRelayPort}/relay`,
        auth: {
          kind: "custom_bearer",
          envVar: "DROST_RELAY_TOKEN",
        },
        ...limitFields,
      };
    },
  };
}

/**
 * Starts a local-only (`127.0.0.1:0`) streaming HTTP LLM relay authenticated by a
 * single-use 256-bit random token. Suitable for forwarding over `ssh -R`.
 */
async function startLoopbackLlmRelay({
  upstreamBaseUrl,
  upstreamHeaders = {},
  timeoutMs = 600_000,
}) {
  const parsedBase = new URL(upstreamBaseUrl.replace(/\/+$/, ""));
  if (!["http:", "https:"].includes(parsedBase.protocol)) {
    throw new Error("Unsupported upstream LLM protocol.");
  }
  const relayToken = crypto.randomBytes(32).toString("hex");
  const sockets = new Set();
  const stats = {
    requests: 0,
    bytesIn: 0,
    bytesOut: 0,
    lastStatus: null,
    rejectedAuth: 0,
  };

  const server = http.createServer((req, res) => {
    req.socket.setNoDelay(true);
    const providedToken = extractBearerOrApiKey(req.headers);
    if (!constantTimeTokenMatch(relayToken, providedToken)) {
      stats.rejectedAuth += 1;
      res.writeHead(401, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: { message: "Unauthorized relay request" } }));
      return;
    }

    const rawUrl = req.url || "/";
    if (!rawUrl.startsWith("/relay/") && rawUrl !== "/relay") {
      res.writeHead(404, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: { message: "Unknown relay route" } }));
      return;
    }

    stats.requests += 1;
    const suffix = rawUrl.slice("/relay".length) || "/";
    const basePath = parsedBase.pathname.replace(/\/+$/, "");
    const targetPath = `${basePath}${suffix.startsWith("/") ? suffix : `/${suffix}`}`;

    const outHeaders = {};
    for (const [key, value] of Object.entries(req.headers)) {
      if (!key || HOP_BY_HOP_HEADERS.has(key.toLowerCase())) continue;
      if (value !== undefined) outHeaders[key] = value;
    }
    // Disable upstream gzip/br compression on streaming SSE so chunks pass unbuffered
    outHeaders["accept-encoding"] = "identity";
    for (const [key, value] of Object.entries(upstreamHeaders)) {
      outHeaders[key] = value;
    }

    const transport = parsedBase.protocol === "https:" ? https : http;
    const upstreamReq = transport.request(
      {
        protocol: parsedBase.protocol,
        hostname: parsedBase.hostname,
        port:
          parsedBase.port ||
          (parsedBase.protocol === "https:" ? 443 : 80),
        method: req.method || "POST",
        path: targetPath,
        headers: outHeaders,
        timeout: timeoutMs,
      },
      (upstreamRes) => {
        upstreamRes.socket?.setNoDelay?.(true);
        stats.lastStatus = upstreamRes.statusCode || 502;
        const responseHeaders = {};
        for (const [key, value] of Object.entries(upstreamRes.headers)) {
          if (!key || HOP_BY_HOP_HEADERS.has(key.toLowerCase())) continue;
          if (key.toLowerCase() === "content-length") {
            responseHeaders[key] = value;
          } else if (value !== undefined) {
            responseHeaders[key] = value;
          }
        }
        res.writeHead(upstreamRes.statusCode || 502, responseHeaders);
        if (typeof res.flushHeaders === "function") {
          res.flushHeaders();
        }
        upstreamRes.on("data", (chunk) => {
          stats.bytesOut += chunk.length;
          const ok = res.write(chunk);
          if (!ok) {
            upstreamRes.pause();
            res.once("drain", () => upstreamRes.resume());
          }
        });
        upstreamRes.on("end", () => {
          res.end();
        });
        upstreamRes.on("error", () => {
          res.destroy();
        });
      },
    );

    upstreamReq.on("socket", (sock) => {
      sock.setNoDelay(true);
    });
    upstreamReq.on("timeout", () => {
      upstreamReq.destroy(new Error("Upstream provider timed out"));
    });
    upstreamReq.on("error", (err) => {
      if (!res.headersSent) {
        stats.lastStatus = 502;
        res.writeHead(502, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            error: {
              message: `Studio Host LLM relay connection failed: ${err.code || "upstream_unreachable"}`,
            },
          }),
        );
      } else {
        res.destroy();
      }
    });

    req.on("data", (chunk) => {
      stats.bytesIn += chunk.length;
      const ok = upstreamReq.write(chunk);
      if (!ok) {
        req.pause();
        upstreamReq.once("drain", () => req.resume());
      }
    });
    req.on("end", () => {
      upstreamReq.end();
    });
    req.on("aborted", () => {
      upstreamReq.destroy();
    });
    res.on("close", () => {
      if (!res.writableEnded) {
        upstreamReq.destroy();
      }
    });
  });

  server.on("connection", (socket) => {
    socket.setNoDelay(true);
    sockets.add(socket);
    socket.once("close", () => sockets.delete(socket));
  });

  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      server.off("error", reject);
      resolve();
    });
  });

  const addr = server.address();
  const localPort = typeof addr === "object" && addr ? addr.port : 0;
  let closed = false;

  const close = () =>
    new Promise((resolve) => {
      if (closed) return resolve();
      closed = true;
      for (const sock of sockets) {
        try {
          sock.destroy();
        } catch {
          /* ignore */
        }
      }
      sockets.clear();
      server.close(() => resolve());
    });

  return {
    localPort,
    relayToken,
    stats: () => ({ ...stats }),
    close,
  };
}

module.exports = {
  startLoopbackLlmRelay,
  resolveTessRelayTarget,
  resolveStudioRelayTarget,
};
