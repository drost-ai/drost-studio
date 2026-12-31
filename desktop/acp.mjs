// One child per connection. Only this module speaks ACP; no raw RPC over IPC.
import { spawn } from "node:child_process";
import { Readable, Writable } from "node:stream";
import { randomUUID } from "node:crypto";
import {
  ClientSideConnection,
  ndJsonStream,
  PROTOCOL_VERSION,
} from "@agentclientprotocol/sdk";

const providers = new Map([
  ["openai", "OPENAI_API_KEY"],
  ["anthropic", "ANTHROPIC_API_KEY"],
]);

const VALID_PERMISSION_MODES = new Set([
  "default",
  "acceptEdits",
  "bypassPermissions",
]);

const PERMISSION_KINDS = new Set([
  "allow_once",
  "allow_always",
  "reject_once",
  "reject_always",
]);

const isRecord = (value) =>
  value !== null && typeof value === "object" && !Array.isArray(value);
const nonBlank = (value) => typeof value === "string" && !!value.trim();

// ACP uses an explicit boolean for load, but capability objects (even {})
// for the other lifecycle methods. These report agent support, not grants.
function negotiatedCapabilities(agent) {
  const session = agent?.sessionCapabilities;
  const prompt = agent?.promptCapabilities;
  return Object.freeze({
    loadSession: agent?.loadSession === true,
    closeSession: isRecord(session?.close),
    listSessions: isRecord(session?.list),
    resumeSession: isRecord(session?.resume),
    forkSession: isRecord(session?.fork),
    deleteSession: isRecord(session?.delete),
    promptImage: prompt?.image === true,
    promptAudio: prompt?.audio === true,
    embeddedContext: prompt?.embeddedContext === true,
  });
}

function reportedUsage(usage) {
  // usage_update.used/size describe the context window, not prompt usage.
  const counts = {};
  for (const key of ["inputTokens", "outputTokens"]) {
    if (Number.isSafeInteger(usage?.[key]) && usage[key] >= 0) {
      counts[key] = usage[key];
    }
  }
  return Object.keys(counts).length ? counts : undefined;
}

const MAX_PLAN_UPDATES = 128;

// A v1 plan is a complete snapshot, never a patch. Reject it atomically rather
// than dropping steps, fabricating defaults, or confusing invalid input with [].
export function boundedPlan(entries) {
  if (!Array.isArray(entries) || entries.length > 64) return;
  const plan = [];
  for (const entry of entries) {
    if (!isRecord(entry)) return;
    const { content, status, priority } = entry;
    if (
      !nonBlank(content) ||
      Buffer.byteLength(content) > 1024 ||
      !content.isWellFormed() ||
      /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/.test(content) ||
      !["pending", "in_progress", "completed"].includes(status) ||
      !["high", "medium", "low"].includes(priority)
    )
      return;
    plan.push({ content, status, priority });
  }
  if (Buffer.byteLength(JSON.stringify(plan)) <= 16 * 1024) return plan;
}

// SDK 1.9 skips malformed entries and coerces non-arrays to []. Filter only
// plan notifications on the already size-limited stream, before that lossy
// conversion. The SDK and sessionUpdate below still handle all dispatch.
function filterPlans(message, controller) {
  const { method, params } = message;
  if (
    method === "session/update" &&
    !("id" in message) &&
    params?.update?.sessionUpdate === "plan"
  ) {
    if (!nonBlank(params.sessionId)) return;
    const entries = boundedPlan(params.update.entries);
    if (!entries) return;
    message.params = {
      sessionId: params.sessionId,
      update: { sessionUpdate: "plan", entries },
    };
  }
  controller.enqueue(message);
}

class SessionLoadError extends Error {}

export function launchSettings(provider, model, key) {
  if (provider === "offline") return { args: ["--offline"], env: {} };
  const variable = providers.get(provider);
  if (
    !variable ||
    typeof model !== "string" ||
    !/^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,119}$/.test(model) ||
    typeof key !== "string" ||
    !/^[!-~]{1,4096}$/.test(key)
  )
    throw new Error("Invalid provider settings");
  return {
    args: ["--provider", provider, "--model", model],
    env: { [variable]: key },
  };
}

