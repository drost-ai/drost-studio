const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const crypto = require("node:crypto");

const SUPPORTED_RUNTIME_TARGETS = [
  {
    arch: "darwin-arm64",
    label: "macOS · Apple Silicon (arm64)",
    rustTarget: "aarch64-apple-darwin",
  },
  {
    arch: "linux-x64",
    label: "Linux · x86_64 (static musl)",
    rustTarget: "x86_64-unknown-linux-musl",
  },
  {
    arch: "linux-arm64",
    label: "Linux · ARM64 (static musl)",
    rustTarget: "aarch64-unknown-linux-musl",
  },
];

const shaCache = new Map();

function isExecutableFile(filePath) {
  if (!filePath || typeof filePath !== "string" || !path.isAbsolute(filePath)) {
    return false;
  }
  try {
    const stat = fs.lstatSync(filePath);
    return stat.isFile() && !stat.isSymbolicLink();
  } catch {
    return false;
  }
}

function isUsableBinary(filePath) {
  if (!filePath || typeof filePath !== "string" || !path.isAbsolute(filePath)) {
    return false;
  }
  try {
    const stat = fs.statSync(filePath);
    return stat.isFile() && stat.size > 0;
  } catch {
    return false;
  }
}

function binaryDigest(filePath) {
  try {
    const stat = fs.statSync(filePath);
    const key = `${filePath}:${stat.size}:${stat.mtimeMs}`;
    const cached = shaCache.get(filePath);
    if (cached && cached.key === key) {
      return { bytes: stat.size, sha256: cached.sha256 };
    }
    const buf = fs.readFileSync(filePath);
    const sha256 = crypto.createHash("sha256").update(buf).digest("hex");
    shaCache.set(filePath, { key, sha256 });
    return { bytes: stat.size, sha256 };
  } catch {
    return { bytes: 0, sha256: "" };
  }
}

function hostTargetArch() {
  const plat = process.platform === "darwin" ? "darwin" : process.platform === "linux" ? "linux" : process.platform;
  const cpu = process.arch === "arm64" ? "arm64" : process.arch === "x64" ? "x64" : process.arch;
  return `${plat}-${cpu}`;
}

function normalizeRemoteTargetArch(unameSys, unameMachine) {
  const sys = String(unameSys || "").trim().toLowerCase();
  const mach = String(unameMachine || "").trim().toLowerCase();
  const osPart = sys.includes("darwin")
    ? "darwin"
    : sys.includes("linux")
      ? "linux"
      : "";
  const archPart =
    mach === "x86_64" || mach === "amd64"
      ? "x64"
      : mach === "aarch64" || mach === "arm64"
        ? "arm64"
        : "";
  if (!osPart || !archPart) return null;
  return `${osPart}-${archPart}`;
}

function resolveRuntimeForArch(
  targetArch,
  { isPackaged = false, resourcesPath = "", studioRoot = "", homeDir = "" } = {},
) {
  const root = studioRoot || path.resolve(__dirname, "..");
  const home = homeDir || os.homedir();
  const meta =
    SUPPORTED_RUNTIME_TARGETS.find((t) => t.arch === targetArch) || {
      arch: targetArch,
      label: targetArch,
      rustTarget: "",
    };

  if (isPackaged) {
    const candidates = [
      ...(targetArch === hostTargetArch()
        ? [path.join(resourcesPath, "agent-core-acp")]
        : []),
      path.join(resourcesPath, "runtimes", targetArch, "agent-core-acp"),
    ];
    for (const candidate of candidates) {
      if (isExecutableFile(candidate)) {
        const digest = binaryDigest(candidate);
        return {
          arch: targetArch,
          label: meta.label,
          path: candidate,
          packaged: true,
          available: true,
          source: "app-bundle",
          ...digest,
        };
      }
    }
    return {
      arch: targetArch,
      label: meta.label,
      path: candidates[0],
      packaged: true,
      available: false,
      source: "missing",
      bytes: 0,
      sha256: "",
    };
  }

  const candidates = [
    targetArch === hostTargetArch() && process.env.DROST_STUDIO_ACP_BINARY
      ? { path: process.env.DROST_STUDIO_ACP_BINARY, source: "env-override" }
      : null,
    targetArch === hostTargetArch()
      ? { path: path.join(root, "runtime", "agent-core-acp"), source: "staged-runtime" }
      : null,
    {
      path: path.join(root, "runtime", targetArch, "agent-core-acp"),
      source: targetArch === hostTargetArch() ? "staged-runtime" : "staged-multiarch",
    },
    meta.rustTarget
      ? {
          path: path.join(
            home,
            "agents",
            "agent-core-rust",
            "target",
            meta.rustTarget,
            "release",
            "agent-core-acp",
          ),
          source: "rust-cross-release",
        }
      : null,
    targetArch === hostTargetArch()
      ? {
          path: path.join(
            home,
            "agents",
            "agent-core-rust",
            "target",
            "release",
            "agent-core-acp",
          ),
          source: "rust-release",
        }
      : null,
  ].filter(Boolean);

  for (const item of candidates) {
    if (isUsableBinary(item.path)) {
      const digest = binaryDigest(item.path);
      return {
        arch: targetArch,
        label: meta.label,
        path: item.path,
        packaged: item.source.startsWith("staged"),
        available: true,
        source: item.source,
        ...digest,
      };
    }
  }

  return {
    arch: targetArch,
    label: meta.label,
    path: path.join(root, "runtime", targetArch, "agent-core-acp"),
    packaged: false,
    available: false,
    source: "missing",
    bytes: 0,
    sha256: "",
  };
}

function listMultiArchRuntimes(options = {}) {
  return SUPPORTED_RUNTIME_TARGETS.map((t) =>
    resolveRuntimeForArch(t.arch, options),
  );
}

function resolveBundledRuntime(options = {}) {
  const host = resolveRuntimeForArch(hostTargetArch(), options);
  return {
    ...host,
    targets: listMultiArchRuntimes(options),
  };
}

module.exports = {
  SUPPORTED_RUNTIME_TARGETS,
  resolveBundledRuntime,
  resolveRuntimeForArch,
  listMultiArchRuntimes,
  normalizeRemoteTargetArch,
  hostTargetArch,
  isUsableBinary,
};
