import test from "node:test";
import assert from "node:assert/strict";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { CodingAgent, AcpSessionRunner, launchSettings } from "../desktop/acp.mjs";

const rust = resolve("runtime/agent-core-acp");
const config = { provider: "offline", model: "Offline check" };

test("the offline agent has no ambient credentials; a model gets just its selected key", () => {
  assert.deepEqual(launchSettings("offline", "", "fixture"), {
    args: ["--offline"],
    env: {},
  });
  for (const [p, k] of [
    ["openai", "OPENAI_API_KEY"],
    ["anthropic", "ANTHROPIC_API_KEY"],
  ]) {
    assert.deepEqual(launchSettings(p, "m1", "fixture"), {
      args: ["--provider", p, "--model", "m1"],
      env: { [k]: "fixture" },
    });
    assert.throws(() => launchSettings(p, "m1", ""));
    assert.throws(() => launchSettings(p, "--provider", "fixture"));
    assert.throws(() => launchSettings(p, "m1\n", "fixture"));
  }
  assert.throws(() => launchSettings("custom", "m1", "fixture"));
});

test("staged Rust ACP binary streams multi-turn responses and enforces size bounds", async () => {
  const frames = [];
  const client = new AcpSessionRunner(
    rust,
    tmpdir(),
    { args: ["--offline"], env: {}, expectFirstParty: true },
    (f) => frames.push(f),
  );
  try {
    const info = await client.start();
    assert.equal(info.agentName, "agent-core-acp");
    assert((await client.prompt(1, "Δ".repeat(125000))).error);
    const first = client.prompt(2, "fn main() {}");
    assert((await client.prompt(3, "overlap")).error);
    const result = await first;
    assert.equal(result.reason, "end_turn");
    assert.match(result.answer, /turn 1\./);
    assert.deepEqual(frames, [
      { token: info.token, type: "chunk", id: 2, delta: result.answer },
    ]);
    assert.match((await client.prompt(4, "Δ")).answer, /turn 2\./);
  } finally {
    await client.close();
  }
  assert.equal(client.closed, true);
  assert((await client.prompt(5, "done")).error);
});

test("invalid executable fails closed without exposing its path or falling back", async () => {
  const frames = [];
  const client = new CodingAgent(
    join(tmpdir(), "missing-agent-" + process.pid),
    tmpdir(),
    config,
    (f) => frames.push(f),
  );
  await assert.rejects(client.start(), /^Error: Agent startup failed$/);
  assert.equal(client.closed, true);
  assert.equal(frames[0].type, "lost");
});

test("Tess profile launch receives only HOME, pinned profile and approved access flags", () => {
  const home = "/tmp/fixture",
    revision = "1-2-3-4";
  const launch = (access, name = "Fixture") =>
    CodingAgent.profileSettings({
      home,
      revision,
      profile: { access, name },
      key: "unused",
    });
  for (const [access, extra] of [
    ["settings", []],
    ["local", []],
    ["private-http", ["--allow-private-http"]],
    ["codex", ["--use-codex-login"]],
  ]) {
    assert.deepEqual(launch(access), {
      env: { HOME: home },
      args: ["--tess-profile", "Fixture", "--revision", revision, ...extra],
    });
  }
  for (const access of ["invalid", "missing", "embedding", "unrecognized"])
    assert.throws(() => launch(access));
  for (const id of ["--offline", "a/b", "a b", "a\n"])
    assert.throws(() => launch("settings", id));
});

test("workspace-tools ACP session exposes Supervised default mode and switches modes via session/set_mode", async () => {
  const client = new AcpSessionRunner(
    rust,
    tmpdir(),
    {
      args: ["--workspace-tools", "--offline"],
      env: {},
      expectFirstParty: true,
    },
    () => {},
  );
  try {
    const info = await client.start();
    assert.equal(info.permissionMode, "default");
    assert.deepEqual(
      info.availableModes.map((m) => m.id),
      ["default", "acceptEdits", "bypassPermissions"],
    );
    await client.setPermissionMode("acceptEdits");
    assert.equal(client.info.permissionMode, "acceptEdits");
    await client.setPermissionMode("bypassPermissions");
    assert.equal(client.info.permissionMode, "bypassPermissions");
  } finally {
    await client.close();
  }
});
