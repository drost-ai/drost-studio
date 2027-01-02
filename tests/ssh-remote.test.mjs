import assert from "node:assert/strict";
import test from "node:test";
import { createServer } from "node:http";
import { createServer as createNetServer } from "node:net";
import { once } from "node:events";
import { execFileSync, spawn } from "node:child_process";
import {
  chmod,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  realpath,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import host from "../desktop/host.cjs";

async function pickFreePort() {
  const srv = createNetServer();
  srv.listen(0, "127.0.0.1");
  await once(srv, "listening");
  const addr = srv.address();
  const port = typeof addr === "object" && addr ? addr.port : 0;
  await new Promise((r) => srv.close(r));
  return port;
}

async function waitForTcpPort(port, timeoutMs = 8000) {
  const deadline = Date.now() + timeoutMs;
  const net = await import("node:net");
  while (Date.now() < deadline) {
    const ok = await new Promise((resolve) => {
      const sock = net.createConnection({ host: "127.0.0.1", port }, () => {
        sock.end();
        resolve(true);
      });
      sock.on("error", () => resolve(false));
    });
    if (ok) return;
    await delay(40);
  }
  throw new Error(`Timed out waiting for sshd on 127.0.0.1:${port}`);
}

async function scanDirForSecret(dirPath, forbiddenSecret) {
  let entries;
  try {
    entries = await readdir(dirPath, { withFileTypes: true });
  } catch {
    return false;
  }
  for (const ent of entries) {
    const full = join(dirPath, ent.name);
    if (ent.isDirectory()) {
      if (await scanDirForSecret(full, forbiddenSecret)) return true;
    } else if (ent.isFile()) {
      const st = await stat(full).catch(() => null);
      if (st && st.size <= 2 * 1024 * 1024) {
        const buf = await readFile(full).catch(() => Buffer.alloc(0));
        if (buf.includes(forbiddenSecret)) return true;
      }
    }
  }
  return false;
}

function sseTextStream(model, text, reasoningParts = []) {
  const frame = (delta, finish = null) =>
    `data: ${JSON.stringify({
      id: "chatcmpl-ssh",
      object: "chat.completion.chunk",
      model,
      choices: [{ index: 0, delta, finish_reason: finish }],
    })}\n\n`;
  let out = frame({ role: "assistant" });
  for (const r of reasoningParts) {
    out += frame({ reasoning_content: r });
  }
  out += frame({ content: text });
  out += frame({}, "stop");
  out += "data: [DONE]\n\n";
  return out;
}

function sseToolCallStream(model, introText, callId, toolName, argsObj) {
  const frame = (delta, finish = null) =>
    `data: ${JSON.stringify({
      id: "chatcmpl-ssh-tool",
      object: "chat.completion.chunk",
      model,
      choices: [{ index: 0, delta, finish_reason: finish }],
    })}\n\n`;
  return (
    frame({
      role: "assistant",
      ...(introText ? { content: introText } : {}),
      tool_calls: [
        {
          index: 0,
          id: callId,
          type: "function",
          function: {
            name: toolName,
            arguments: JSON.stringify(argsObj),
          },
        },
      ],
    }) +
    frame({}, "tool_calls") +
    "data: [DONE]\n\n"
  );
}

test(
  "OpenSSH remote machine: runtime upload, folder picker, ssh -R zero-secret LLM relay live streaming, and Red/Coding full autonomy + supervised execution",
  { skip: !existsSync("/usr/sbin/sshd") },
  async (t) => {
    const root = await realpath(
      await mkdtemp(join(tmpdir(), "drost-sshd-e2e-")),
    );
    await chmod(root, 0o700);
    const localHome = join(root, "local-home");
    const remoteHome = join(root, "remote-home");
    const stateDir = join(root, "studio-state");
    const sshdDir = join(root, "sshd");
    await mkdir(localHome, { recursive: true, mode: 0o700 });
    await mkdir(join(localHome, ".ssh"), { recursive: true, mode: 0o700 });
    await mkdir(remoteHome, { recursive: true, mode: 0o700 });
    await mkdir(sshdDir, { recursive: true, mode: 0o700 });

    // Seed ~/.ssh/config in isolated localHome to verify host discovery
    await writeFile(
      join(localHome, ".ssh", "config"),
      "Host red-kali-box\n  HostName 127.0.0.1\n  User operator\n  Port 2222\n",
      { mode: 0o600 },
    );

    // Generate ephemeral host + client Ed25519 keys for unprivileged loopback sshd
    const hostKey = join(sshdDir, "ssh_host_ed25519_key");
    const clientKey = join(sshdDir, "client_ed25519");
    execFileSync("/usr/bin/ssh-keygen", [
      "-q",
      "-t",
      "ed25519",
      "-N",
      "",
      "-f",
      hostKey,
    ]);
    execFileSync("/usr/bin/ssh-keygen", [
      "-q",
      "-t",
      "ed25519",
      "-N",
      "",
      "-f",
      clientKey,
    ]);
    const pubKey = (await readFile(`${clientKey}.pub`, "utf8")).trim();
    const authorizedKeys = join(sshdDir, "authorized_keys");
    await writeFile(
      authorizedKeys,
      `environment="HOME=${remoteHome}" ${pubKey}\n`,
      { mode: 0o600 },
    );

    const sshPort = await pickFreePort();
    const sshdConfig = join(sshdDir, "sshd_config");
    await writeFile(
      sshdConfig,
      [
        `Port ${sshPort}`,
        "ListenAddress 127.0.0.1",
        `HostKey ${hostKey}`,
        `PidFile ${join(sshdDir, "sshd.pid")}`,
        `AuthorizedKeysFile ${authorizedKeys}`,
        "PermitUserEnvironment yes",
        "StrictModes no",
        "PasswordAuthentication no",
        "KbdInteractiveAuthentication no",
        "PubkeyAuthentication yes",
        "UsePAM no",
        "AllowTcpForwarding yes",
        "PermitOpen any",
        "LogLevel ERROR",
      ].join("\n") + "\n",
      { mode: 0o600 },
    );

    const sshdProc = spawn(
      "/usr/sbin/sshd",
      ["-D", "-e", "-f", sshdConfig],
      {
        cwd: sshdDir,
        stdio: ["ignore", "pipe", "pipe"],
      },
    );

    const TOP_SECRET_KEY = "sk-TOP_SECRET_HOST_ONLY_API_KEY_999_NEVER_ON_VM";
    const upstreamRequests = [];

    const llmServer = createServer(async (req, res) => {
      const urlPath = (req.url || "").split("?")[0];
      if (req.method === "GET" && urlPath.endsWith("/models")) {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ data: [{ id: "drost-relay-pro" }] }));
        return;
      }
      let raw = "";
      for await (const chunk of req) raw += chunk;
      const body = JSON.parse(raw);
      upstreamRequests.push({
        url: req.url,
        auth: req.headers.authorization,
        body,
      });

      // Verify Studio Host relay injected the real secret upstream on the Mac!
      assert.equal(req.headers.authorization, `Bearer ${TOP_SECRET_KEY}`);

      const toolResults = (body.messages || []).filter((m) => m.role === "tool");
      res.writeHead(200, {
        "content-type": "text/event-stream",
        connection: "close",
      });

      const promptBlob = JSON.stringify(body.messages);
      if (promptBlob.includes("# Authorized Penetration Test Engagement")) {
        if (promptBlob.includes("Follow-up turn 2 on live SSH")) {
          res.end(
            sseTextStream(
              body.model,
              "Live SSH follow-up turn 2 confirmed.",
              ["Continuing live remote ACP session."],
            ),
          );
          return;
        }
        if (toolResults.length === 0) {
          assert(promptBlob.includes("TARGET: https://target.lab.internal"));
          assert(promptBlob.includes("OPERATOR-SUPPLIED AUTHENTICATION MATERIAL:"));
          assert(promptBlob.includes("./auth/token.jwt"));
          res.end(
            sseToolCallStream(
              body.model,
              "Running autonomous recon command on remote VM… ",
              "call_red_bash_1",
              "Bash",
              {
                command:
                  "printf 'red-full-autonomy-ok' > recon-proof.txt && printf '%s\\n%s\\n%s' \"$HOME\" \"${DROST_REAL_HOME:-}\" \"$PATH\" > env-proof.txt && pwd",
              },
            ),
          );
          return;
        }
        // Assert no secret exists anywhere in remoteHome EVEN WHILE TURN IS IN FLIGHT!
        const leakedMidTurn = await scanDirForSecret(remoteHome, TOP_SECRET_KEY);
        assert.equal(
          leakedMidTurn,
          false,
          "Real API key must NEVER appear in remote VM home during active turn",
        );
        res.end(
          sseTextStream(
            body.model,
            "Completed remote Red recon and verified recon-proof.txt.",
            ["Analyzing remote recon output. ", "Verifying isolated sandbox."],
          ),
        );
        return;
      }

      // Remote Coding Supervised run
      if (toolResults.length === 0) {
        res.end(
          sseToolCallStream(
            body.model,
            "Requesting supervised command on remote VM… ",
            "call_code_bash_1",
            "Bash",
            { command: "printf 'supervised-remote-ok' > supervised.txt" },
          ),
        );
        return;
      }
      res.end(
        sseTextStream(
          body.model,
          "Remote supervised Coding command approved and completed.",
          ["Verifying supervised tool output."],
        ),
      );
    });

    llmServer.listen(0, "127.0.0.1");
    await once(llmServer, "listening");
    const llmPort = llmServer.address().port;

    const events = [];
    const backend = host.createStudioBackend({
      stateDir,
      homeDir: localHome,
      emit: (ev) => events.push(ev),
    });

    t.after(async () => {
      await backend.cases.shutdown();
      llmServer.close();
      llmServer.closeAllConnections();
      if (sshdProc.exitCode === null) {
        sshdProc.kill("SIGKILL");
        await Promise.race([once(sshdProc, "exit"), delay(500)]).catch(() => {});
      }
      await rm(root, { recursive: true, force: true }).catch(() => {});
    });

    await waitForTcpPort(sshPort);

    // 1. Verify multi-arch targets and ~/.ssh/config host discovery in bootstrap
    const boot = await backend.bootstrap();
    assert.equal(boot.version, "0.1.1");
    assert.deepEqual(
      boot.runtime.targets.map((x) => [x.arch, x.available]),
      [
        ["darwin-arm64", true],
        ["linux-x64", true],
        ["linux-arm64", true],
      ],
    );
    assert.equal(boot.machines.sshConfigHosts[0]?.alias, "red-kali-box");

    // 2. Add loopback SSH machine, test connectivity, and auto-provision agent-core-acp over SSH
    const currentUser = process.env.USER || process.env.LOGNAME;
    const added = backend.machines.addMachine({
      label: "Loopback Red VM",
      host: "127.0.0.1",
      user: currentUser,
      port: sshPort,
      identityFile: clientKey,
      userKnownHostsFile: join(sshdDir, "known_hosts"),
      knownHostsPolicy: "accept-new",
    });

    const tested = await backend.machines.testMachine(added.id, {
      provision: true,
    });
    assert.equal(tested.status, "connected");
    assert.equal(tested.platform, "darwin-arm64");
    assert.equal(tested.runtimeProvisioned, true);
    assert.equal(tested.remoteHome, remoteHome);

    // Confirm binary was uploaded into remoteHome/.drost-studio/bin/drost-core
    const uploadedBin = join(remoteHome, ".drost-studio", "bin", "drost-core");
    assert.equal(existsSync(uploadedBin), true);

    // 3. Test Remote Folder Browser + mkdir over real OpenSSH
    const createdDir = await backend.machines.createDirectory(
      added.id,
      "~",
      "engagement-01",
    );
    assert.equal(createdDir.path, join(remoteHome, "engagement-01"));
    await writeFile(
      join(createdDir.path, "scope.txt"),
      "authorized-lab-target\n",
      "utf8",
    );

    const browsed = await backend.machines.browseDirectory(added.id, "~");
    assert.ok(browsed.entries.some((e) => e.name === "engagement-01"));

    // 4. Add Studio provider with real secret key (must stay ONLY on Host Mac, tunnelled via ssh -R)
    const { providerId } = await backend.providers.add({
      profile: "host-vault-llm",
      kind: "openai_compatible",
      api_mode: "chat_completions",
      model: "drost-relay-pro",
      base_url: `http://127.0.0.1:${llmPort}/v1`,
      api_key: TOP_SECRET_KEY,
    });

    // 5. Launch a Remote SSH RED AGENT engagement with FULL AUTONOMY (bypassPermissions)!
    const redCase = await backend.cases.createCase({
      mode: "Red",
      subject: "Web App",
      target: "https://target.lab.internal",
      redAuth: {
        mode: "jwt",
        token: "eyJhbGciOiJIUzI1NiJ9.remote-test",
        files: [{ name: "token.jwt", text: "eyJhbGciOiJIUzI1NiJ9.staged" }],
      },
      machineId: added.id,
      permissionMode: "bypassPermissions",
      providerId,
      model: "drost-relay-pro",
    });
    assert.equal(redCase.title, "target.lab.internal");
    assert.equal(redCase.permissionMode, "bypassPermissions");
    assert.equal(redCase.config.machineId, added.id);
    assert(
      redCase.config.workspacePath.startsWith(
        join(remoteHome, ".drost-studio", "engagements", "target-lab-internal-"),
      ),
      `Expected isolated remote engagement sandbox, got ${redCase.config.workspacePath}`,
    );
    assert.equal(
      await readFile(
        join(redCase.config.workspacePath, "auth", "token.jwt"),
        "utf8",
      ),
      "eyJhbGciOiJIUzI1NiJ9.staged",
    );

    for (let i = 0; i < 600; i++) {
      if (!backend.cases.jobs.has(redCase.id)) break;
      await delay(25);
    }

    const finishedRed = backend.cases.getCase(redCase.id);
    const redRun = finishedRed.runs[0];
    assert.equal(
      redRun.status,
      "completed",
      `Red run failed: error=${redRun.error} upstreamReqs=${upstreamRequests.length} tools=${JSON.stringify(redRun.toolCalls)} answer=${redRun.answer} thinking=${redRun.thinking}`,
    );
    assert.equal(redRun.zeroSecretRelay, true);
    assert.match(redRun.answer, /Completed remote Red recon/);
    assert.match(redRun.thinking, /Analyzing remote recon output/);
    assert.deepEqual(redRun.verifiedRefs, []);
    // Bash tool ran autonomously inside the isolated remote engagement sandbox with real HOME & enriched PATH!
    assert.equal(
      await readFile(
        join(redCase.config.workspacePath, "recon-proof.txt"),
        "utf8",
      ),
      "red-full-autonomy-ok",
    );
    const [observedHome, observedTessHome, observedPath] = (
      await readFile(join(redCase.config.workspacePath, "env-proof.txt"), "utf8")
    ).split("\n");
    assert.equal(
      observedHome,
      remoteHome,
      "Remote Bash commands must see the real remote user HOME, not deleted /tmp relay home",
    );
    assert.equal(
      observedTessHome,
      "",
      "DROST_REAL_HOME must be scrubbed before child Bash commands run",
    );
    assert(
      observedPath.includes(`${remoteHome}/.local/bin`) &&
        observedPath.includes(`${remoteHome}/go/bin`) &&
        observedPath.includes(`${remoteHome}/.cargo/bin`),
      `Remote Bash PATH must include .local/bin, go/bin, and .cargo/bin; got ${observedPath}`,
    );
    assert.equal(
      events.some(
        (e) => e.type === "permission_request" && e.caseId === redCase.id,
      ),
      false,
    );
    // Live streaming events arrived over ssh -R relay!
    assert.ok(
      events.some((e) => e.type === "run_thought" && e.caseId === redCase.id),
    );
    assert.ok(
      events.some((e) => e.type === "run_chunk" && e.caseId === redCase.id),
    );

    // 5b. Verify Turn 2 multi-turn continuity === "Live" over the SAME open OpenSSH + ssh -R relay!
    backend.cases.submit(redCase.id, {
      question: "Follow-up turn 2 on live SSH session.",
    });
    for (let i = 0; i < 400; i++) {
      if (!backend.cases.jobs.has(redCase.id)) break;
      await delay(25);
    }
    const redAfterTurn2 = backend.cases.getCase(redCase.id);
    assert.equal(redAfterTurn2.runs.length, 2);
    assert.equal(redAfterTurn2.runs[1].status, "completed");
    assert.equal(redAfterTurn2.runs[1].continuity, "Live");
    assert.match(redAfterTurn2.runs[1].answer, /Live SSH follow-up turn 2 confirmed/);

    // 6. Launch a Remote SSH CODING session in SUPERVISED mode -> verify remote file browser + interactive approval!
    const codingCase = await backend.cases.createCase({
      title: "Remote Coding Session",
      mode: "Coding",
      machineId: added.id,
      workspacePath: createdDir.path,
      permissionMode: "default",
      providerId,
      model: "drost-relay-pro",
      autoRun: false,
    });
    assert.equal(codingCase.config.sourceType, "remote_workspace");

    // Test read-only remote workspace file review over SSH (`files.cjs` -> `remoteFiles`)
    const filesMod = await import("../desktop/files.cjs");
    const remoteListing = await filesMod.default.files(
      backend.cases,
      codingCase.id,
      "list",
    );
    assert.ok(remoteListing.entries.some((e) => e.name === "scope.txt"));
    const remoteRead = await filesMod.default.files(
      backend.cases,
      codingCase.id,
      "read",
      { path: "scope.txt" },
    );
    assert.equal(remoteRead.lines[0], "authorized-lab-target");

    // Submit message in Supervised mode -> approve permission prompt -> verify remote execution
    backend.cases.submit(codingCase.id, {
      question: "Create supervised.txt on the remote VM.",
    });

    let permReq = null;
    for (let i = 0; i < 400; i++) {
      permReq = backend.cases.getCase(codingCase.id).pendingPermissions?.[0];
      if (permReq) break;
      await delay(25);
    }
    assert.ok(permReq, "Expected interactive permission request from remote VM");
    const allowOnce = permReq.options.find((o) => o.kind === "allow_once");
    backend.cases.respondPermission(
      codingCase.id,
      permReq.requestId,
      allowOnce.optionId,
    );

    for (let i = 0; i < 400; i++) {
      if (!backend.cases.jobs.has(codingCase.id)) break;
      await delay(25);
    }
    const finishedCoding = backend.cases.getCase(codingCase.id);
    assert.equal(finishedCoding.runs[0].status, "completed");
    assert.equal(
      await readFile(join(createdDir.path, "supervised.txt"), "utf8"),
      "supervised-remote-ok",
    );

    // Switch permissionMode mid-session on Red/Blue/Coding
    const switchedRed = await backend.cases.setPermissionMode(
      redCase.id,
      "default",
    );
    assert.equal(switchedRed.permissionMode, "default");

    // 7. Final zero-secret verification: zero bytes of TOP_SECRET_KEY anywhere in remoteHome
    assert.equal(await scanDirForSecret(remoteHome, TOP_SECRET_KEY), false);
    assert.ok(upstreamRequests.length >= 4);
  },
);