function extractToolOutput(update) {
  if (typeof update.rawOutput === "string" && update.rawOutput.trim()) {
    return update.rawOutput;
  }
  if (Array.isArray(update.content)) {
    const parts = [];
    for (const item of update.content) {
      if (
        item?.type === "content" &&
        item.content?.type === "text" &&
        typeof item.content.text === "string" &&
        item.content.text
      ) {
        parts.push(item.content.text);
      }
    }
    if (parts.length) return parts.join("\n");
  }
  return null;
}

class IdleTimeoutError extends Error {
  constructor(ms) {
    super(`Idle timed out after ${ms}ms`);
    this.name = "IdleTimeoutError";
  }
}

function createIdleWatchdog(idleMs, signal) {
  let timer;
  let paused = false;
  let settled = false;
  let rejectPromise;
  let onAbort;

  const arm = () => {
    clearTimeout(timer);
    if (settled || paused) return;
    timer = setTimeout(() => {
      if (settled || paused) return;
      settled = true;
      rejectPromise(new IdleTimeoutError(idleMs));
    }, idleMs);
  };

  const promise = new Promise((_, reject) => {
    rejectPromise = reject;
    if (signal) {
      onAbort = () => {
        settled = true;
        clearTimeout(timer);
        reject(signal.reason);
      };
      if (signal.aborted) {
        onAbort();
        return;
      }
      signal.addEventListener("abort", onAbort, { once: true });
    }
    arm();
  });

  return {
    promise,
    touch() {
      if (!settled && !paused) arm();
    },
    pause() {
      paused = true;
      clearTimeout(timer);
    },
    resume() {
      if (!settled) {
        paused = false;
        arm();
      }
    },
    dispose() {
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
    },
  };
}

async function within(work, ms, signal) {
  let timer, onAbort;
  try {
    return await Promise.race([
      work,
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error("Timed out")), ms);
        if (signal) {
          onAbort = () => reject(signal.reason);
          if (signal.aborted) onAbort();
          else signal.addEventListener("abort", onAbort, { once: true });
        }
      }),
    ]);
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", onAbort);
  }
}

export class AcpSessionRunner {
  #child;
  #client;
  #sid;
  #busy;
  #emit;
  #lifetime = new AbortController();
  #startup;
  #resumeId;
  #capabilities = negotiatedCapabilities();
  #sentTurns = new Set();
  #cancelTimer;
  #timeout;
  #cleanup;
  #onClose;
  #expectFirstParty;
  #pendingPermissions = new Map();

