import assert from "node:assert/strict";
import { channel } from "node:diagnostics_channel";
import { once } from "node:events";
import { createInterface } from "node:readline";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { AcpSessionRunner } from "../desktop/acp.mjs";

const cwd = fileURLToPath(new URL("./fixtures/", import.meta.url));
const fixture = fileURLToPath(
  new URL("./fixtures/continuity-acp.mjs", import.meta.url),
);

function launch(t, scenario, options = {}, onFrame) {
  const frames = [],
    wire = [];
  const cleanup = t.mock.fn();
  // Observe only this synchronous spawn. No process mocks, disk logs, network,
  // or test-only hooks in the runner. Wait for the actual child to exit.
  let child, runner;
  const children = channel("child_process");
  const observe = (event) => {
    child = event.process;
  };
  children.subscribe(observe);
  try {
    runner = new AcpSessionRunner(
      process.execPath,
      cwd,
      {
        args: [fixture, scenario],
        env: {},
        expectFirstParty: scenario === "bundled",
        timeoutMs: 3000,
        cleanup,
        ...options,
      },
      (frame) => {
        frames.push(frame);
        onFrame?.(frame);
      },
    );
  } finally {
    children.unsubscribe(observe);
  }
  const exited = once(child, "close");
  t.after(async () => {
    await runner.close();
    assert.deepEqual(await exited, [0, null]);
    assert.equal(cleanup.mock.callCount(), 1);
  });
  const stalled = Promise.withResolvers();
  createInterface({ input: child.stdout }).on("line", (line) => {
    const { method, params } = JSON.parse(line);
    if (method !== "_fixture/received") return;
    wire.push(params);
    if (scenario === `stall:${params.method}`) stalled.resolve();
  });
  const methods = () => wire.map((m) => m.method).filter(Boolean);
  return {
    runner,
    frames,
    wire,
    methods,
    cleanup,
    exited,
    stalled: stalled.promise,
  };
}

test("new session is single-flight, negotiates flags without grants and submits each turn once", async (t) => {
  const { runner, wire, methods, cleanup } = launch(t, "minimal");
  const [a, b] = await Promise.all([runner.start(), runner.start()]);
  assert.equal(a, b);
  assert.equal(a, await runner.start());
  assert.equal(cleanup.mock.callCount(), 1);
  assert.equal(a.sessionId, "new-session");
  assert.equal(a.resumed, false);
  assert.deepEqual(a.capabilities, {
    loadSession: true,
    closeSession: false,
    listSessions: true,
    resumeSession: true,
    forkSession: false,
    deleteSession: false,
    promptImage: true,
    promptAudio: false,
    embeddedContext: false,
  });
  assert.deepEqual(wire[0].params.clientCapabilities, {});
  assert.deepEqual(wire[0].params.clientInfo, {
    name: "drost-studio",
    version: "0.1.0-alpha",
  });
  assert.deepEqual(wire[1].params, { cwd, mcpServers: [] });
  const first = runner.prompt(1, "full");
  assert.ok((await runner.prompt(2, "overlap")).error);
  assert.equal((await first).answer, "new answer");
  assert.ok((await runner.prompt(1, "duplicate")).error);
  await runner.close();
  assert.deepEqual(methods(), ["initialize", "session/new", "session/prompt"]);
});

test("only genuine prompt counts survive, including zero, never totals, metadata or context usage", async (t) => {
  const { runner } = launch(t, "bundled");
  const info = await runner.start();
  assert.equal(info.capabilities.loadSession, false);
  assert.equal(info.capabilities.closeSession, true);
  assert.deepEqual((await runner.prompt(1, "full")).usage, {
    inputTokens: 23,
    outputTokens: 0,
  });
  assert.deepEqual((await runner.prompt(2, "partial")).usage, {
    outputTokens: 4,
  });
  for (const [i, text] of ["none", "invalid", "unsafe"].entries()) {
    const reply = await runner.prompt(3 + i, text);
    assert.equal(reply.reason, "end_turn");
    assert.ok(!Object.hasOwn(reply, "usage"));
  }
});

test("session/load binds its requested ID only after replay; history cannot request grants or leak into the turn", async (t) => {
  const resumeId = "saved-session";
  const { runner, frames, wire, methods } = launch(t, "load", { resumeId });
  const starting = runner.start();
  assert.ok((await runner.prompt(1, "too early")).error);
  const info = await starting;
  const reply = await runner.prompt(1, "full");
  assert.equal(info.sessionId, resumeId);
  assert.equal(info.resumed, true);
  assert.equal(info.permissionMode, "default");
  assert.deepEqual(
    info.availableModes.map((mode) => mode.id),
    ["default", "acceptEdits"],
  );
  assert.deepEqual(wire[1].params, {
    cwd,
    mcpServers: [],
    sessionId: resumeId,
  });
  assert.deepEqual(wire[2].result, { outcome: { outcome: "cancelled" } });
  assert.deepEqual(wire[3].params, {
    sessionId: resumeId,
    prompt: [{ type: "text", text: "full" }],
  });
  assert.equal(reply.answer, "new answer");
  assert.equal(reply.thinking, "");
  assert.deepEqual(reply.toolCalls, []);
  assert.ok(!Object.hasOwn(reply, "plan"));
  assert.deepEqual(frames, [
    { type: "chunk", id: 1, token: info.token, delta: "new answer" },
  ]);
  await assert.rejects(runner.setPermissionMode("bypassPermissions"));
  await runner.setPermissionMode("acceptEdits");
  assert.equal(info.permissionMode, "acceptEdits");
  await runner.close();
  assert.deepEqual(methods(), [
    "initialize",
    "session/load",
    "session/prompt",
    "session/set_mode",
    "session/close",
  ]);
});

