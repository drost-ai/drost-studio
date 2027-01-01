import { build as bundleJS } from "vite";
import { packager } from "@electron/packager";
import {
  mkdir,
  mkdtemp,
  readFile,
  writeFile,
  copyFile,
  readdir,
  rename,
  rm,
  lstat,
} from "node:fs/promises";
import { existsSync } from "node:fs";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { join, dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";

async function sha256File(filePath) {
  const buf = await readFile(filePath);
  return createHash("sha256").update(buf).digest("hex");
}

// Stage an explicit allowlist. Never package the checkout, old Vite chunks, or developer files.
assert.equal(process.platform, "darwin", "Build the Mac distribution on macOS");
process.chdir(fileURLToPath(new URL("..", import.meta.url)));

const meta = JSON.parse(await readFile("package.json", "utf8"));
const { name, productName, version, main } = meta;
const release = resolve("release");
await mkdir(release, { recursive: true });
const build = await mkdtemp(join(release, "build-"));
const stage = join(build, "stage");
await mkdir(stage);
await writeFile(
  join(stage, "package.json"),
  JSON.stringify({ name, productName, version, main, private: true }),
);

const html = await readFile("dist/index.html", "utf8");
const assets = Array.from(
  html.matchAll(/(?:src|href)="\.\/(assets\/[\w.-]+\.(?:js|css))"/g),
  (m) => `dist/${m[1]}`,
);
assert(
  assets.some((file) => file.endsWith(".js")) &&
    assets.some((file) => file.endsWith(".css")),
);

// Use the staged Drost Core runtime binary inside studio/runtime/drost-core
const rust = resolve("runtime/drost-core");
assert(
  existsSync(rust) && (await lstat(rust)).isFile(),
  "Run `npm run sync:runtime` to stage drost-core before packaging Studio",
);

await bundleJS({
  configFile: false,
  publicDir: false,
  ssr: { noExternal: true },
  build: {
    ssr: "desktop/acp.mjs",
    target: "node22",
    outDir: join(stage, "desktop"),
    emptyOutDir: false,
    rolldownOptions: { output: { entryFileNames: "acp.mjs" } },
  },
});

for (const [dep, notice] of [
  ["@agentclientprotocol/sdk", "ACP-SDK"],
  ["zod", "Zod"],
]) {
  await copyFile(
    join("node_modules", dep, "LICENSE"),
    join(stage, `LICENSE-${notice}.txt`),
  );
}

const files = [
  main,
  "desktop/host.cjs",
  "desktop/preload.cjs",
  "desktop/runtime-resolver.cjs",
  "desktop/llm-relay.cjs",
  "desktop/ssh.cjs",
  "desktop/store.cjs",
  "desktop/credentials.cjs",
  "desktop/providers.cjs",
  "desktop/profiles.cjs",
  "desktop/evidence.cjs",
  "desktop/red-prompt.cjs",
  "desktop/cases.cjs",
  "desktop/repository.cjs",
  "desktop/review.cjs",
  "desktop/files.cjs",
  "desktop/catalog.cjs",
  "desktop/threads.cjs",
  "desktop/transfer.cjs",
  "dist/index.html",
  "dist/hex.svg",
  "dist/grain.svg",
  ...assets,
];

for (const folder of ["fonts", "notices"]) {
  for (const file of await readdir(`public/${folder}`)) {
    if (/^[\w.-]+\.(woff2|txt)$/.test(file)) {
      files.push(`dist/${folder}/${file}`);
    }
  }
}

for (const file of files) {
  assert((await lstat(file)).isFile(), `Missing required build file: ${file}`);
  const target = join(stage, file);
  await mkdir(dirname(target), { recursive: true });
  await copyFile(file, target);
}

// Stage multi-arch drost-core binaries for automatic remote SSH provisioning
const runtimesStage = join(build, "runtimes");
for (const arch of ["darwin-arm64", "linux-x64", "linux-arm64"]) {
  const archSrc = resolve("runtime", arch, "drost-core");
  if (existsSync(archSrc) && (await lstat(archSrc)).isFile()) {
    const archDstDir = join(runtimesStage, arch);
    await mkdir(archDstDir, { recursive: true });
    const archDst = join(archDstDir, "drost-core");
    await copyFile(archSrc, archDst);
  }
}

const [folder] = await packager({
  dir: stage,
  out: join(build, "packaged"),
  platform: "darwin",
  arch: process.arch,
  name: productName,
  appBundleId: "ai.drost.studio",
  appVersion: version,
  electronVersion:
    meta.dependencies?.electron || meta.devDependencies?.electron,
  icon: resolve("desktop/Studio.icns"),
  asar: true,
  prune: false,
  overwrite: false,
  extraResource: [
    rust,
    ...(existsSync(runtimesStage) ? [runtimesStage] : []),
    ...["LICENSE", "LICENSES.chromium.html"].map((n) =>
      resolve("node_modules/electron/dist", n),
    ),
  ],
});

const bundle = join(folder, `${productName}.app`);
// Local ad-hoc signature only. Does not use a developer account or contact Apple.
execFileSync(
  "/usr/bin/codesign",
  ["--force", "--deep", "--sign", "-", "--timestamp=none", bundle],
  { stdio: "inherit" },
);
execFileSync("/usr/bin/codesign", ["--verify", "--deep", "--strict", bundle], {
  stdio: "inherit",
});

// Atomically swap the canonical release bundle in-place so an open process
// keeps its existing mmap'd asar inode while new launches get the fresh build.
const primary = join(release, `${productName} ${version}.app`);
if (existsSync(primary)) {
  await rename(primary, join(build, "replaced.app"));
}
await rename(bundle, primary);
console.log("Verified local bundle:", primary);

// Build compressed macOS .dmg installer with /Applications drag-and-drop symlink
const dmgStage = join(build, "dmg-root");
await mkdir(dmgStage, { recursive: true });
execFileSync("/usr/bin/ditto", [primary, join(dmgStage, `${productName}.app`)]);
execFileSync("/bin/ln", ["-s", "/Applications", join(dmgStage, "Applications")]);
const dmgName = `Drost-Studio-${version}-${process.arch}.dmg`;
const dmgPath = join(release, dmgName);
if (existsSync(dmgPath)) {
  await rm(dmgPath, { force: true });
}
execFileSync(
  "/usr/bin/hdiutil",
  [
    "create",
    "-volname",
    `${productName} ${version}`,
    "-srcfolder",
    dmgStage,
    "-ov",
    "-format",
    "UDZO",
    dmgPath,
  ],
  { stdio: "inherit" },
);
assert(
  existsSync(dmgPath) && (await lstat(dmgPath)).isFile(),
  "Failed to create macOS DMG installer",
);
console.log("Verified macOS DMG:", dmgPath);

// Assemble ready-to-upload GitHub Release bundle (DMG + multi-arch drost-core binaries + SHA256SUMS.txt + RELEASE_NOTES.md)
const tag = `v${version}`;
const ghReleaseDir = join(release, tag);
await rm(ghReleaseDir, { recursive: true, force: true });
await mkdir(ghReleaseDir, { recursive: true });

const releaseAssets = [{ src: dmgPath, name: dmgName }];
for (const arch of ["darwin-arm64", "linux-x64", "linux-arm64"]) {
  const archSrc = resolve("runtime", arch, "drost-core");
  if (existsSync(archSrc) && (await lstat(archSrc)).isFile()) {
    releaseAssets.push({ src: archSrc, name: `drost-core-${arch}` });
  }
}

const checksumLines = [];
for (const item of releaseAssets) {
  const dst = join(ghReleaseDir, item.name);
  await copyFile(item.src, dst);
  const digest = await sha256File(dst);
  checksumLines.push(`${digest}  ${item.name}`);
}
await writeFile(
  join(ghReleaseDir, "SHA256SUMS.txt"),
  checksumLines.join("\n") + "\n",
  "utf8",
);

const releaseNotes = [
  `# Drost Studio ${version}`,
  "",
  "Universal desktop workspace for **Red**, **Blue**, and **Coding** cybersecurity agents — powered by **Drost Core (`drost-core`)** over **ACP v1** across local machines and remote **OpenSSH** VMs.",
  "",
  "## Highlights in `" + version + "`",
  "- **1-Click Autonomous Red Agent · Web App Engagements:** Built-in offensive web penetration testing methodology, automatic `Target URL` scoping & session auto-titling, and structured authentication onboarding (`Unauthenticated`, `Username & Password`, `Bearer / API Token`, `JWT / JSON Token`, `Session Cookies`, `Custom Headers`, and staged `./auth/*` token files).",
  "- **Per-Engagement Sandboxed Workspaces:** Every Red engagement runs inside its own isolated `0700` directory under `~/.drost-studio/engagements/<target>-<id>` locally or on a remote OpenSSH VM.",
  "- **Zero-Secret `ssh -R` Remote Execution & Multi-Arch `drost-core` Provisioning:** Bundles `darwin-arm64`, `linux-x64` (static musl), and `linux-arm64` (static musl) `drost-core` runtimes with automatic SHA-256-verified remote staging and loopback LLM relay (API keys never touch remote hosts).",
  "- **Coding Agent & Universal Autonomy:** Run `Supervised`, `Auto-accept edits`, or `Full autonomy` across local and remote SSH repositories with CommonMark/GFM streaming, chronological work trace folds, and docked file previews.",
  "- **Configurable Model Token & Compaction Limits:** Per-provider presets (`128K`, `200K`, `256K`, `1M` context; `16K`–`128K` max output) with automatic **80% context compaction**, transient provider retries, settled tool-round preservation, and redacted actionable diagnostics.",
  "- **Full Multi-Turn & Post-Stop Session Continuity:** Live ACP session retention across operator Stop & autonomy toggles, durable native `session/load` disk persistence across app restarts (locally and over OpenSSH), and tool-aware history reconstruction across model switches and branches.",
  "",
  "## macOS Installation Note (Ad-Hoc Build)",
  `1. Open \`${dmgName}\` and drag **Drost Studio.app** to \`/Applications\`.`,
  "2. Because `" +
    version +
    "` is ad-hoc signed prior to Apple Developer ID notarization, clear macOS quarantine once before first launch:",
  "   ```sh",
  '   xattr -cr "/Applications/Drost Studio.app"',
  "   ```",
  "",
  "## Release Assets & Checksums",
  "- `" + dmgName + "` — macOS Apple Silicon (`arm64`) installer (bundles all 3 `drost-core` targets)",
  "- `drost-core-darwin-arm64`, `drost-core-linux-x64`, `drost-core-linux-arm64` — standalone prebuilt `drost-core` ACP v1 binaries fetched automatically by `npm run sync:runtime` when building from source",
  "- `SHA256SUMS.txt` — SHA-256 checksums for all release artifacts",
  "",
].join("\n");
await writeFile(join(ghReleaseDir, "RELEASE_NOTES.md"), releaseNotes, "utf8");
console.log("Prepared GitHub Release assets:", ghReleaseDir);

await rm(build, { recursive: true, force: true });
