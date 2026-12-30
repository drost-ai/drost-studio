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
import { execFileSync } from "node:child_process";
import { join, dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";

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

// Use the staged Rust runtime binary inside studio/runtime/agent-core-acp
const rust = resolve("runtime/agent-core-acp");
assert(
  existsSync(rust) && (await lstat(rust)).isFile(),
  "Run `npm run sync:runtime` to stage agent-core-acp before packaging Studio",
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

// Stage multi-arch agent-core-acp binaries for automatic remote SSH provisioning
const runtimesStage = join(build, "runtimes");
for (const arch of ["darwin-arm64", "linux-x64", "linux-arm64"]) {
  const archSrc = resolve("runtime", arch, "agent-core-acp");
  if (existsSync(archSrc) && (await lstat(archSrc)).isFile()) {
    const archDstDir = join(runtimesStage, arch);
    await mkdir(archDstDir, { recursive: true });
    const archDst = join(archDstDir, "agent-core-acp");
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
  electronVersion: meta.devDependencies.electron,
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
const dmgPath = join(release, `Drost-Studio-${version}-${process.arch}.dmg`);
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
console.log("Verified macOS DMG:", dmgPath);