const checking = {
  content: "Check scope",
  status: "in_progress",
  priority: "high",
};

test("v1 plans replace only this turn's list, with no metadata, grants or replay", async (t) => {
  const { runner, frames, wire } = launch(t, "plans", { resumeId: "saved" });
  const { token } = await runner.start();
  const result = await runner.prompt(1, "replace");
  const final = [
    { content: "Check scope", status: "completed", priority: "low" },
  ];
  assert.deepEqual(frames, [
    {
      type: "plan",
      token,
      id: 1,
      plan: [
        checking,
        { content: "Report", status: "pending", priority: "medium" },
      ],
    },
    { type: "plan", token, id: 1, plan: final },
  ]);
  assert.deepEqual(result.plan, final);
  assert.deepEqual(result.toolCalls, []);
  assert.equal(result.answer, "");
  assert.equal(runner.info.permissionMode, "default");
  assert.equal(wire.at(-1).method, "session/prompt");
  await runner.setPermissionMode("default"); // Peer also emits a plan while idle.
  assert.ok(!Object.hasOwn(await runner.prompt(2, "none"), "plan"));
  assert.deepEqual((await runner.prompt(3, "clear")).plan, []);
  assert.deepEqual(frames.slice(2), [
    { type: "mode_changed", token, modeId: "default" },
    { type: "plan", token, id: 3, plan: [checking] },
    { type: "plan", token, id: 3, plan: [] },
  ]);
});

test("invalid or oversized replacements cannot clear or partially overwrite a plan", async (t) => {
  const { runner, frames } = launch(t, "plans");
  await runner.start();
  const reply = await runner.prompt(1, "invalid");
  assert.equal(reply.reason, "end_turn");
  assert.deepEqual(reply.plan, [checking]);
  assert.deepEqual(
    frames.map((f) => f.plan),
    [[checking]],
  );
});

test("plan count, UTF-8 and event bounds are turn-local", async (t) => {
  const { runner, frames } = launch(t, "plans");
  await runner.start();
  const reply = await runner.prompt(1, "limits");
  assert.equal(frames.length, 128);
  assert.equal(frames[0].plan.length, 64);
  assert.equal(Buffer.byteLength(frames[1].plan[0].content), 1024);
  assert.equal(reply.plan[0].content, "Update 126");
  assert.deepEqual(frames.at(-1).plan, reply.plan);
  assert.deepEqual((await runner.prompt(2, "clear")).plan, []);
});

test("a prompt timeout preserves the last live plan, not load history", async (t) => {
  const { runner, frames, methods, exited } = launch(t, "plans", {
    resumeId: "saved",
    timeoutMs: 500,
  });
  await runner.start();
  const reply = await runner.prompt(1, "wait");
  assert.ok(reply.error);
  assert.match(reply.error, /timed out after 1s without activity/i);
  assert.deepEqual(reply.plan, [checking]);
  assert.equal(runner.closed, true);
  await exited;
  assert.deepEqual(
    frames.map((f) => f.type),
    ["plan", "lost"],
  );
  assert.deepEqual(methods(), ["initialize", "session/load", "session/prompt"]);
});

test("idle watchdog resets on live ACP activity and pauses while awaiting user permission", async (t) => {
  let pendingReqId = null;
  const { runner } = launch(
    t,
    "minimal",
    { timeoutMs: 180 },
    (frame) => {
      if (frame.type === "permission_request") {
        pendingReqId = frame.requestId;
      }
    },
  );
  await runner.start();

  // Turn 1 runs ~390ms (> 2x timeoutMs=180ms) while emitting periodic thoughts & tool calls every 65ms
  const activeReply = await runner.prompt(1, "heartbeat");
  assert.equal(activeReply.error, undefined);
  assert.equal(activeReply.reason, "end_turn");
  assert.equal(activeReply.answer, "active completion");
  assert.equal(activeReply.toolCalls.length, 5);

  // Turn 2 pauses on a human permission card for 300ms (> timeoutMs=180ms) without timing out
  const permTurn = runner.prompt(2, "ask:valid");
  await new Promise((r) => setTimeout(r, 300));
  assert.equal(runner.closed, false);
  assert.ok(pendingReqId, "Expected pending permission request");
  assert.equal(runner.resolvePermission(pendingReqId, "once"), true);
  const permReply = await permTurn;
  assert.equal(permReply.error, undefined);
  assert.equal(permReply.answer, "selected");
});