  constructor(file, cwd, options, emit) {
    this.#timeout = options.timeoutMs ?? 3600000;
    if (typeof options.cleanup === "function") this.#cleanup = options.cleanup;
    if (typeof options.onClose === "function") this.#onClose = options.onClose;
    this.#resumeId = options.resumeId;
    this.#expectFirstParty = options.expectFirstParty !== false;
    this.cwd = cwd;
    if (typeof emit === "function") this.#emit = emit;
    this.info = {
      token: randomUUID(),
      runtimeId: options.runtimeId || "drost-core",
      runtimeName: options.runtimeName || "Drost Core",
      providerId: options.providerId || "offline",
      profile: options.profileName || "Offline Diagnostic",
      model: options.model || "offline-check",
      agentName: null,
      agentVersion: null,
      sessionId: null,
      resumed: false,
      capabilities: this.#capabilities,
      permissionMode: null,
      availableModes: [],
    };

    let child;
    try {
      child = this.#child = spawn(file, options.args || [], {
        cwd: options.spawnCwd || cwd,
        env: options.env || {},
        shell: false,
        stdio: ["pipe", "pipe", "ignore"],
      });
    } catch (err) {
      this.#stop();
      throw err;
    }

    const lost = () => this.#fail();
    child.once("error", lost);
    child.once("exit", lost);
    child.stdin.on("error", lost);
    child.stdout.on("error", lost);

    const stream = ndJsonStream(
      Writable.toWeb(child.stdin),
      Readable.toWeb(child.stdout),
      { maxMessageBytes: 4 * 1024 * 1024 },
    );
    stream.readable = stream.readable.pipeThrough(
      new TransformStream({ transform: filterPlans }),
    );

    this.#client = new ClientSideConnection(
      () => ({
        requestPermission: async (params) => {
          const turn = this.#busy;
          if (
            this.closed ||
            !this.#emit ||
            !turn ||
            turn.stopping ||
            params.sessionId !== this.#sid ||
            !nonBlank(params.toolCall?.toolCallId) ||
            !Array.isArray(params.options) ||
            !params.options.length
          ) {
            return { outcome: { outcome: "cancelled" } };
          }
          const requestId = `perm-${randomUUID().slice(0, 12)}`;
          const optionIds = new Set();
          const optionsList = [];
          for (const { optionId, name, kind } of params.options) {
            if (
              !nonBlank(optionId) ||
              optionIds.has(optionId) ||
              !nonBlank(name) ||
              !PERMISSION_KINDS.has(kind)
            ) {
              return { outcome: { outcome: "cancelled" } };
            }
            optionIds.add(optionId);
            optionsList.push({ optionId, name, kind });
          }
          const toolCall = {
            id: String(params.toolCall?.toolCallId || ""),
            title: String(
              params.toolCall?.title || params.toolCall?.name || "Tool",
            ),
            name: String(params.toolCall?.name || "Tool"),
            kind: String(params.toolCall?.kind || "other"),
            locations: Array.isArray(params.toolCall?.locations)
              ? params.toolCall.locations.map((l) => l?.path).filter(Boolean)
              : [],
            input: params.toolCall?.rawInput ?? null,
          };

          return new Promise((resolve) => {
            this.#pendingPermissions.set(requestId, {
              resolve,
              optionIds,
              turn,
            });
            turn.syncPause?.();
            try {
              this.#emit({
                type: "permission_request",
                token: this.info.token,
                id: turn.id,
                requestId,
                toolCall,
                options: optionsList,
              });
            } catch {
              this.resolvePermission(requestId, null);
            }
          });
        },
        sessionUpdate: async ({ sessionId, update }) => {
          const turn = this.#busy;
          if (this.closed || !this.#sid || sessionId !== this.#sid) return;
          turn?.touch?.();

          if (update.sessionUpdate === "current_mode_update") {
            if (typeof update.currentModeId === "string") {
              this.info.permissionMode = update.currentModeId;
              this.#emit?.({
                type: "mode_changed",
                token: this.info.token,
                modeId: update.currentModeId,
              });
            }
            return;
          }

          if (!turn) return;

          if (update.sessionUpdate === "plan") {
            if (turn.stopping || turn.planUpdates >= MAX_PLAN_UPDATES) return;
            turn.planUpdates++;
            turn.plan = Object.freeze(update.entries.map(Object.freeze));
            this.#emit?.({
              type: "plan",
              token: this.info.token,
              id: turn.id,
              plan: turn.plan,
            });
            return;
          }

          if (
            update.sessionUpdate === "agent_message_chunk" &&
            update.content?.type === "text"
          ) {
            const delta = update.content.text;
            turn.bytes += Buffer.byteLength(delta);
            if (turn.bytes > 4 * 1024 * 1024) {
              this.#fail();
              return;
            }
            turn.answer += delta;
            this.#emit?.({
              type: "chunk",
              token: this.info.token,
              id: turn.id,
              delta,
            });
            return;
          }

          if (
            update.sessionUpdate === "agent_thought_chunk" &&
            update.content?.type === "text"
          ) {
            const delta = update.content.text;
            if (
              Buffer.byteLength(turn.thinking) + Buffer.byteLength(delta) <=
              2 * 1024 * 1024
            ) {
              turn.thinking += delta;
              this.#emit?.({
                type: "thought",
                token: this.info.token,
                id: turn.id,
                delta,
              });
            }
            return;
          }

          if (
            update.sessionUpdate === "tool_call" ||
            update.sessionUpdate === "tool_call_update"
          ) {
            const callId = String(update.toolCallId || "");
            if (!callId) return;
            const prev = turn.toolCalls.get(callId) || {
              id: callId,
              title: "Tool",
              name: "Tool",
              kind: "other",
              status: "pending",
              locations: [],
              input: null,
              output: null,
            };
            const outText = extractToolOutput(update);
            const next = {
              id: callId,
              title: update.title || prev.title,
              name: update.name || prev.name,
              kind: update.kind || prev.kind,
              status: update.status || prev.status,
              locations:
                Array.isArray(update.locations) && update.locations.length
                  ? update.locations.map((l) => l?.path).filter(Boolean)
                  : prev.locations,
              input:
                update.rawInput !== undefined ? update.rawInput : prev.input,
              output: outText !== null ? outText : prev.output,
            };
            turn.toolCalls.set(callId, next);
            this.#emit?.({
              type: "tool_call",
              token: this.info.token,
              id: turn.id,
              toolCall: next,
            });
          }
        },
      }),
      stream,
    );
    this.#client.closed.then(lost, lost);
  }

  #cancelPendingPermissions() {
    for (const pending of this.#pendingPermissions.values()) {
      try {
        pending.resolve({ outcome: { outcome: "cancelled" } });
      } catch {
        /* ignore */
      }
    }
    this.#pendingPermissions.clear();
  }

  resolvePermission(requestId, optionId) {
    const pending = this.#pendingPermissions.get(requestId);
    if (!pending) return false;
    this.#pendingPermissions.delete(requestId);
    pending.turn?.syncPause?.();
    if (
      !this.closed &&
      pending.turn === this.#busy &&
      !pending.turn.stopping &&
      pending.optionIds.has(optionId)
    ) {
      pending.resolve({
        outcome: { outcome: "selected", optionId },
      });
    } else {
      pending.resolve({ outcome: { outcome: "cancelled" } });
    }
    return true;
  }

  async setPermissionMode(modeId) {
    if (
      this.closed ||
      !this.#sid ||
      !VALID_PERMISSION_MODES.has(modeId) ||
      !this.info.availableModes.some((mode) => mode?.id === modeId)
    ) {
      throw new Error("Invalid session permission mode");
    }
    await within(
      this.#client.setSessionMode({
        sessionId: this.#sid,
        modeId,
      }),
      5000,
      this.#lifetime.signal,
    );
    this.info.permissionMode = modeId;
    return modeId;
  }

  start() {
    if (this.closed) return Promise.reject(new Error("Agent startup failed"));
    return (this.#startup ??= this.#start());
  }

  async #loadSession(params) {
    const sessionId = this.#resumeId;
    if (!nonBlank(sessionId))
      throw new SessionLoadError("Invalid ACP resume ID");
    if (!this.#capabilities.loadSession) {
      throw new SessionLoadError("Agent does not support ACP session/load");
    }
    // A compliant agent streams history before replying. Do not bind #sid or
    // accept a turn/permission while that replay is in progress. A successful
    // load normally returns modes/config only, not a new session ID.
    const result = await within(
      this.#client.loadSession({ ...params, sessionId }),
      8000,
      this.#lifetime.signal,
    ).catch(() => null);
    if (
      !isRecord(result) ||
      (result.sessionId !== undefined && result.sessionId !== sessionId)
    ) {
      throw new SessionLoadError("Failed to load the saved ACP session");
    }
    return { sessionId, modes: result.modes };
  }

  async #start() {
    const { signal } = this.#lifetime;
    try {
      const hello = await within(
        this.#client.initialize({
          protocolVersion: PROTOCOL_VERSION,
          clientCapabilities: {},
          clientInfo: { name: "drost-studio", version: "0.1.0-alpha" },
        }),
        8000,
        signal,
      );
      // Startup credentials have been read. Release them before new/load.
      this.#releaseLaunch();
      signal.throwIfAborted();
      const capabilities = negotiatedCapabilities(hello.agentCapabilities);
      if (hello.protocolVersion !== PROTOCOL_VERSION) {
        throw new Error("Unsupported ACP protocol version");
      }
      if (
        this.#expectFirstParty &&
        ((hello.agentInfo?.name !== "drost-core" &&
          hello.agentInfo?.name !== "agent-core-acp") ||
          !capabilities.closeSession)
      ) {
        throw new Error("Unsupported first-party ACP runtime");
      }
      this.info.agentName = hello.agentInfo?.name || "acp-agent";
      this.info.agentVersion = hello.agentInfo?.version || "unknown";
      this.info.capabilities = this.#capabilities = capabilities;

      const params = { cwd: this.cwd, mcpServers: [] };
      const resuming = this.#resumeId !== undefined;
      const session = resuming
        ? await this.#loadSession(params)
        : await within(this.#client.newSession(params), 8000, signal);
      signal.throwIfAborted();
      if (!nonBlank(session?.sessionId)) throw new Error("Session unavailable");
      this.info.sessionId = this.#sid = session.sessionId;
      this.info.resumed = resuming;
      if (session.modes) {
        this.info.permissionMode = session.modes.currentModeId || null;
        this.info.availableModes = Array.isArray(session.modes.availableModes)
          ? session.modes.availableModes
          : [];
      }
      return this.info;
    } catch (error) {
      this.#fail();
      // An intentional close is distinct from a lost connection or load error.
      if (signal.reason?.name === "AbortError") throw signal.reason;
      // Never surface agent error text, retry a load, or silently start fresh.
      if (error instanceof SessionLoadError) throw error;
      throw new Error("Agent startup failed");
    }
  }

  get active() {
    return !!this.#busy;
  }

  get closed() {
    return this.#lifetime.signal.aborted;
  }

  async prompt(id, text) {
    if (
      this.closed ||
      !this.#sid ||
      this.active ||
      !Number.isSafeInteger(id) ||
      typeof text !== "string" ||
      !text.trim() ||
      Buffer.byteLength(text) > 245760 ||
      Buffer.byteLength(JSON.stringify(text)) > 950000
    ) {
      return {
        error:
          "Check the message size (240 KiB total) and wait for the previous turn.",
      };
    }
    if (this.#sentTurns.has(id)) {
      return { error: "This turn was already submitted." };
    }
    this.#sentTurns.add(id);
    const watchdog = createIdleWatchdog(this.#timeout, this.#lifetime.signal);
    const turn = (this.#busy = {
      id,
      bytes: 0,
      planUpdates: 0,
      answer: "",
      thinking: "",
      toolCalls: new Map(),
      touch: () => watchdog.touch(),
      syncPause: () => {
        if (this.#pendingPermissions.size > 0) watchdog.pause();
        else watchdog.resume();
      },
    });
    const output = () => ({
      answer: turn.answer,
      thinking: turn.thinking,
      toolCalls: [...turn.toolCalls.values()],
      ...(turn.plan && { plan: turn.plan }),
    });
    try {
      const result = await Promise.race([
        this.#client.prompt({
          sessionId: this.#sid,
          prompt: [{ type: "text", text }],
        }),
        watchdog.promise,
      ]);
      const usage = reportedUsage(result.usage);
      return {
        reason: result.stopReason,
        ...(usage && { usage }),
        ...output(),
      };
    } catch (error) {
      if (error instanceof IdleTimeoutError) {
        this.#fail();
        const mins = Math.floor(this.#timeout / 60000);
        const label =
          mins >= 1
            ? `${mins}m`
            : `${Math.max(1, Math.round(this.#timeout / 1000))}s`;
        return {
          error: `Agent timed out after ${label} without activity. Retry or send a follow-up to continue.`,
          ...output(),
        };
      }
      if (
        Number.isInteger(error?.code) &&
        !this.closed &&
        error.code !== -32002
      ) {
        const rawDetail =
          typeof error?.data?.reason === "string" && error.data.reason.trim()
            ? error.data.reason.trim()
            : typeof error?.message === "string" &&
                error.message.trim() &&
                error.message.trim() !== "Drost Core turn failed" &&
                error.message.trim() !== "Internal error"
              ? error.message.trim()
              : "";
        const safeDetail = rawDetail
          .replace(/[\x00-\x1f\x7f]+/g, " ")
          .replace(/\s+/g, " ")
          .slice(0, 480)
          .trim();
        return {
          error: safeDetail
            ? `The agent could not complete this turn: ${safeDetail}`
            : "The agent could not complete this turn. Check the model, key, network and token limits in Settings -> Providers.",
          ...output(),
        };
      }
      this.#fail();
      return {
        error: "Agent connection ended. Start a new run to continue.",
        ...output(),
      };
    } finally {
      watchdog.dispose();
      this.#cancelPendingPermissions();
      this.#busy = undefined;
      clearTimeout(this.#cancelTimer);
    }
  }

  async cancel(id) {
    if (
      this.closed ||
      !this.active ||
      this.#busy.id !== id ||
      this.#busy.stopping
    )
      return;
    this.#busy.stopping = true;
    this.#cancelPendingPermissions();
    this.#cancelTimer = setTimeout(() => this.#fail(), 5000);
    try {
      await this.#client.cancel({ sessionId: this.#sid });
    } catch {
      this.#fail();
    }
  }

  #releaseLaunch() {
    const cleanup = this.#cleanup;
    this.#cleanup = undefined;
    cleanup?.();
  }

  #stop(reason) {
    this.#lifetime.abort(reason);
    this.#sentTurns.clear();
    clearTimeout(this.#cancelTimer);
    this.#cancelPendingPermissions();
    try {
      this.#releaseLaunch();
    } catch {
      // A cleanup failure must not prevent terminating the child.
    }
    const onClose = this.#onClose;
    this.#onClose = undefined;
    try {
      onClose?.();
    } catch {
      // Ignore session close hook errors during teardown.
    }
  }

  #fail() {
    if (this.closed) return;
    this.#stop(new Error("Agent connection ended"));
    this.#terminate();
    this.#emit?.({ type: "lost", token: this.info.token });
  }

  #terminate() {
    const child = this.#child;
    if (!child) return;
    try {
      child.stdin.end();
    } catch {
      /* ignore */
    }
    if (child.exitCode === null && child.signalCode === null) {
      const kill = setTimeout(() => {
        try {
          child.kill("SIGKILL");
        } catch {
          /* ignore */
        }
      }, 1000);
      kill.unref();
      child.once("exit", () => clearTimeout(kill));
    }
  }

  async close() {
    if (this.closed) return;
    this.#stop();
    try {
      if (this.#sid && this.#capabilities.closeSession) {
        await within(this.#client.closeSession({ sessionId: this.#sid }), 800);
      }
    } catch {
      /* ignore when closing during active shutdown */
    } finally {
      this.#terminate();
    }
  }
}

