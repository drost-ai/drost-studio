import {
  chmod,
  copyFile,
  lstat,
  mkdir,
  readFile,
  rename,
  rm,
  writeFile,
} from "node:fs/promises";
import { existsSync } from "node:fs";
import { createHash } from "node:crypto";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(
  process.env.DROST_STUDIO_ROOT_OVERRIDE ||
    join(dirname(fileURLToPath(import.meta.url)), ".."),
);
const targetDir = join(root, "runtime");
const manifestPath = join(targetDir, "manifest.json");
const manifest = JSON.parse(await readFile(manifestPath, "utf8"));

const hostArch = `${process.platform === "darwin" ? "darwin" : process.platform}-${process.arch}`;
const targetBin = join(targetDir, "drost-core");

function sha256Hex(buffer) {
  return createHash("sha256").update(buffer).digest("hex");
}

async function isNonEmptyFile(filePath) {
  if (!filePath || !existsSync(filePath)) return false;
  try {
    const st = await lstat(filePath);
    return st.isFile() && st.size > 0;
  } catch {
    return false;
  }
}

async function stageAtomically(destPath, buffer) {
  await mkdir(dirname(destPath), { recursive: true });
  const tmpPath = `${destPath}.tmp-${process.pid}`;
  try {
    await writeFile(tmpPath, buffer, { mode: 0o755 });
    await chmod(tmpPath, 0o755);
    await rename(tmpPath, destPath);
  } catch (err) {
    await rm(tmpPath, { force: true }).catch(() => {});
    throw err;
  }
}

// Explicit local override for developer testing
if (process.env.DROST_STUDIO_ACP_SOURCE) {
  const custom = process.env.DROST_STUDIO_ACP_SOURCE;
  if (!(await isNonEmptyFile(custom))) {
    throw new Error("Invalid requested drost-core binary in DROST_STUDIO_ACP_SOURCE");
  }
  await mkdir(targetDir, { recursive: true });
  await copyFile(custom, targetBin);
  await chmod(targetBin, 0o755);
  const st = await lstat(targetBin);
  console.log(
    `Staged drost-core (${(st.size / (1024 * 1024)).toFixed(1)} MiB) from ${custom} -> ${targetBin}`,
  );
  process.exit(0);
}

// Fast path when host & multi-arch binaries are already staged locally
const archEntries = Object.entries(manifest.targets || {});
const allStagedPresent =
  (await isNonEmptyFile(targetBin)) &&
  (
    await Promise.all(
      archEntries.map(([arch]) =>
        isNonEmptyFile(join(targetDir, arch, "drost-core")),
      ),
    )
  ).every(Boolean);

if (allStagedPresent && !process.env.DROST_CORE_FORCE_DOWNLOAD) {
  console.log("Using staged runtime:", targetBin);
  process.exit(0);
}

const releaseBaseUrl = (
  process.env.DROST_CORE_RELEASE_BASE_URL ||
  `https://github.com/${manifest.repository}/releases/download/${manifest.releaseTag}`
).replace(/\/+$/, "");

const home = process.env.DROST_STUDIO_HOME_OVERRIDE || homedir();

for (const [arch, meta] of archEntries) {
  const archDest = join(targetDir, arch, "drost-core");
  if ((await isNonEmptyFile(archDest)) && !process.env.DROST_CORE_FORCE_DOWNLOAD) {
    continue;
  }

  // 1. Check sibling local Rust build checkout first (core developer machine)
  const localCandidates = !process.env.DROST_CORE_FORCE_DOWNLOAD
    ? [
        meta.rustTarget
          ? join(
              home,
              "agents/agent-core-rust/target",
              meta.rustTarget,
              "release/drost-core",
            )
          : null,
        arch === hostArch
          ? join(home, "agents/agent-core-rust/target/release/drost-core")
          : null,
      ].filter(Boolean)
    : [];

  let stagedFromLocal = false;
  for (const candidate of localCandidates) {
    if (await isNonEmptyFile(candidate)) {
      await mkdir(dirname(archDest), { recursive: true });
      await copyFile(candidate, archDest);
      await chmod(archDest, 0o755);
      console.log(`Staged ${arch} drost-core from local build: ${candidate}`);
      stagedFromLocal = true;
      break;
    }
  }
  if (stagedFromLocal) continue;

  // 2. Option A: Download prebuilt binary from public GitHub Release and verify pinned SHA-256
  const downloadUrl = `${releaseBaseUrl}/${meta.asset}`;
  console.log(`Downloading ${meta.asset} (${arch}) from ${downloadUrl}…`);
  const res = await fetch(downloadUrl, { redirect: "follow" });
  if (!res.ok) {
    throw new Error(
      `Failed to download ${meta.asset} from ${downloadUrl} (HTTP ${res.status}). Build drost-core locally or ensure GitHub Release ${manifest.releaseTag} is published.`,
    );
  }
  const bytes = Buffer.from(await res.arrayBuffer());
  const actualSha = sha256Hex(bytes);
  if (meta.sha256 && actualSha !== meta.sha256) {
    throw new Error(
      `SHA-256 mismatch for ${meta.asset}: expected ${meta.sha256}, got ${actualSha}`,
    );
  }
  await stageAtomically(archDest, bytes);
  console.log(
    `Verified & staged ${arch} drost-core (${(bytes.length / (1024 * 1024)).toFixed(1)} MiB, sha256:${actualSha.slice(0, 12)}…)`,
  );
}

// Ensure host runtime/drost-core matches runtime/<hostArch>/drost-core
const hostArchBin = join(targetDir, hostArch, "drost-core");
if (await isNonEmptyFile(hostArchBin)) {
  await copyFile(hostArchBin, targetBin);
  await chmod(targetBin, 0o755);
  console.log("Using staged runtime:", targetBin);
} else if (!(await isNonEmptyFile(targetBin))) {
  throw new Error(
    `No drost-core binary available for host target "${hostArch}".`,
  );
}
