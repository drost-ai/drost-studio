const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const crypto = require("node:crypto");
const { spawn } = require("node:child_process");
const {
  normalizeRemoteTargetArch,
  hostTargetArch,
} = require("./runtime-resolver.cjs");
const { startLoopbackLlmRelay } = require("./llm-relay.cjs");

const MACHINES_FILE = "settings/machines.json";

const LOCAL_MACHINE = Object.freeze({
  id: "local",
  kind: "local",
  label: "Local Machine",
  host: "localhost",
  user: "",
  port: 0,
  identityFile: "",
  proxyJump: "",
  knownHostsPolicy: "accept-new",
  remoteRuntimePath: "",
  defaultWorkspacePath: "",
  hasPassword: false,
  status: "connected",
  platform: hostTargetArch(),
  remoteHome: "",
});

class SshError extends Error {
  constructor(code, message) {
    super(message || code);
    this.code = code;
  }
}

function validateHostToken(host) {
  const clean = String(host || "").trim();
  if (
    !clean ||
    clean.length > 253 ||
    clean.startsWith("-") ||
    /[\s\x00-\x1f\x7f'"\\`;$|&<>]/.test(clean)
  ) {
    throw new SshError(
      "invalid_host",
      "Enter a valid SSH hostname, IP address, or ~/.ssh/config alias.",
    );
  }
  return clean;
}

function validateOptionalUser(user) {
  const clean = String(user || "").trim();
  if (!clean) return "";
  if (
    clean.length > 64 ||
    clean.startsWith("-") ||
    !/^[A-Za-z0-9._-]+$/.test(clean)
  ) {
    throw new SshError(
      "invalid_user",
      "SSH username may only contain letters, digits, ., _, and -.",
    );
  }
  return clean;
}

function validatePort(port) {
  if (port === undefined || port === null || port === "") return 22;
  const num = Number(port);
  if (!Number.isInteger(num) || num < 1 || num > 65535) {
    throw new SshError("invalid_port", "SSH port must be between 1 and 65535.");
  }
  return num;
}

function expandLocalPath(rawPath, homeDir) {
  const clean = String(rawPath || "").trim();
  if (!clean) return "";
  if (clean.includes("\0") || /[\r\n]/.test(clean)) {
    throw new SshError("invalid_path", "File path contains invalid characters.");
  }
  if (clean === "~") return homeDir;
  if (clean.startsWith("~/")) return path.join(homeDir, clean.slice(2));
  return path.resolve(clean);
}

function validateProxyJump(raw) {
  const clean = String(raw || "").trim();
  if (!clean) return "";
  if (
    clean.length > 256 ||
    clean.startsWith("-") ||
    /[\s\x00-\x1f\x7f'"\\`;$|&<>]/.test(clean)
  ) {
    throw new SshError(
      "invalid_proxy_jump",
      "ProxyJump must be a valid [user@]host[:port] comma-separated chain.",
    );
  }
  return clean;
}

function validateRemotePathInput(rawPath) {
  const clean = String(rawPath || "").trim();
  if (!clean) return "";
  if (clean.length > 2048 || /[\x00-\x1f\x7f]/.test(clean)) {
    throw new SshError("invalid_remote_path", "Invalid directory path.");
  }
  return clean;
}

function shQuote(str) {
  return `'${String(str).replace(/'/g, `'\\''`)}'`;
}

/**
 * Discovers non-wildcard `Host` aliases from `~/.ssh/config` read-only.
 */
function discoverSshConfigHosts(homeDir) {
  const configPath = path.join(homeDir, ".ssh", "config");
  let content;
  try {
    const stat = fs.lstatSync(configPath);
    if (!stat.isFile() || stat.size > 512 * 1024) return [];
    content = fs.readFileSync(configPath, "utf8");
  } catch {
    return [];
  }

  const entries = [];
  let current = null;
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.replace(/#.*$/, "").trim();
    if (!line) continue;
    const match = /^([A-Za-z][A-Za-z0-9]*)\s*(?:=\s*|\s+)(.+)$/.exec(line);
    if (!match) continue;
    const key = match[1].toLowerCase();
    const value = match[2].trim().replace(/^"(.*)"$/, "$1");
    if (key === "host") {
      if (current) entries.push(...current);
      const aliases = value
        .split(/\s+/)
        .filter((a) => a && !/[*?!]/.test(a) && !a.startsWith("-"));
      current = aliases.map((alias) => ({
        alias,
        hostName: "",
        user: "",
        port: 22,
        identityFile: "",
        proxyJump: "",
      }));
    } else if (current && current.length) {
      for (const item of current) {
        if (key === "hostname") item.hostName = value;
        else if (key === "user") item.user = value;
        else if (key === "port" && /^\d+$/.test(value))
          item.port = Number(value);
        else if (key === "identityfile" && !item.identityFile)
          item.identityFile = value;
        else if (key === "proxyjump") item.proxyJump = value;
      }
    }
  }
  if (current) entries.push(...current);

  const seen = new Set();
  return entries.filter((e) => {
    if (seen.has(e.alias)) return false;
    seen.add(e.alias);
    return true;
  });
}

class SshMachineService {
  constructor({
    store,
    credentials,
    getRuntimeForArch,
    getHomeDir = () => os.homedir(),
    sshBinary = "/usr/bin/ssh",
  }) {
    this.store = store;
    this.credentials = credentials;
    this.getRuntimeForArch = getRuntimeForArch;
    this.getHomeDir = getHomeDir;
    this.sshBinary = fs.existsSync(sshBinary) ? sshBinary : "ssh";
    this.store.ensureDir("settings");

    // Short /tmp ControlMaster socket directory (macOS sun_path <= 104 bytes;
    // os.tmpdir() on macOS is /var/folders/... ~50 bytes which overflows with %C!)
    const hash = crypto
      .createHash("sha256")
      .update(String(store.rootDir || process.pid))
      .digest("hex")
      .slice(0, 8);
    const shortTmp =
      process.platform !== "win32" && fs.existsSync("/tmp")
        ? "/tmp"
        : os.tmpdir();
    this.controlDir = path.join(shortTmp, `ds-${hash}`);
    try {
      fs.mkdirSync(this.controlDir, { recursive: true, mode: 0o700 });
      fs.chmodSync(this.controlDir, 0o700);
    } catch {
      /* ignore if already exists */
    }
  }

  _readDoc() {
    return this.store.readJson(MACHINES_FILE, {
      schema_version: 1,
      machines: [],
    });
  }

  _writeDoc(doc) {
    this.store.writeJson(MACHINES_FILE, doc);
  }

  _publicMachine(rec) {
    return {
      id: rec.id,
      kind: "ssh",
      label: rec.label,
      host: rec.host,
      user: rec.user || "",
      port: rec.port || 22,
      identityFile: rec.identityFile || "",
      proxyJump: rec.proxyJump || "",
      knownHostsPolicy: rec.knownHostsPolicy || "accept-new",
      userKnownHostsFile: rec.userKnownHostsFile || "",
      remoteRuntimePath: rec.remoteRuntimePath || "",
      defaultWorkspacePath: rec.defaultWorkspacePath || "",
      hasPassword: Boolean(rec.credentialRef),
      status: rec.status || "untested",
      platform: rec.platform || null,
      remoteHome: rec.remoteHome || "",
      hostname: rec.hostname || "",
      runtimeProvisioned: Boolean(rec.runtimeProvisioned),
      testedAt: rec.testedAt || null,
      lastError: rec.lastError || "",
    };
  }

  listMachines() {
    const home = this.getHomeDir();
    const doc = this._readDoc();
    const localEntry = {
      ...LOCAL_MACHINE,
      remoteHome: home,
      defaultWorkspacePath: home,
    };
    const saved = (doc.machines || []).map((m) => this._publicMachine(m));
    return {
      machines: [localEntry, ...saved],
      sshConfigHosts: discoverSshConfigHosts(home),
    };
  }

  getMachine(id) {
    if (!id || id === "local") {
      const home = this.getHomeDir();
      return {
        ...LOCAL_MACHINE,
        remoteHome: home,
        defaultWorkspacePath: home,
      };
    }
    const doc = this._readDoc();
    const found = (doc.machines || []).find((m) => m.id === id);
    return found ? this._publicMachine(found) : null;
  }

  _getRawMachine(id) {
    const doc = this._readDoc();
    const found = (doc.machines || []).find((m) => m.id === id);
    if (!found) {
      throw new SshError("machine_not_found", "Selected SSH machine was not found.");
    }
    return { doc, rec: found };
  }

  addMachine(input = {}) {
    const home = this.getHomeDir();
    const host = validateHostToken(input.host);
    const user = validateOptionalUser(input.user);
    const port = validatePort(input.port);
    const label =
      String(input.label || "").trim().slice(0, 80) ||
      (user ? `${user}@${host}` : host);
    const identityFile = input.identityFile
      ? expandLocalPath(input.identityFile, home)
      : "";
    if (identityFile && !fs.existsSync(identityFile)) {
      throw new SshError(
        "identity_missing",
        `SSH identity key file not found at ${identityFile}.`,
      );
    }
    const proxyJump = validateProxyJump(input.proxyJump);
    const knownHostsPolicy =
      input.knownHostsPolicy === "strict" ? "strict" : "accept-new";
    const userKnownHostsFile = input.userKnownHostsFile
      ? expandLocalPath(input.userKnownHostsFile, home)
      : "";
    const remoteRuntimePath = validateRemotePathInput(input.remoteRuntimePath);
    const defaultWorkspacePath = validateRemotePathInput(
      input.defaultWorkspacePath,
    );

    let credentialRef = null;
    if (typeof input.password === "string" && input.password.length > 0) {
      credentialRef = this.credentials.putSecret("ssh_secret", input.password);
    }

    const doc = this._readDoc();
    const id = `ssh-${crypto.randomUUID().slice(0, 10)}`;
    const rec = {
      id,
      label,
      host,
      user,
      port,
      identityFile,
      proxyJump,
      knownHostsPolicy,
      userKnownHostsFile,
      remoteRuntimePath,
      defaultWorkspacePath,
      credentialRef,
      status: "untested",
      platform: null,
      remoteHome: "",
      hostname: "",
      runtimeProvisioned: false,
      testedAt: null,
      lastError: "",
      createdAt: new Date().toISOString(),
    };
    doc.machines = [...(doc.machines || []), rec];
    this._writeDoc(doc);
    return this._publicMachine(rec);
  }

  updateMachine(id, patch = {}) {
    if (id === "local") {
      throw new SshError("immutable_local", "Local machine entry cannot be modified.");
    }
    const home = this.getHomeDir();
    const { doc, rec } = this._getRawMachine(id);
    if (patch.label !== undefined) {
      rec.label =
        String(patch.label || "").trim().slice(0, 80) || rec.label;
    }
    if (patch.host !== undefined) rec.host = validateHostToken(patch.host);
    if (patch.user !== undefined) rec.user = validateOptionalUser(patch.user);
    if (patch.port !== undefined) rec.port = validatePort(patch.port);
    if (patch.identityFile !== undefined) {
      const nextKey = patch.identityFile
        ? expandLocalPath(patch.identityFile, home)
        : "";
      if (nextKey && !fs.existsSync(nextKey)) {
        throw new SshError(
          "identity_missing",
          `SSH identity key file not found at ${nextKey}.`,
        );
      }
      rec.identityFile = nextKey;
    }
    if (patch.proxyJump !== undefined) {
      rec.proxyJump = validateProxyJump(patch.proxyJump);
    }
    if (patch.knownHostsPolicy !== undefined) {
      rec.knownHostsPolicy =
        patch.knownHostsPolicy === "strict" ? "strict" : "accept-new";
    }
    if (patch.remoteRuntimePath !== undefined) {
      rec.remoteRuntimePath = validateRemotePathInput(patch.remoteRuntimePath);
    }
    if (patch.defaultWorkspacePath !== undefined) {
      rec.defaultWorkspacePath = validateRemotePathInput(
        patch.defaultWorkspacePath,
      );
    }
    if (patch.clearPassword) {
      if (rec.credentialRef) {
        this.credentials.deleteSecret(rec.credentialRef);
        rec.credentialRef = null;
      }
    } else if (typeof patch.password === "string" && patch.password.length > 0) {
      const oldRef = rec.credentialRef;
      rec.credentialRef = this.credentials.putSecret(
        "ssh_secret",
        patch.password,
      );
      if (oldRef) this.credentials.deleteSecret(oldRef);
    }
    this._writeDoc(doc);
    return this._publicMachine(rec);
  }

  removeMachine(id) {
    if (id === "local") {
      throw new SshError("immutable_local", "Local machine cannot be removed.");
    }
    const { doc, rec } = this._getRawMachine(id);
    doc.machines = (doc.machines || []).filter((m) => m.id !== id);
    this._writeDoc(doc);
    if (rec.credentialRef) {
      try {
        this.credentials.deleteSecret(rec.credentialRef);
      } catch {
        /* ignore */
      }
    }
    return { removed: true };
  }

  async shutdown() {
    let sockFiles = [];
    try {
      sockFiles = fs.readdirSync(this.controlDir);
    } catch {
      sockFiles = [];
    }
    const tasks = sockFiles.map(
      (name) =>
        new Promise((resolve) => {
          const sockPath = path.join(this.controlDir, name);
          try {
            const child = spawn(
              this.sshBinary,
              ["-S", sockPath, "-O", "exit", "localhost"],
              {
                cwd: os.tmpdir(),
                stdio: "ignore",
              },
            );
            const t = setTimeout(() => {
              try {
                child.kill("SIGKILL");
              } catch {}
              resolve();
            }, 1500);
            child.once("exit", () => {
              clearTimeout(t);
              resolve();
            });
            child.once("error", () => {
              clearTimeout(t);
              resolve();
            });
          } catch {
            resolve();
          }
        }),
    );
    await Promise.allSettled(tasks);
    try {
      fs.rmSync(this.controlDir, { recursive: true, force: true });
    } catch {
      /* ignore */
    }
  }

  _buildSshInvocation(rec, extraArgs = [], { useControlMaster = true } = {}) {
    const strictChecking =
      rec.knownHostsPolicy === "strict" ? "yes" : "accept-new";
    const hasPassword = Boolean(rec.credentialRef);

    let askpassCleanup = () => {};
    const env = {
      PATH: process.env.PATH || "/usr/bin:/bin:/usr/sbin:/sbin",
      HOME: this.getHomeDir(),
      ...(process.env.SSH_AUTH_SOCK
        ? { SSH_AUTH_SOCK: process.env.SSH_AUTH_SOCK }
        : {}),
    };

    if (hasPassword) {
      const secret = this.credentials.getSecret(rec.credentialRef, "ssh_secret");
      const askDir = fs.mkdtempSync(path.join(os.tmpdir(), "drost-askpass-"));
      fs.chmodSync(askDir, 0o700);
      const secretPath = path.join(askDir, "secret");
      const scriptPath = path.join(askDir, "askpass.sh");
      fs.writeFileSync(secretPath, secret, { mode: 0o600 });
      fs.writeFileSync(
        scriptPath,
        `#!/bin/sh\ncat ${shQuote(secretPath)}\n`,
        { mode: 0o700 },
      );
      env.SSH_ASKPASS = scriptPath;
      env.SSH_ASKPASS_REQUIRE = "force";
      env.DISPLAY = env.DISPLAY || "drost:0";
      let wiped = false;
      askpassCleanup = () => {
        if (wiped) return;
        wiped = true;
        try {
          fs.rmSync(askDir, { recursive: true, force: true });
        } catch {
          /* ignore */
        }
      };
    }

    const args = [
      "-T",
      "-o",
      "ConnectTimeout=10",
      "-o",
      "ServerAliveInterval=20",
      "-o",
      "ServerAliveCountMax=3",
      "-o",
      `StrictHostKeyChecking=${strictChecking}`,
    ];
    if (!hasPassword) {
      args.push("-o", "BatchMode=yes");
    } else {
      args.push("-o", "NumberOfPasswordPrompts=1");
    }
    if (useControlMaster) {
      args.push(
        "-o",
        "ControlMaster=auto",
        "-o",
        "ControlPersist=120",
        "-o",
        `ControlPath=${path.join(this.controlDir, "%C")}`,
      );
    }
    const homeSshConfig = path.join(this.getHomeDir(), ".ssh", "config");
    if (fs.existsSync(homeSshConfig)) {
      args.push("-F", homeSshConfig);
    }
    const knownHostsPath =
      rec.userKnownHostsFile ||
      (strictChecking === "accept-new"
        ? path.join(this.store.rootDir, "settings", "ssh_known_hosts")
        : "");
    if (knownHostsPath) {
      // OpenSSH splits this value on whitespace, so quote it as one file.
      // argv_split treats double quotes as quoting and backslash-escapes \ " and '.
      const quotedKnownHostsPath = `"${knownHostsPath.replace(/[\\"']/g, "\\$&")}"`;
      args.push("-o", `UserKnownHostsFile=${quotedKnownHostsPath}`);
    }
    if (rec.port && rec.port !== 22) {
      args.push("-p", String(rec.port));
    }
    if (rec.user) {
      args.push("-l", rec.user);
    }
    if (rec.identityFile) {
      args.push("-i", rec.identityFile);
    }
    if (rec.proxyJump) {
      args.push("-J", rec.proxyJump);
    }
    args.push(...extraArgs, "--", rec.host);
    return { args, env, askpassCleanup };
  }

  _execRemoteScript(rec, script, { stdinBuffer = null, timeoutMs = 25_000 } = {}) {
    const { args, env, askpassCleanup } = this._buildSshInvocation(rec);
    const fullArgs = [...args, `sh -s`];
    return new Promise((resolve, reject) => {
      let stdout = Buffer.alloc(0);
      let stderr = Buffer.alloc(0);
      let settled = false;
      const finish = (err, res) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        askpassCleanup();
        if (err) reject(err);
        else resolve(res);
      };

      let child;
      try {
        child = spawn(this.sshBinary, fullArgs, {
          cwd: os.tmpdir(),
          env,
          stdio: ["pipe", "pipe", "pipe"],
        });
      } catch (err) {
        return finish(err);
      }

      const timer = setTimeout(() => {
        try {
          child.kill("SIGKILL");
        } catch {
          /* ignore */
        }
        finish(new SshError("ssh_timeout", "SSH operation timed out."));
      }, timeoutMs);

      child.stdout.on("data", (chunk) => {
        if (stdout.length + chunk.length <= 4 * 1024 * 1024) {
          stdout = Buffer.concat([stdout, chunk]);
        }
      });
      child.stderr.on("data", (chunk) => {
        if (stderr.length + chunk.length <= 256 * 1024) {
          stderr = Buffer.concat([stderr, chunk]);
        }
      });
      child.once("error", (err) => finish(err));
      child.once("close", (code) => {
        if (code !== 0) {
          const detail = stderr.toString("utf8").trim().split("\n").slice(-3).join(" ");
          return finish(
            new SshError(
              "ssh_command_failed",
              detail
                ? `SSH failed (exit ${code}): ${detail.slice(0, 220)}`
                : `SSH command exited with status ${code}.`,
            ),
          );
        }
        finish(null, {
          stdout: stdout.toString("utf8"),
          stderr: stderr.toString("utf8"),
        });
      });

      child.stdin.on("error", () => {});
      if (stdinBuffer) {
        // When streaming binary payload after script, use explicit command arg instead
        child.stdin.end(stdinBuffer);
      } else {
        child.stdin.end(script, "utf8");
      }
    });
  }

  _streamToRemoteCommand(rec, remoteShellCmd, payloadBuffer, timeoutMs = 120_000) {
    const { args, env, askpassCleanup } = this._buildSshInvocation(rec);
    const fullArgs = [...args, remoteShellCmd];
    return new Promise((resolve, reject) => {
      let stdout = "";
      let stderr = "";
      let settled = false;
      const finish = (err, res) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        askpassCleanup();
        if (err) reject(err);
        else resolve(res);
      };

      const child = spawn(this.sshBinary, fullArgs, {
        cwd: os.tmpdir(),
        env,
        stdio: ["pipe", "pipe", "pipe"],
      });
      const timer = setTimeout(() => {
        try {
          child.kill("SIGKILL");
        } catch {
          /* ignore */
        }
        finish(new SshError("ssh_upload_timeout", "Timed out uploading runtime over SSH."));
      }, timeoutMs);

      child.stdout.setEncoding("utf8");
      child.stderr.setEncoding("utf8");
      child.stdout.on("data", (d) => {
        if (stdout.length < 65536) stdout += d;
      });
      child.stderr.on("data", (d) => {
        if (stderr.length < 65536) stderr += d;
      });
      child.once("error", (err) => finish(err));
      child.once("close", (code) => {
        if (code !== 0) {
          return finish(
            new SshError(
              "ssh_upload_failed",
              `Remote runtime upload failed (exit ${code}): ${stderr.trim().slice(0, 220)}`,
            ),
          );
        }
        finish(null, { stdout, stderr });
      });
      child.stdin.on("error", () => {});
      child.stdin.end(payloadBuffer);
    });
  }

  async testMachine(id, { provision = false } = {}) {
    if (!id || id === "local") {
      return this.getMachine("local");
    }
    const { doc, rec } = this._getRawMachine(id);
    try {
      const probe = await this._execRemoteScript(
        rec,
        [
          "set -eu",
          'printf "SYS=%s\\n" "$(uname -s)"',
          'printf "ARCH=%s\\n" "$(uname -m)"',
          'printf "HOME=%s\\n" "$HOME"',
          'printf "HOST=%s\\n" "$(hostname 2>/dev/null || uname -n)"',
        ].join("\n"),
        { timeoutMs: 15_000 },
      );

      const kv = {};
      for (const line of probe.stdout.split(/\r?\n/)) {
        const eq = line.indexOf("=");
        if (eq > 0) kv[line.slice(0, eq)] = line.slice(eq + 1).trim();
      }
      const platform = normalizeRemoteTargetArch(kv.SYS, kv.ARCH);
      if (!platform) {
        throw new SshError(
          "unsupported_remote_platform",
          `Unsupported remote OS/architecture (${kv.SYS || "?"} ${kv.ARCH || "?"}).`,
        );
      }

      rec.status = "connected";
      rec.platform = platform;
      rec.remoteHome = kv.HOME || "/tmp";
      rec.hostname = kv.HOST || rec.host;
      if (!rec.defaultWorkspacePath) {
        rec.defaultWorkspacePath = rec.remoteHome;
      }
      rec.testedAt = new Date().toISOString();
      rec.lastError = "";
      this._writeDoc(doc);

      if (provision) {
        await this.ensureRemoteRuntime(id);
      }
      return this.getMachine(id);
    } catch (err) {
      rec.status = "unreachable";
      rec.testedAt = new Date().toISOString();
      rec.lastError =
        err instanceof Error ? err.message.slice(0, 240) : "SSH connection failed.";
      this._writeDoc(doc);
      throw err;
    }
  }

  async ensureRemoteRuntime(id) {
    if (!id || id === "local") {
      const localRt = this.getRuntimeForArch(hostTargetArch());
      if (!localRt?.available) {
        throw new SshError("runtime_missing", "Local drost-core binary is unavailable.");
      }
      return { executablePath: localRt.path, platform: hostTargetArch(), uploaded: false };
    }

    let { doc, rec } = this._getRawMachine(id);
    if (!rec.platform || rec.status !== "connected") {
      await this.testMachine(id, { provision: false });
      ({ doc, rec } = this._getRawMachine(id));
    }

    if (rec.remoteRuntimePath) {
      const checkScript = `test -f ${shQuote(rec.remoteRuntimePath)} && test -x ${shQuote(rec.remoteRuntimePath)}`;
      await this._execRemoteScript(rec, checkScript, { timeoutMs: 12_000 });
      rec.runtimeProvisioned = true;
      this._writeDoc(doc);
      return {
        executablePath: rec.remoteRuntimePath,
        platform: rec.platform,
        uploaded: false,
      };
    }

    const artifact = this.getRuntimeForArch(rec.platform);
    if (!artifact || !artifact.available || !artifact.sha256) {
      throw new SshError(
        "cross_runtime_missing",
        `No staged drost-core binary for remote target "${rec.platform}". Stage runtime/${rec.platform}/drost-core or configure a custom remote ACP path.`,
      );
    }

    const sha12 = artifact.sha256.slice(0, 12);
    const checkExistingScript = [
      "set -eu",
      'BIN_DIR="$HOME/.drost-studio/bin"',
      `TARGET="$BIN_DIR/drost-core-${sha12}"`,
      'mkdir -p "$BIN_DIR" && chmod 700 "$HOME/.drost-studio" "$BIN_DIR"',
      'if [ -x "$TARGET" ]; then',
      "  if command -v sha256sum >/dev/null 2>&1; then",
      '    GOT="$(sha256sum "$TARGET" | awk \'{print $1}\')"',
      "  elif command -v shasum >/dev/null 2>&1; then",
      '    GOT="$(shasum -a 256 "$TARGET" | awk \'{print $1}\')"',
      "  else",
      '    GOT="$(openssl dgst -sha256 "$TARGET" | awk \'{print $NF}\')"',
      "  fi",
      `  if [ "$GOT" = "${artifact.sha256}" ]; then`,
      '    ln -sf "$TARGET" "$BIN_DIR/drost-core"',
      '    printf "READY:%s\\n" "$TARGET"',
      "    exit 0",
      "  fi",
      "fi",
      'printf "UPLOAD:%s\\n" "$TARGET"',
    ].join("\n");

    const checkRes = await this._execRemoteScript(rec, checkExistingScript, {
      timeoutMs: 15_000,
    });
    const outLine = checkRes.stdout.trim().split(/\r?\n/).at(-1) || "";
    if (outLine.startsWith("READY:")) {
      rec.runtimeProvisioned = true;
      this._writeDoc(doc);
      return {
        executablePath: outLine.slice("READY:".length),
        platform: rec.platform,
        uploaded: false,
      };
    }

    // Stream binary payload over SSH and verify exact SHA-256 atomically before mv
    const payload = fs.readFileSync(artifact.path);
    const uploadCmd = [
      "sh -c",
      shQuote(
        [
          "set -eu",
          'BIN_DIR="$HOME/.drost-studio/bin"',
          `TARGET="$BIN_DIR/drost-core-${sha12}"`,
          'TMP="$BIN_DIR/.upload-acp-$$"',
          'trap \'rm -f "$TMP"\' EXIT',
          'cat > "$TMP"',
          'chmod 700 "$TMP"',
          "if command -v sha256sum >/dev/null 2>&1; then",
          '  GOT="$(sha256sum "$TMP" | awk \'{print $1}\')"',
          "elif command -v shasum >/dev/null 2>&1; then",
          '  GOT="$(shasum -a 256 "$TMP" | awk \'{print $1}\')"',
          "else",
          '  GOT="$(openssl dgst -sha256 "$TMP" | awk \'{print $NF}\')"',
          "fi",
          `if [ "$GOT" != "${artifact.sha256}" ]; then echo "SHA256 mismatch" >&2; exit 2; fi`,
          'mv -f "$TMP" "$TARGET"',
          'ln -sf "$TARGET" "$BIN_DIR/drost-core"',
          'printf "UPLOADED:%s\\n" "$TARGET"',
        ].join("\n"),
      ),
    ].join(" ");

    const upRes = await this._streamToRemoteCommand(rec, uploadCmd, payload, 120_000);
    const upLine = upRes.stdout.trim().split(/\r?\n/).at(-1) || "";
    if (!upLine.startsWith("UPLOADED:")) {
      throw new SshError("ssh_upload_failed", "Remote runtime upload did not confirm completion.");
    }
    rec.runtimeProvisioned = true;
    this._writeDoc(doc);
    return {
      executablePath: upLine.slice("UPLOADED:".length),
      platform: rec.platform,
      uploaded: true,
    };
  }

  /**
   * Lists directories (and file count metadata) on either Local Machine or an SSH Machine
   * for the interactive Folder Picker modal.
   */
  async browseDirectory(machineId, requestedPath = "") {
    if (!machineId || machineId === "local") {
      const home = this.getHomeDir();
      const target = requestedPath
        ? expandLocalPath(requestedPath, home)
        : home;
      const stat = fs.statSync(target);
      if (!stat.isDirectory()) {
        throw new SshError("not_a_directory", "Selected path is not a directory.");
      }
      const dirents = fs.readdirSync(target, { withFileTypes: true });
      const entries = [];
      for (const ent of dirents) {
        if (ent.name.startsWith(".")) continue;
        if (ent.isDirectory()) {
          entries.push({
            name: ent.name,
            path: path.join(target, ent.name),
            isDir: true,
          });
        }
      }
      entries.sort((a, b) => a.name.localeCompare(b.name));
      const parent = path.dirname(target) !== target ? path.dirname(target) : null;
      return {
        machineId: "local",
        path: target,
        parent,
        home,
        entries: entries.slice(0, 400),
      };
    }

    const { rec } = this._getRawMachine(machineId);
    const cleanReq = validateRemotePathInput(requestedPath);
    const script = [
      "set -eu",
      `REQ=${shQuote(cleanReq)}`,
      'if [ -z "$REQ" ] || [ "$REQ" = "~" ]; then TARGET="$HOME";',
      'elif [ "${REQ#\\~/}" != "$REQ" ]; then TARGET="$HOME/${REQ#\\~/}";',
      'else TARGET="$REQ"; fi',
      'cd "$TARGET"',
      'REAL="$(pwd -P)"',
      'printf "HOME=%s\\n" "$HOME"',
      'printf "PATH_CUR=%s\\n" "$REAL"',
      "for item in * ; do",
      '  [ -e "$item" ] || continue',
      '  if [ -d "$item" ]; then',
      '    printf "DIR\\t%s\\n" "$item"',
      "  fi",
      "done",
    ].join("\n");

    const res = await this._execRemoteScript(rec, script, { timeoutMs: 15_000 });
    let remoteHome = rec.remoteHome || "/";
    let resolvedPath = cleanReq || remoteHome;
    const dirs = [];

    for (const line of res.stdout.split(/\r?\n/)) {
      if (line.startsWith("HOME=")) remoteHome = line.slice(5);
      else if (line.startsWith("PATH_CUR=")) resolvedPath = line.slice(9);
      else if (line.startsWith("DIR\t")) {
        const name = line.slice(4);
        if (name && !name.includes("/") && name !== "." && name !== "..") {
          dirs.push({
            name,
            path:
              resolvedPath === "/" ? `/${name}` : `${resolvedPath}/${name}`,
            isDir: true,
          });
        }
      }
    }
    dirs.sort((a, b) => a.name.localeCompare(b.name));
    const parent =
      resolvedPath !== "/"
        ? path.posix.dirname(resolvedPath) || "/"
        : null;
    return {
      machineId,
      path: resolvedPath,
      parent,
      home: remoteHome,
      entries: dirs.slice(0, 400),
    };
  }

  async createDirectory(machineId, parentPath, folderName) {
    const cleanName = String(folderName || "").trim();
    if (
      !cleanName ||
      cleanName.length > 120 ||
      cleanName === "." ||
      cleanName === ".." ||
      /[/\\\x00-\x1f\x7f]/.test(cleanName)
    ) {
      throw new SshError(
        "invalid_folder_name",
        "Enter a simple folder name without slashes.",
      );
    }

    if (!machineId || machineId === "local") {
      const home = this.getHomeDir();
      const base = parentPath ? expandLocalPath(parentPath, home) : home;
      const target = path.join(base, cleanName);
      fs.mkdirSync(target, { recursive: true });
      return { path: target };
    }

    const { rec } = this._getRawMachine(machineId);
    const cleanParent = validateRemotePathInput(parentPath);
    const script = [
      "set -eu",
      `BASE=${shQuote(cleanParent)}`,
      `NAME=${shQuote(cleanName)}`,
      'if [ -z "$BASE" ] || [ "$BASE" = "~" ]; then BASE="$HOME";',
      'elif [ "${BASE#\\~/}" != "$BASE" ]; then BASE="$HOME/${BASE#\\~/}"; fi',
      'mkdir -p "$BASE/$NAME"',
      'cd "$BASE/$NAME" && pwd -P',
    ].join("\n");

    const res = await this._execRemoteScript(rec, script, { timeoutMs: 15_000 });
    const created = res.stdout.trim().split(/\r?\n/).at(-1);
    return { path: created };
  }

  /**
   * Lists top-level workspace entries (both directories and files, excluding heavy build dirs)
   * on a remote SSH machine for evidence snapshot capture.
   */
  async listTopLevelWorkspace(machineId, requestedPath = "", { autoCreate = false } = {}) {
    const { rec } = this._getRawMachine(machineId);
    const cleanReq = validateRemotePathInput(requestedPath);
    const script = [
      "set -eu",
      `REQ=${shQuote(cleanReq)}`,
      'if [ -z "$REQ" ]; then',
      '  mkdir -p "$HOME/.drost/workspaces/default"',
      '  TARGET="$HOME/.drost/workspaces/default"',
      'elif [ "$REQ" = "~" ]; then TARGET="$HOME";',
      'elif [ "${REQ#\\~/}" != "$REQ" ]; then TARGET="$HOME/${REQ#\\~/}";',
      'else TARGET="$REQ"; fi',
      autoCreate
        ? 'mkdir -p "$TARGET" && chmod 700 "$HOME/.drost-studio" "$HOME/.drost-studio/engagements" "$TARGET" 2>/dev/null || chmod 700 "$TARGET"'
        : 'test -d "$TARGET"',
      'cd "$TARGET"',
      'REAL="$(pwd -P)"',
      'printf "PATH_CUR=%s\\n" "$REAL"',
      "count=0",
      "for item in * ; do",
      '  [ -e "$item" ] || continue',
      '  case "$item" in node_modules|.git|target|.DS_Store) continue ;; esac',
      '  if [ -d "$item" ]; then printf "DIR\\t%s\\n" "$item"; else printf "FILE\\t%s\\n" "$item"; fi',
      "  count=$((count + 1))",
      "  [ $count -ge 60 ] && break || true",
      "done",
    ].join("\n");

    const res = await this._execRemoteScript(rec, script, { timeoutMs: 15_000 });
    let resolvedPath = cleanReq;
    const entries = [];
    for (const line of res.stdout.split(/\r?\n/)) {
      if (line.startsWith("PATH_CUR=")) resolvedPath = line.slice(9);
      else if (line.startsWith("DIR\t")) {
        entries.push({ name: line.slice(4), isDir: true });
      } else if (line.startsWith("FILE\t")) {
        entries.push({ name: line.slice(5), isDir: false });
      }
    }
    return {
      resolvedPath,
      machineLabel: rec.label,
      platform: rec.platform || null,
      entries,
    };
  }

  /**
   * Read-only bounded directory listing & UTF-8 file preview over SSH for the Workspace drawer.
   */
  async listRemoteFiles(machineId, rootPath, relPath = "", isVisibleName) {
    const { rec } = this._getRawMachine(machineId);
    const targetDir = relPath ? `${rootPath.replace(/\/+$/, "")}/${relPath}` : rootPath;
    const script = [
      "set -eu",
      `DIR=${shQuote(targetDir)}`,
      'test -d "$DIR" && [ ! -L "$DIR" ]',
      'cd "$DIR"',
      "count=0",
      "for item in * ; do",
      '  [ -e "$item" ] || continue',
      '  [ -L "$item" ] && continue',
      '  if [ -d "$item" ]; then printf "D\\t%s\\n" "$item";',
      '  elif [ -f "$item" ]; then printf "F\\t%s\\n" "$item"; fi',
      "  count=$((count + 1))",
      "  [ $count -ge 300 ] && break || true",
      "done",
    ].join("\n");
    const res = await this._execRemoteScript(rec, script, { timeoutMs: 12_000 });
    const entries = [];
    let scanned = 0;
    for (const line of res.stdout.split(/\r?\n/)) {
      if (!line.startsWith("D\t") && !line.startsWith("F\t")) continue;
      scanned++;
      const folder = line.startsWith("D\t");
      const name = line.slice(2);
      if (typeof isVisibleName === "function" && !isVisibleName(name)) continue;
      const child = relPath ? `${relPath}/${name}` : name;
      entries.push({ path: child, name, folder });
    }
    entries.sort((a, b) => Number(b.folder) - Number(a.folder) || a.name.localeCompare(b.name));
    return { entries, scanned, limited: scanned >= 300 };
  }

  async findRemoteWorkspaceFiles(machineId, rootPath, isVisibleName, limit = 1200) {
    const { rec } = this._getRawMachine(machineId);
    const script = [
      "set -eu",
      `ROOT=${shQuote(rootPath)}`,
      'test -d "$ROOT" && [ ! -L "$ROOT" ]',
      'cd "$ROOT"',
      "find . -maxdepth 6 \\( -name '.[!.]*' -o -name '..?*' -o -name node_modules -o -name target -o -name dist -o -name build -o -name __pycache__ -o -name vendor -o -name coverage \\) -prune -o \\( -type f -o -type d \\) ! -type l -print 2>/dev/null | head -n " +
        Number(limit),
    ].join("\n");
    const res = await this._execRemoteScript(rec, script, { timeoutMs: 12_000 });
    const files = [];
    const folders = new Set();
    for (const rawLine of res.stdout.split(/\r?\n/)) {
      const clean = rawLine.trim().replace(/^\.\//, "");
      if (!clean || clean === ".") continue;
      const parts = clean.split("/");
      if (
        parts.length > 20 ||
        (typeof isVisibleName === "function" && !parts.every(isVisibleName))
      ) {
        continue;
      }
      for (let i = 1; i < parts.length; i++) {
        folders.add(parts.slice(0, i).join("/"));
      }
      files.push(clean);
    }
    return files.map((p) => ({
      path: p,
      name: p.slice(p.lastIndexOf("/") + 1),
      folder: folders.has(p),
    }));
  }

  async statRemoteWorkspaceEntry(machineId, rootPath, relPath) {
    const { rec } = this._getRawMachine(machineId);
    const fullPath = relPath
      ? `${rootPath.replace(/\/+$/, "")}/${relPath}`
      : rootPath.replace(/\/+$/, "");
    const script = [
      "set -eu",
      `TARGET=${shQuote(fullPath)}`,
      'if [ -L "$TARGET" ] || [ ! -e "$TARGET" ]; then printf "MISSING\\n"; exit 0; fi',
      'if [ -d "$TARGET" ]; then printf "DIR\\n"; exit 0; fi',
      'if [ -f "$TARGET" ]; then printf "FILE\\n"; exit 0; fi',
      'printf "OTHER\\n"',
    ].join("\n");
    const res = await this._execRemoteScript(rec, script, { timeoutMs: 10_000 });
    const kind = res.stdout.trim().split(/\r?\n/).at(-1) || "MISSING";
    if (kind === "DIR") return "directory";
    if (kind === "FILE") return "file";
    return null;
  }

  async readRemoteFileBytes(machineId, rootPath, relPath, maxBytes = 128 * 1024) {
    const { rec } = this._getRawMachine(machineId);
    const fullPath = `${rootPath.replace(/\/+$/, "")}/${relPath}`;
    const script = [
      "set -eu",
      `FILE=${shQuote(fullPath)}`,
      'test -f "$FILE" && [ ! -L "$FILE" ]',
      'SIZE="$(wc -c < "$FILE" | tr -d " ")"',
      `if [ "$SIZE" -gt ${Number(maxBytes)} ]; then echo "TOO_LARGE" >&2; exit 3; fi`,
      'cat "$FILE"',
    ].join("\n");
    const { args, env, askpassCleanup } = this._buildSshInvocation(rec);
    return new Promise((resolve, reject) => {
      let stdout = Buffer.alloc(0);
      let stderr = "";
      const child = spawn(this.sshBinary, [...args, "sh -s"], {
        cwd: os.tmpdir(),
        env,
        stdio: ["pipe", "pipe", "pipe"],
      });
      const timer = setTimeout(() => {
        try {
          child.kill("SIGKILL");
        } catch {}
        askpassCleanup();
        reject(new SshError("ssh_timeout", "Remote file preview timed out."));
      }, 12_000);
      child.stdout.on("data", (chunk) => {
        if (stdout.length + chunk.length <= maxBytes + 4096) {
          stdout = Buffer.concat([stdout, chunk]);
        }
      });
      child.stderr.setEncoding("utf8");
      child.stderr.on("data", (d) => {
        if (stderr.length < 4096) stderr += d;
      });
      child.once("error", (err) => {
        clearTimeout(timer);
        askpassCleanup();
        reject(err);
      });
      child.once("close", (code) => {
        clearTimeout(timer);
        askpassCleanup();
        if (code === 3 || stderr.includes("TOO_LARGE")) {
          const err = new Error("TOO_LARGE");
          err.code = "TOO_LARGE";
          return reject(err);
        }
        if (code !== 0) {
          const err = new Error("ENOENT");
          err.code = "ENOENT";
          return reject(err);
        }
        resolve(stdout);
      });
      child.stdin.on("error", () => {});
      child.stdin.end(script, "utf8");
    });
  }

  async stageRemoteEngagementFiles(machineId, remoteWorkspacePath, files = []) {
    if (!Array.isArray(files) || files.length === 0) return [];
    const { rec } = this._getRawMachine(machineId);
    const cleanRoot = validateRemotePathInput(remoteWorkspacePath).replace(/\/+$/, "");
    const staged = [];
    const used = new Set();
    for (let i = 0; i < files.length; i++) {
      const rawName = String(files[i]?.name || "").trim();
      let safeName =
        path
          .posix.basename(rawName)
          .replace(/[^a-zA-Z0-9._-]+/g, "-")
          .replace(/^\.+/, "")
          .slice(0, 64) || `auth-${i + 1}.txt`;
      while (used.has(safeName)) safeName = `${i + 1}-${safeName}`;
      used.add(safeName);
      const payload = Buffer.from(String(files[i]?.text || ""), "utf8");
      const cmd = [
        "sh -c",
        shQuote(
          [
            "set -eu",
            `AUTH_DIR=${shQuote(`${cleanRoot}/auth`)}`,
            `DEST=${shQuote(`${cleanRoot}/auth/${safeName}`)}`,
            'mkdir -p "$AUTH_DIR" && chmod 700 "$AUTH_DIR"',
            'cat > "$DEST" && chmod 600 "$DEST"',
          ].join("\n"),
        ),
      ].join(" ");
      await this._streamToRemoteCommand(rec, cmd, payload, 15_000);
      staged.push({
        name: safeName,
        relPath: `./auth/${safeName}`,
        bytes: payload.length,
      });
    }
    return staged;
  }

  async _pickFreeRemoteLoopbackPort(rec) {
    const script = [
      "set -eu",
      "if command -v python3 >/dev/null 2>&1; then",
      "  python3 -c 'import socket; s=socket.socket(); s.bind((\"127.0.0.1\", 0)); print(s.getsockname()[1]); s.close()'",
      "else",
      "  awk 'BEGIN{srand(); print int(49152 + rand()*15000)}'",
      "fi",
    ].join("\n");
    const res = await this._execRemoteScript(rec, script, { timeoutMs: 10_000 });
    const port = Number(res.stdout.trim().split(/\s+/).at(-1));
    if (Number.isInteger(port) && port >= 1024 && port <= 65535) {
      return port;
    }
    return 49152 + crypto.randomInt(0, 15000);
  }

  /**
   * Prepares an ACP v1 stdio spawn descriptor over OpenSSH with:
   * - automatic remote `agent-core-acp` binary provisioning
   * - zero-secret `ssh -R` loopback LLM relay (no real API keys ever touch the VM)
   * - automatic remote workspace creation/verification and temp-home cleanup on exit
   */
  async prepareRemoteAcpSpawn({
    machineId,
    workspacePath,
    autoCreateWorkspace = false,
    workspaceTools = true,
    permissionMode = "default",
    relayTarget = null,
    externalCommand = null,
    externalArgs = [],
  }) {
    const { doc, rec } = this._getRawMachine(machineId);

    const provisioned = externalCommand
      ? { executablePath: externalCommand, platform: rec.platform || "custom", uploaded: false }
      : await this.ensureRemoteRuntime(machineId);

    // Resolve or create remote working directory + durable ACP session store
    const rawWs = validateRemotePathInput(workspacePath);
    const prepDirScript = [
      "set -eu",
      `REQ=${shQuote(rawWs)}`,
      'mkdir -p "$HOME/.drost-studio/acp-sessions" && chmod 700 "$HOME/.drost-studio" "$HOME/.drost-studio/acp-sessions" 2>/dev/null || chmod 700 "$HOME/.drost-studio/acp-sessions"',
      'if [ -z "$REQ" ]; then',
      '  mkdir -p "$HOME/.drost/workspaces/default"',
      '  TARGET="$HOME/.drost/workspaces/default"',
      'elif [ "$REQ" = "~" ]; then TARGET="$HOME";',
      'elif [ "${REQ#\\~/}" != "$REQ" ]; then TARGET="$HOME/${REQ#\\~/}";',
      'else TARGET="$REQ"; fi',
      autoCreateWorkspace
        ? 'mkdir -p "$TARGET" && chmod 700 "$HOME/.drost-studio" "$HOME/.drost-studio/engagements" "$TARGET" 2>/dev/null || chmod 700 "$TARGET"'
        : 'test -d "$TARGET"',
      'cd "$TARGET" && printf "%s\\n%s\\n" "$HOME/.drost-studio/acp-sessions" "$(pwd -P)"',
    ].join("\n");

    const wsRes = await this._execRemoteScript(rec, prepDirScript, {
      timeoutMs: 15_000,
    });
    const prepLines = wsRes.stdout.trim().split(/\r?\n/).filter(Boolean);
    const remoteCwd = prepLines.at(-1);
    const remoteSessionStore =
      prepLines.length >= 2 ? prepLines.at(-2) : "";
    if (!remoteCwd || !remoteCwd.startsWith("/")) {
      throw new SshError(
        "remote_workspace_missing",
        `Remote folder "${workspacePath}" does not exist on ${rec.label}.`,
      );
    }

    if (rawWs && !autoCreateWorkspace) {
      rec.defaultWorkspacePath = remoteCwd;
      this._writeDoc(doc);
    }

    let relay = null;
    let remoteRelayPort = 0;
    let remoteTempHome = "";
    const acpArgs = [];

    if (externalCommand) {
      acpArgs.push(...(externalArgs || []));
    } else {
      if (workspaceTools) {
        acpArgs.push("--workspace-tools", "--permission-mode", permissionMode);
      }
      if (!relayTarget) {
        acpArgs.push("--offline");
      } else {
        relay = await startLoopbackLlmRelay({
          upstreamBaseUrl: relayTarget.upstreamBaseUrl,
          upstreamHeaders: relayTarget.upstreamHeaders,
        });
        remoteRelayPort = await this._pickFreeRemoteLoopbackPort(rec);
        const relayProfileRecord = relayTarget.buildRemoteProfile(remoteRelayPort);
        const relaySettingsJson = JSON.stringify({
          provider: "drost-relay",
          providerProfiles: {
            "drost-relay": relayProfileRecord,
          },
          env: {
            DROST_RELAY_TOKEN: relay.relayToken,
          },
        });

        // Stage ephemeral 0600 relay config on remote VM (contains ONLY loopback URL + 1-time relay token)
        const stageRelayScript = [
          "set -eu",
          'TMP_HOME="$(mktemp -d /tmp/drost-acp-home.XXXXXXXX)"',
          'chmod 700 "$TMP_HOME"',
          'mkdir -p "$TMP_HOME/.tess" && chmod 700 "$TMP_HOME/.tess"',
          `printf '%s' ${shQuote(relaySettingsJson)} > "$TMP_HOME/.tess/settings.json"`,
          'chmod 600 "$TMP_HOME/.tess/settings.json"',
          'printf "%s\\n" "$TMP_HOME"',
        ].join("\n");
        try {
          const homeRes = await this._execRemoteScript(rec, stageRelayScript, {
            timeoutMs: 12_000,
          });
          remoteTempHome = homeRes.stdout.trim().split(/\r?\n/).at(-1) || "";
        } catch (err) {
          await relay.close();
          throw err;
        }
        acpArgs.push("--tess-profile", "drost-relay");
      }
    }

    const extraSshFlags = relay
      ? [
          "-o",
          "ExitOnForwardFailure=yes",
          "-R",
          `127.0.0.1:${remoteRelayPort}:127.0.0.1:${relay.localPort}`,
        ]
      : [];

    // Do not share ControlMaster for `-R` port-forwarded ACP process so `-o ExitOnForwardFailure=yes`
    // and lifecycle teardown belong exclusively to this ACP worker connection.
    const { args: baseSshArgs, env: sshEnv, askpassCleanup } =
      this._buildSshInvocation(rec, extraSshFlags, {
        useControlMaster: !relay,
      });

    const quotedExec = [provisioned.executablePath, ...acpArgs]
      .map(shQuote)
      .join(" ");

    const sessionStoreExport =
      !externalCommand && remoteSessionStore && remoteSessionStore.startsWith("/")
        ? `DROST_ACP_SESSION_STORE=${shQuote(remoteSessionStore)} `
        : "";

    const remotePathBootstrap = [
      'REAL_HOME="$HOME"',
      'export PATH="$REAL_HOME/.local/bin:$REAL_HOME/go/bin:$REAL_HOME/.cargo/bin:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin:/snap/bin:${PATH:-}"',
    ].join("\n");

    const remoteBootstrap = remoteTempHome
      ? [
          "sh -c",
          shQuote(
            [
              "set -eu",
              remotePathBootstrap,
              `TMP_HOME=${shQuote(remoteTempHome)}`,
              'cleanup() { rm -rf "$TMP_HOME" >/dev/null 2>&1 || true; }',
              "trap cleanup EXIT INT TERM HUP",
              `cd ${shQuote(remoteCwd)}`,
              `HOME="$TMP_HOME" DROST_REAL_HOME="$REAL_HOME" ${sessionStoreExport}${quotedExec}`,
            ].join("\n"),
          ),
        ].join(" ")
      : [
          "sh -c",
          shQuote(
            [
              "set -eu",
              remotePathBootstrap,
              `cd ${shQuote(remoteCwd)}`,
              `exec ${sessionStoreExport ? `env ${sessionStoreExport}` : ""}${quotedExec}`,
            ].join("\n"),
          ),
        ].join(" ");

    let startupCleaned = false;
    const startupCleanup = () => {
      if (startupCleaned) return;
      startupCleaned = true;
      askpassCleanup();
      if (remoteTempHome) {
        // Wipe temporary relay settings from remote disk immediately after ACP initialize
        void this._execRemoteScript(
          rec,
          `rm -rf ${shQuote(remoteTempHome)} >/dev/null 2>&1 || true`,
          { timeoutMs: 5_000 },
        ).catch(() => {});
      }
    };

    let sessionClosed = false;
    const closeSessionRelay = () => {
      if (sessionClosed) return;
      sessionClosed = true;
      startupCleanup();
      if (relay) {
        void relay.close();
      }
    };

    return {
      command: this.sshBinary,
      args: [...baseSshArgs, remoteBootstrap],
      env: sshEnv,
      spawnCwd: os.tmpdir(),
      remoteCwd,
      machineLabel: rec.label,
      platform: provisioned.platform,
      zeroSecretRelay: Boolean(relay),
      relayStats: () => (relay ? relay.stats() : null),
      cleanup: startupCleanup,
      onClose: closeSessionRelay,
    };
  }
}

module.exports = {
  SshMachineService,
  SshError,
  LOCAL_MACHINE,
  discoverSshConfigHosts,
};
