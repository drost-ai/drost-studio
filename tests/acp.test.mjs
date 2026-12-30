import test from "node:test";
import assert from "node:assert/strict";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { CodingAgent, AcpSessionRunner, launchSettings } from "../desktop/acp.mjs";

const rust = resolve("runtime/drost-core");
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
    assert.equal(info.agentName, "drost-core");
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

test("sync-runtime Option A auto-downloads multi-arch drost-core assets from release URL and enforces SHA-256 integrity", async () => {
  const { createServer } = await import("node:http");
  const { once } = await import("node:events");
  const { mkdtemp, mkdir, rm, writeFile, readFile } = await import("node:fs/promises");
  const { createHash } = await import("node:crypto");
  const { execFile } = await import("node:child_process");
  const { promisify } = await import("node:util");
  const runFile = promisify(execFile);

  const tmpRoot = await mkdtemp(join(tmpdir(), "drost-sync-rt-"));
  const payloads = {
    "drost-core-darwin-arm64": Buffer.from("#!/bin/sh\necho darwin-arm64\n"),
    "drost-core-linux-x64": Buffer.from("ELF-linux-x64-fixture"),
    "drost-core-linux-arm64": Buffer.from("ELF-linux-arm64-fixture"),
  };
  const sha = (buf) => createHash("sha256").update(buf).digest("hex");

  let tamper = false;
  const srv = createServer((req, res) => {
    const asset = (req.url || "").replace(/^\/+/, "");
    const data = payloads[asset];
    if (!data) {
      res.writeHead(404).end();
      return;
    }
    res.writeHead(200, { "content-type": "application/octet-stream" });
    res.end(tamper ? Buffer.from("TAMPERED") : data);
  });
  srv.listen(0, "127.0.0.1");
  await once(srv, "listening");
  const releaseUrl = `http://127.0.0.1:${srv.address().port}`;

  try {
    await mkdir(join(tmpRoot, "runtime"), { recursive: true });
    await writeFile(
      join(tmpRoot, "runtime", "manifest.json"),
      JSON.stringify({
        name: "drost-core",
        version: "0.1.0-alpha",
        releaseTag: "v0.1.0-alpha",
        repository: "drost-ai/drost-studio",
        targets: {
          "darwin-arm64": {
            asset: "drost-core-darwin-arm64",
            sha256: sha(payloads["drost-core-darwin-arm64"]),
          },
          "linux-x64": {
            asset: "drost-core-linux-x64",
            sha256: sha(payloads["drost-core-linux-x64"]),
          },
          "linux-arm64": {
            asset: "drost-core-linux-arm64",
            sha256: sha(payloads["drost-core-linux-arm64"]),
          },
        },
      }),
    );

    const syncEnv = {
      ...process.env,
      DROST_STUDIO_ROOT_OVERRIDE: tmpRoot,
      DROST_STUDIO_HOME_OVERRIDE: join(tmpRoot, "empty-home"),
      DROST_CORE_RELEASE_BASE_URL: releaseUrl,
      DROST_CORE_FORCE_DOWNLOAD: "1",
    };

    // 1. Tampered payload is rejected before writing
    tamper = true;
    await assert.rejects(
      runFile(process.execPath, [resolve("scripts/sync-runtime.mjs")], {
        env: syncEnv,
      }),
      /SHA-256 mismatch/,
    );

    // 2. Valid SHA-256-verified payloads stage all 3 targets + host binary cleanly
    tamper = false;
    await runFile(process.execPath, [resolve("scripts/sync-runtime.mjs")], {
      env: syncEnv,
    });
    assert.deepEqual(
      await readFile(join(tmpRoot, "runtime", "darwin-arm64", "drost-core")),
      payloads["drost-core-darwin-arm64"],
    );
    assert.deepEqual(
      await readFile(join(tmpRoot, "runtime", "linux-x64", "drost-core")),
      payloads["drost-core-linux-x64"],
    );
    assert.deepEqual(
      await readFile(join(tmpRoot, "runtime", "linux-arm64", "drost-core")),
      payloads["drost-core-linux-arm64"],
    );
  } finally {
    srv.close();
    srv.closeAllConnections();
    await rm(tmpRoot, { recursive: true, force: true });
  }
});
