import assert from "node:assert/strict";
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
  writeFile,
} from "node:fs/promises";
import { existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { _electron as electron } from "playwright-core";
import electronBinary from "electron";

if (!existsSync("/usr/sbin/sshd")) {
  console.log("Skipping SSH UI E2E: /usr/sbin/sshd not present");
  process.exit(0);
}

async function pickFreePort() {
  const srv = createNetServer();
  srv.listen(0, "127.0.0.1");
  await once(srv, "listening");
  const port = srv.address().port;
  await new Promise((r) => srv.close(r));
  return port;
}

async function waitForTcpPort(port, timeoutMs = 8000) {
  const deadline = Date.now() + timeoutMs;
  const net = await import("node:net");
  while (Date.now() < deadline) {
    const ok = await new Promise((r) => {
      const sock = net.createConnection({ host: "127.0.0.1", port }, () => {
        sock.end();
        r(true);
      });
      sock.on("error", () => r(false));
    });
    if (ok) return;
    await delay(40);
  }
  throw new Error(`Timed out waiting for sshd on 127.0.0.1:${port}`);
}

function sseTextStream(model, text, reasoningParts = []) {
  const frame = (delta, finish = null) =>
    `data: ${JSON.stringify({
      id: "chatcmpl-ssh-ui",
      object: "chat.completion.chunk",
      model,
      choices: [{ index: 0, delta, finish_reason: finish }],
    })}\n\n`;
  let out = frame({ role: "assistant" });
  for (const r of reasoningParts) out += frame({ reasoning_content: r });
  out += frame({ content: text });
  out += frame({}, "stop");
  out += "data: [DONE]\n\n";
  return out;
}

function sseToolCallStream(model, introText, callId, toolName, argsObj) {
  const frame = (delta, finish = null) =>
    `data: ${JSON.stringify({
      id: "chatcmpl-ssh-ui-tool",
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

const pkgPath = process.argv[2];
const root = await realpath(await mkdtemp(join(tmpdir(), "drost-ssh-ui-e2e-")));
await chmod(root, 0o700);
const fakeHome = join(root, "home");
const remoteHome = join(root, "remote-home");
const userDataDir = join(root, "userdata");
const sshdDir = join(root, "sshd");
await mkdir(join(fakeHome, ".ssh"), { recursive: true, mode: 0o700 });
await mkdir(join(remoteHome, "targets", "webapp-alpha"), {
  recursive: true,
  mode: 0o700,
});
await mkdir(userDataDir, { recursive: true, mode: 0o700 });
await mkdir(sshdDir, { recursive: true, mode: 0o700 });
await mkdir("release", { recursive: true });
const screens = await mkdtemp(
  `release/07-ssh-${pkgPath ? "bundle" : "source"}-screens-`,
);
console.log("SSH UI Screenshots:", screens);

const hostKey = join(sshdDir, "ssh_host_ed25519_key");
const clientKey = join(sshdDir, "client_ed25519");
execFileSync("/usr/bin/ssh-keygen", ["-q", "-t", "ed25519", "-N", "", "-f", hostKey]);
execFileSync("/usr/bin/ssh-keygen", ["-q", "-t", "ed25519", "-N", "", "-f", clientKey]);
const pubKey = (await readFile(`${clientKey}.pub`, "utf8")).trim();
const authorizedKeys = join(sshdDir, "authorized_keys");
await writeFile(
  authorizedKeys,
  `environment="HOME=${remoteHome}" ${pubKey}\n`,
  { mode: 0o600 },
);

const sshPort = await pickFreePort();
const currentUser = process.env.USER || process.env.LOGNAME;
await writeFile(
  join(fakeHome, ".ssh", "config"),
  [
    "Host kali-red-01",
    "  HostName 127.0.0.1",
    `  User ${currentUser}`,
    `  Port ${sshPort}`,
    `  IdentityFile ${clientKey}`,
  ].join("\n") + "\n",
  { mode: 0o600 },
);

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

const sshdProc = spawn("/usr/sbin/sshd", ["-D", "-e", "-f", sshdConfig], {
  cwd: sshdDir,
  stdio: ["ignore", "pipe", "pipe"],
});

const SECRET_KEY = "sk-SSH_UI_E2E_HOST_VAULT_SECRET_777";
const llmServer = createServer(async (req, res) => {
  const urlPath = (req.url || "").split("?")[0];
  if (req.method === "GET" && urlPath.endsWith("/models")) {
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ data: [{ id: "drost-offensive-x1" }] }));
    return;
  }
  let raw = "";
  for await (const chunk of req) raw += chunk;
  const body = JSON.parse(raw);
  assert.equal(req.headers.authorization, `Bearer ${SECRET_KEY}`);
  const toolResults = (body.messages || []).filter((m) => m.role === "tool");
  res.writeHead(200, {
    "content-type": "text/event-stream",
    connection: "close",
  });
  if (toolResults.length === 0) {
    res.end(
      sseToolCallStream(
        body.model,
        "Executing autonomous reconnaissance on remote offensive VM… ",
        "call_ui_bash_1",
        "Bash",
        {
          command:
            "printf 'remote-red-vm-verified' > vm-artifact.txt && uname -sm",
        },
      ),
    );
    return;
  }
  res.end(
    sseTextStream(
      body.model,
      "Completed autonomous Red engagement on remote VM over Zero-Secret SSH Relay: verified `vm-artifact.txt` inside isolated `~/.drost-studio/engagements` workspace.",
      [
        "Inspecting remote VM command output over OpenSSH. ",
        "Synthesizing verified black-box findings.",
      ],
    ),
  );
});

llmServer.listen(0, "127.0.0.1");
await once(llmServer, "listening");
const mockProviderUrl = `http://127.0.0.1:${llmServer.address().port}/v1`;
await waitForTcpPort(sshPort);

const env = { HOME: fakeHome, TMPDIR: root };
for (const k of ["USER", "PATH", "LANG", "SHELL", "LOGNAME"]) {
  if (process.env[k]) env[k] = process.env[k];
}

let app;
try {
  app = await electron.launch({
    executablePath: pkgPath
      ? resolve(pkgPath, "Contents/MacOS/Drost Studio")
      : electronBinary,
    args: [
      ...(pkgPath ? [] : ["."]),
      `--user-data-dir=${userDataDir}`,
      "--use-mock-keychain",
    ],
    env,
    timeout: 18000,
  });

  const p = await app.firstWindow({ timeout: 12000 });
  p.setDefaultTimeout(15000);
  const errors = [];
  p.on("pageerror", (e) => errors.push(String(e)));

  await p.getByRole("heading", { name: "New session" }).waitFor();

  // 1. Add Model Provider in Settings, then inspect Settings -> Machines (SSH)
  await p.getByRole("button", { name: "Settings" }).first().click();
  await p.locator("#provider-kind").selectOption("openai_compatible");
  await p.locator("#provider-name").fill("drost-cloud");
  await p.locator("#provider-url").fill(mockProviderUrl);
  await p.locator("#provider-key").fill(SECRET_KEY);
  await p.getByRole("button", { name: "Detect models" }).click();
  await p.getByText("Detected 1 chat model").waitFor();
  await p.getByRole("button", { name: "Add provider" }).click();
  await p.getByText("drost-cloud added").waitFor();

  await p.getByRole("tab", { name: "Machines (SSH)" }).click();
  await p.getByText("Multi-Arch Bundled Agent Core Rust Targets").waitFor();
  const archGrid = p.locator(".machines-arch-grid");
  await archGrid.getByText("darwin-arm64").waitFor();
  await archGrid.getByText("linux-x64").waitFor();
  await archGrid.getByText("linux-arm64").waitFor();
  await p.screenshot({
    path: `${screens}/ssh-01-settings-machines.png`,
    scale: "css",
  });

  await p.getByRole("button", { name: "Back to workspace" }).click();
  await p.getByRole("heading", { name: "New session" }).waitFor();

  // 2. Connect SSH VM directly from New Session using ~/.ssh/config one-click chip!
  await p.getByRole("button", { name: "Connect SSH VM…" }).click();
  const sshDialog = p.locator("dialog[open]");
  await sshDialog.getByRole("button", { name: /kali-red-01/ }).click();
  await sshDialog
    .getByLabel("Machine display label")
    .fill("Kali Offensive VM · EU");
  await p.screenshot({
    path: `${screens}/ssh-02-connect-ssh-modal.png`,
    scale: "css",
  });
  await sshDialog
    .getByRole("button", { name: "Test, provision & connect" })
    .click();
  await sshDialog.waitFor({ state: "hidden" });

  // Verify newly provisioned SSH machine pill is selected with Zero-Secret Relay badge!
  await p
    .locator(".hero-ctx-pill.lit")
    .filter({ hasText: "Kali Offensive VM · EU" })
    .waitFor();
  await p.locator(".relay-pill").filter({ hasText: "Zero-Secret Relay" }).waitFor();

  // 3. Test Interactive Remote Folder Browser Modal + mkdir on Coding Agent, then switch to Red Agent!
  await p.getByRole("button", { name: "Coding Agent", exact: true }).click();
  await p.getByRole("button", { name: "Browse VM…" }).click();
  const fbDialog = p.locator("dialog[open]");
  await fbDialog.getByRole("button", { name: /targets/ }).click();
  await fbDialog.getByRole("button", { name: /webapp-alpha/ }).click();
  await fbDialog.getByRole("button", { name: "New folder" }).click();
  await fbDialog.getByLabel("New folder name").fill("run-01");
  await fbDialog.getByRole("button", { name: "Create & open" }).click();
  await fbDialog.locator("code.teal").filter({ hasText: /webapp-alpha\/run-01$/ }).waitFor();
  await p.screenshot({
    path: `${screens}/ssh-03-remote-folder-browser.png`,
    scale: "css",
  });
  await fbDialog.getByRole("button", { name: "Select this folder" }).click();
  await fbDialog.waitFor({ state: "hidden" });

  // 4. Switch to Red Agent, configure JWT auth + Full Autonomy on Remote SSH VM, and click Start Engagement!
  await p.getByRole("button", { name: "Red Agent", exact: true }).click();
  await p.getByLabel("Target URL").fill("https://alpha.target.internal");
  await p.getByLabel("Login profile").selectOption("jwt");
  await p
    .getByLabel("JWT or JSON token")
    .fill('{"access_token":"eyJhbGciOiJIUzI1NiJ9.remote-alpha"}');
  await p.getByLabel("Tool autonomy").selectOption("bypassPermissions");
  await p.screenshot({
    path: `${screens}/ssh-04-red-remote-setup.png`,
    scale: "css",
  });

  await p.getByRole("button", { name: "Start Engagement" }).click();

  // Verify autonomous remote tool execution inside isolated ~/.drost-studio/engagements sandbox!
  await p
    .locator(".draft")
    .filter({
      hasText:
        "Completed autonomous Red engagement on remote VM over Zero-Secret SSH Relay",
    })
    .waitFor();
  await p
    .locator(".top .heading")
    .filter({ hasText: "alpha.target.internal" })
    .waitFor();

  const remoteEngagementsDir = join(
    remoteHome,
    ".drost-studio",
    "engagements",
  );
  const remoteCases = await readdir(remoteEngagementsDir);
  assert.equal(remoteCases.length, 1);
  assert.match(remoteCases[0], /^alpha-target-internal-[a-f0-9]+$/);
  assert.equal(
    await readFile(
      join(remoteEngagementsDir, remoteCases[0], "vm-artifact.txt"),
      "utf8",
    ),
    "remote-red-vm-verified",
  );

  await p.screenshot({
    path: `${screens}/ssh-05-red-remote-live-session.png`,
    scale: "css",
  });

  assert.deepEqual(errors, []);
  console.log(
    `SSH UI E2E passed (${pkgPath ? "packaged" : "source"}): ~/.ssh/config import, runtime upload, interactive remote FolderBrowserModal + mkdir, Red Agent Full Autonomy over ssh -R zero-secret relay.`,
  );
} finally {
  if (app) await app.close();
  llmServer.close();
  llmServer.closeAllConnections();
  if (sshdProc.exitCode === null) {
    sshdProc.kill("SIGKILL");
    await Promise.race([once(sshdProc, "exit"), delay(500)]).catch(() => {});
  }
  await rm(root, { recursive: true, force: true }).catch(() => {});
}