/**
 * Backward-compatible CodingAgent wrapper used by existing unit assertions in tests/acp.test.mjs.
 */
export class CodingAgent {
  #runner;
  static profileSettings({ home, profile, revision }) {
    if (
      !profile ||
      !/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,95}$/.test(profile.name) ||
      !home?.startsWith("/") ||
      !/^[0-9-]{1,100}$/.test(revision) ||
      !["settings", "local", "private-http", "codex"].includes(profile.access)
    )
      throw Error("Invalid profile");
    const args = ["--tess-profile", profile.name, "--revision", revision];
    if (profile.access === "codex") args.push("--use-codex-login");
    if (profile.access === "private-http") args.push("--allow-private-http");
    return { args, env: { HOME: home } };
  }

  constructor(file, cwd, config, emit) {
    const timeoutMs = config.provider === "tess" ? 3600000 : 300000;
    const { args, env } =
      config.provider === "tess"
        ? CodingAgent.profileSettings(config)
        : launchSettings(config.provider, config.model, config.key);
    this.#runner = new AcpSessionRunner(
      file,
      cwd,
      {
        args,
        env,
        timeoutMs,
        expectFirstParty: true,
        providerId: config.provider,
        profileName:
          config.provider === "tess" ? config.profile.name : config.provider,
        model: config.model,
      },
      emit,
    );
    this.info = {
      token: this.#runner.info.token,
      ...(config.provider === "tess" ? { profile: config.profile.name } : {}),
      provider: config.provider,
      model: config.model,
    };
  }

  async start() {
    await this.#runner.start();
    return this.info;
  }

  get active() {
    return this.#runner.active;
  }

  get closed() {
    return this.#runner.closed;
  }

  prompt(id, text) {
    return this.#runner.prompt(id, text);
  }

  cancel(id) {
    return this.#runner.cancel(id);
  }

  close() {
    return this.#runner.close();
  }
}
