import { copyFile, chmod, lstat, mkdir } from "node:fs/promises";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const targetDir = join(root, "runtime");
const targetBin = join(targetDir, "agent-core-acp");

// Keep build, test and package on the same binary. Updating it is explicit.
if (!process.env.DROST_STUDIO_ACP_SOURCE && existsSync(targetBin)) {
  if (!(await lstat(targetBin)).isFile()) throw Error("Invalid staged agent");
  console.log("Using staged runtime:", targetBin);
  process.exit(0);
}
const candidates = [
  process.env.DROST_STUDIO_ACP_SOURCE,
  join(homedir(), "agents/agent-core-rust/target/release/agent-core-acp"),
  join(homedir(), "agents/agent-core-rust/target/debug/agent-core-acp"),
].filter(Boolean);

let source = null;
for (const candidate of process.env.DROST_STUDIO_ACP_SOURCE
  ? candidates.slice(0, 1)
  : candidates) {
  if (existsSync(candidate) && (await lstat(candidate)).isFile()) {
    source = candidate;
    break;
  }
}

if (!source && process.env.DROST_STUDIO_ACP_SOURCE)
  throw Error("Invalid requested agent binary");
if (!source) {
  if (existsSync(targetBin) && (await lstat(targetBin)).isFile()) {
    console.log("Using existing staged runtime:", targetBin);
    process.exit(0);
  }
  throw new Error(
    "Could not locate agent-core-acp binary. Build it in ~/agents/agent-core-rust first.",
  );
}

await mkdir(targetDir, { recursive: true });
await copyFile(source, targetBin);
await chmod(targetBin, 0o755);
const stat = await lstat(targetBin);
console.log(
  `Staged agent-core-acp (${(stat.size / (1024 * 1024)).toFixed(1)} MiB) from ${source} -> ${targetBin}`,
);
