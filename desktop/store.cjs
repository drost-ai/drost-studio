const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");

const MAX_JSON_BYTES = 16 * 1024 * 1024;

function sortValue(value) {
  if (Array.isArray(value)) return value.map(sortValue);
  if (value && typeof value === "object" && value.constructor === Object) {
    const out = {};
    for (const key of Object.keys(value).sort()) {
      if (value[key] !== undefined) out[key] = sortValue(value[key]);
    }
    return out;
  }
  return value;
}

function canonicalJson(value) {
  return JSON.stringify(sortValue(value));
}

function sha256(input) {
  return crypto.createHash("sha256").update(input).digest("hex");
}

class HostStore {
  constructor(rootDir) {
    if (!rootDir || !path.isAbsolute(rootDir)) {
      throw new Error("HostStore requires an absolute root directory");
    }
    this.rootDir = rootDir;
    this.ensureDir("");
  }

  resolve(relPath = "") {
    const target = path.resolve(this.rootDir, relPath);
    if (target !== this.rootDir && !target.startsWith(this.rootDir + path.sep)) {
      throw new Error("Path escapes HostStore root");
    }
    return target;
  }

  ensureDir(relPath = "") {
    const dir = this.resolve(relPath);
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    try {
      fs.chmodSync(dir, 0o700);
    } catch {
      /* ignore on filesystems without chmod */
    }
    return dir;
  }

  exists(relPath) {
    try {
      return fs.statSync(this.resolve(relPath)).isFile();
    } catch {
      return false;
    }
  }

  readBytes(relPath, maxBytes = MAX_JSON_BYTES) {
    const target = this.resolve(relPath);
    const stat = fs.lstatSync(target);
    if (!stat.isFile() || stat.isSymbolicLink()) {
      throw new Error("Refusing to read non-regular file");
    }
    if (stat.size > maxBytes) {
      throw new Error("State file exceeds maximum size");
    }
    return fs.readFileSync(target);
  }

  readJson(relPath, fallback = null) {
    let raw;
    try {
      raw = this.readBytes(relPath);
    } catch (err) {
      if (err && err.code === "ENOENT") {
        return fallback === null ? null : structuredClone(fallback);
      }
      throw err;
    }
    return JSON.parse(raw.toString("utf8"));
  }

  writeBytes(relPath, buffer, keepBackup = true) {
    const target = this.resolve(relPath);
    const parent = path.dirname(target);
    fs.mkdirSync(parent, { recursive: true, mode: 0o700 });
    const tmp = `${target}.tmp.${process.pid}.${crypto.randomBytes(6).toString("hex")}`;
    const fd = fs.openSync(tmp, "wx", 0o600);
    try {
      fs.writeFileSync(fd, buffer);
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
    if (keepBackup && fs.existsSync(target)) {
      try {
        fs.copyFileSync(target, `${target}.bak`);
        fs.chmodSync(`${target}.bak`, 0o600);
      } catch {
        /* best effort backup */
      }
    }
    fs.renameSync(tmp, target);
    try {
      fs.chmodSync(target, 0o600);
    } catch {
      /* ignore */
    }
  }

  writeJson(relPath, value, keepBackup = true) {
    const text = JSON.stringify(value, null, 2) + "\n";
    this.writeBytes(relPath, Buffer.from(text, "utf8"), keepBackup);
  }
}

module.exports = { HostStore, canonicalJson, sha256 };
