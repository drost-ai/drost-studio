import { execFileSync, spawn } from "node:child_process";
import { existsSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const electronDir = join(root, "node_modules", "electron");
const installScript = join(electronDir, "install.js");
const pathTxt = join(electronDir, "path.txt");

if (!existsSync(installScript)) {
  console.error("Electron package is not installed. Run `npm install` first.");
  process.exit(1);
}

// If npm skipped postinstall scripts (e.g. ignore-scripts=true or allowScripts),
// run Electron's idempotent binary installer automatically.
if (!existsSync(pathTxt)) {
  console.log("Downloading Electron runtime binary…");
  execFileSync(process.execPath, [installScript], {
    cwd: electronDir,
    stdio: "inherit",
  });
}

if (process.platform === "linux") {
  const sandboxPath = join(electronDir, "dist", "chrome-sandbox");
  if (existsSync(sandboxPath)) {
    const st = statSync(sandboxPath);
    const hasSetuidRoot = st.uid === 0 && (st.mode & 0o4755) === 0o4755;
    if (!hasSetuidRoot) {
      // Check if Ubuntu 24.04+ AppArmor unprivileged userns restriction is active
      let restrictedUserns = false;
      try {
        const val = execFileSync(
          "/sbin/sysctl",
          ["-n", "kernel.apparmor_restrict_unprivileged_userns"],
          { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] },
        ).trim();
        restrictedUserns = val === "1";
      } catch {
        /* sysctl key not present on older kernels */
      }
      if (restrictedUserns) {
        console.error(
          [
            "",
            "Ubuntu AppArmor requires setuid root on Electron's sandbox helper.",
            "Run this once, then run `npm start` again:",
            "",
            `  sudo chown root:root ${JSON.stringify(sandboxPath)} && sudo chmod 4755 ${JSON.stringify(sandboxPath)}`,
            "",
          ].join("\n"),
        );
        process.exit(1);
      }
    }
  }
}

const electronBinary = (await import("electron")).default;
const child = spawn(String(electronBinary), [".", ...process.argv.slice(2)], {
  cwd: root,
  stdio: "inherit",
});
child.on("exit", (code, signal) => {
  if (signal) process.kill(process.pid, signal);
  process.exit(code ?? 0);
});