test("prompt errors retain the admitted plan and stopping rejects late updates", async (t) => {
  const { runner, frames } = launch(t, "plans", {}, (frame) => {
    if (frame.type === "plan" && frame.id === 2) void runner.cancel(2);
  });
  await runner.start();
  const failed = await runner.prompt(1, "error");
  assert.ok(failed.error);
  assert.deepEqual(failed.plan, [checking]);
  const stopped = await runner.prompt(2, "wait");
  assert.equal(stopped.reason, "cancelled");
  assert.deepEqual(stopped.plan, [checking]);
  assert.deepEqual(
    frames.map((f) => f.id),
    [1, 2],
  );
});

for (const [scenario, resumeId, expected, loaded] of [
  ["bundled", "saved", /does not support ACP session\/load/, false],
  ["malformed", "saved", /does not support ACP session\/load/, false],
  ["invalid", "  ", /Invalid ACP resume ID/, false],
  ["failure", "saved", /^Error: Failed to load the saved ACP session$/, true],
  ["mismatch", "saved", /Failed to load/, true],
]) {
  test(`resume rejects ${scenario} without session/new, retries, or prompts`, async (t) => {
    const { runner, frames, methods, exited } = launch(t, scenario, {
      resumeId,
    });
    await assert.rejects(runner.start(), expected);
    assert.equal(runner.closed, true);
    assert.equal(runner.info.resumed, false);
    assert.equal(runner.info.sessionId, null);
    await assert.rejects(runner.start());
    assert.ok((await runner.prompt(1, "no")).error);
    await exited;
    assert.deepEqual(
      methods(),
      loaded ? ["initialize", "session/load"] : ["initialize"],
    );
    assert.deepEqual(
      frames.map((f) => f.type),
      ["lost"],
    );
  });
}

for (const method of ["initialize", "session/new", "session/load"]) {
  test(
    `close interrupts a stalled ${method} immediately and cleans up once`,
    { timeout: 5000 },
    async (t) => {
      const { runner, frames, stalled, methods } = launch(
        t,
        `stall:${method}`,
        {
          resumeId: method === "session/load" ? "saved" : undefined,
        },
      );
      const rejected = assert.rejects(runner.start(), { name: "AbortError" });
      await stalled;
      await runner.close();
      const immediate = new Promise((resolve) =>
        setImmediate(() => resolve(false)),
      );
      assert.equal(
        await Promise.race([rejected.then(() => true), immediate]),
        true,
      );
      assert.equal(runner.closed, true);
      assert.equal(runner.info.sessionId, null);
      assert.deepEqual(frames, []);
      assert.equal(methods().at(-1), method);
    },
  );
}

test("permissions are session and turn bound, fail closed and can only resolve once", async (t) => {
  const { runner, frames, wire } = launch(t, "permissions", {}, (frame) => {
    if (frame.type !== "permission_request") return;
    if (frame.id === 5) return void runner.cancel(5);
    const id = frame.id === 3 ? "invented" : "once";
    frame.options.push({ optionId: "invented" });
    runner.resolvePermission(frame.requestId, id);
  });
  await runner.start();
  for (const [i, kind] of [
    "wrong-session",
    "ambiguous",
    "invalid",
    "valid",
    "cancel",
  ].entries()) {
    const result = await runner.prompt(i + 1, `ask:${kind}`);
    assert.equal(result.answer, kind === "valid" ? "selected" : "cancelled");
  }
  const requests = frames.filter(
    (frame) => frame.type === "permission_request",
  );
  assert.deepEqual(
    requests.map((f) => f.id),
    [3, 4, 5],
  );
  for (const { requestId } of requests)
    assert.equal(runner.resolvePermission(requestId, "once"), false);
  assert.deepEqual(wire.find((m) => m.id === "valid").result.outcome, {
    outcome: "selected",
    optionId: "once",
  });
});

test("first-party identity is still required even if an external peer advertises load", async (t) => {
  const { runner, methods, exited } = launch(t, "external", {
    expectFirstParty: true,
    resumeId: "saved",
  });
  await assert.rejects(runner.start(), /^Error: Agent startup failed$/);
  await exited;
  assert.deepEqual(methods(), ["initialize"]);
});

test(
  "closing during a permission request cancels the turn and invalidates the request",
  { timeout: 5000 },
  async (t) => {
    const asked = Promise.withResolvers();
    const { runner, frames, wire, exited } = launch(
      t,
      "permissions",
      {},
      (event) => {
        if (event.type === "permission_request") asked.resolve(event.requestId);
      },
    );
    await runner.start();
    const reply = runner.prompt(1, "ask:pending");
    const requestId = await asked.promise;
    await runner.close();
    assert.equal(runner.resolvePermission(requestId, "once"), false);
    assert.ok((await reply).error);
    await exited;
    assert.equal(runner.active, false);
    assert.deepEqual(
      frames.map((f) => f.type),
      ["permission_request"],
    );
    assert.deepEqual(wire.find((m) => m.id === "pending")?.result, {
      outcome: { outcome: "cancelled" },
    });
  },
);
