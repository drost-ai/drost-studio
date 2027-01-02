import assert from "node:assert/strict";
import test from "node:test";
import { spawn, spawnSync } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { existsSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { HostStore } = require("../desktop/store.cjs");
const { CredentialService } = require("../desktop/credentials.cjs");
const { SshMachineService } = require("../desktop/ssh.cjs");

const sshBin = existsSync("/usr/bin/ssh") ? "/usr/bin/ssh" : "ssh";

async function sshService(t, suffixParts) {
  const root = await mkdtemp(join(tmpdir(), "drost-known-hosts-"));
  t.after(async () => {
    await rm(root, { recursive: true, force: true });
  });
  const stateDir = join(root, ...suffixParts);
  const store = new HostStore(stateDir);
  const svc = new SshMachineService({
    store,
    credentials: new CredentialService(store),
    getRuntimeForArch: () => null,
    getHomeDir: () => root,
  });
  t.after(async () => {
    await rm(svc.controlDir, { recursive: true, force: true });
  });
  return svc;
}

function knownHostsOption(svc, rec = {}) {
  const inv = svc._buildSshInvocation({
    host: "localhost",
    port: 22,
    knownHostsPolicy: "accept-new",
    ...rec,
  });
  const option = inv.args.find((arg) => arg.startsWith("UserKnownHostsFile="));
  assert.ok(option, "expected a UserKnownHostsFile option");
  return option;
}

function sshParsedKnownHosts(option) {
  const parsed = spawnSync(
    sshBin,
    ["-G", "-F", "/dev/null", "-o", option, "localhost"],
    { encoding: "utf8" },
  );
  assert.equal(parsed.status, 0, parsed.stderr);
  const line = parsed.stdout
    .split("\n")
    .find((row) => row.startsWith("userknownhostsfile "));
  assert.ok(line, "ssh -G did not print userknownhostsfile");
  return line.slice("userknownhostsfile ".length);
}

function loadHostKeyPaths(option) {
  return new Promise((resolve, reject) => {
    const server = createServer((socket) => {
      socket.write("SSH-2.0-OpenSSH_probe\r\n");
      setTimeout(() => socket.destroy(), 800);
    });
    server.listen(0, "127.0.0.1", () => {
      const port = server.address().port;
      const child = spawn(
        sshBin,
        [
          "-vvv",
          "-F",
          "/dev/null",
          "-o",
          "BatchMode=yes",
          "-o",
          "ConnectTimeout=3",
          "-o",
          "StrictHostKeyChecking=accept-new",
          "-p",
          String(port),
          "-o",
          option,
          "127.0.0.1",
        ],
        { stdio: ["ignore", "ignore", "pipe"] },
      );
      let stderr = "";
      child.stderr.setEncoding("utf8");
      child.stderr.on("data", (chunk) => {
        stderr += chunk;
      });
      child.on("error", reject);
      child.on("close", () => {
        server.close();
        const paths = [];
        for (const line of stderr.split("\n")) {
          const match = line.match(/load_hostkeys: fopen (.+): /);
          if (match) paths.push(match[1]);
        }
        resolve(paths);
      });
    });
    server.on("error", reject);
  });
}

test("known_hosts path with the default macOS Application Support spaces stays one file", async (t) => {
  const svc = await sshService(t, [
    "Library",
    "Application Support",
    "Drost Studio 0.1",
    "studio-state",
  ]);
  const expected = join(svc.store.rootDir, "settings", "ssh_known_hosts");
  assert.equal(expected.includes(" "), true);
  const option = knownHostsOption(svc);
  assert.equal(sshParsedKnownHosts(option), expected);
  const loaded = await loadHostKeyPaths(option);
  const userFiles = loaded.filter((file) => !file.startsWith("/etc/ssh/"));
  assert.deepEqual(userFiles, [expected]);
});

test("known_hosts path without spaces stays usable", async (t) => {
  const svc = await sshService(t, ["plain"]);
  const expected = join(svc.store.rootDir, "settings", "ssh_known_hosts");
  const option = knownHostsOption(svc);
  assert.equal(sshParsedKnownHosts(option), expected);
});

test("known_hosts path with a quote, backslash, or trailing backslash stays one file", async (t) => {
  const svc = await sshService(t, ["plain"]);
  const cases = [
    join(svc.store.rootDir, 'quote"and space', "ssh_known_hosts"),
    join(svc.store.rootDir, "back\\slash and space", "ssh_known_hosts"),
    join(svc.store.rootDir, "trailing\\"),
    join(svc.store.rootDir, "tab\tseparated", "ssh_known_hosts"),
  ];
  for (const expected of cases) {
    const option = knownHostsOption(svc, { userKnownHostsFile: expected });
    assert.equal(sshParsedKnownHosts(option), expected, option);
  }
});
