"use strict";

// Never let Electron interpret a workspace archive as a virtual directory.
const fs = process.versions.electron ? require("original-fs") : require("node:fs");
const { lstat, open, opendir } = fs.promises;
const path = require("node:path");
const { homedir } = require("node:os");
const { createHash } = require("node:crypto");
const { spawn } = require("node:child_process");
const { inflate } = require("node:zlib");
const unzip = require("node:util").promisify(inflate);

const MAX_FILE = 128 * 1024;
const MAX_LINES = 4000;
const invalid = "Select a visible file or folder inside this Coding workspace.";
const unavailable =
  "This item is unavailable. Links, private files and special files are excluded.";
const tooLarge = "Preview is limited to 128 KiB and 4,000 lines per file.";
const missing = "This item is no longer here. It may have moved or been deleted.";
const noGit = "No supported local Git repository in this folder.";
const grants = new WeakMap();
const nativeFolders = new WeakMap();
let active = 0;

function canonicalMacRoot(rawRoot) {
  if (
    process.platform === "darwin" &&
    typeof rawRoot === "string" &&
    /^\/(?:var|tmp)\//.test(rawRoot)
  ) {
    return `/private${rawRoot}`;
  }
  return rawRoot;
}

function grantNativeFolder(cases, folderPath) {
  if (!cases || typeof folderPath !== "string" || !folderPath.startsWith("/")) {
    return;
  }
  let set = nativeFolders.get(cases);
  if (!set) {
    set = new Set();
    nativeFolders.set(cases, set);
  }
  const clean = folderPath.replace(/\/+$/, "") || "/";
  set.add(clean);
  set.add(canonicalMacRoot(clean));
}

class ReviewError extends Error {}
function check(ok, message = invalid) {
  if (!ok) throw new ReviewError(message);
}

function sensitive(text) {
  return /-----BEGIN [^\r\n]{0,80}PRIVATE KEY|\b(?:AKIA|ASIA)[A-Z0-9]{16}\b|\b(?:sk-|gh[pousr]_|github_pat_|xox[baprs]-)[\w-]{10,}|\bbearer\s+\S{6,}|:\/\/[^\s/:@]+:[^\s/@]+@|(?:password|passwd|secret|token|api[-_]?key|access[-_]?key|authorization|private[-_]?key)["']?\s*[:=]\s*["']?[^\s"',;)}]{2,}/i.test(
    text,
  );
}

function visible(name) {
  if (!name || name.length > 255 || !name.isWellFormed()) return false;
  const n = name.normalize("NFKC");
  return (
    n === n.trim() &&
    !n.startsWith(".") &&
    !/[\p{Cc}\p{Cf}\\/:\u2028\u2029\ufffd]/u.test(n) &&
    !/^(?:node_modules|target|dist|build|__pycache__|vendor|coverage|id_(rsa|dsa|ecdsa|ed25519).*|authorized_keys|known_hosts|kubeconfig|netrc|npmrc|shadow|passwd|auth\.json|keys?\.json|cookies?(?:\.txt|\.json)?|env(?:\..*)?)$/i.test(
      n,
    ) &&
    !/(?:credentials?|secrets?|passwords?|passwd|private[-_ ]?keys?|api[-_ ]?keys?|tokens?|keychain|keystore|service[-_ ]?account|wallet|\.asar|\.(?:pem|p12|pfx|key|der|jks|kdbx|gpg|asc|ovpn|crt|cer|db|sqlite|env)(?:\.|$))/i.test(
      n,
    ) &&
    !sensitive(n)
  );
}
function safe(relative) {
  return (
    typeof relative === "string" &&
    relative.length <= 1024 &&
    relative.split("/").length <= 20 &&
    relative.split("/").every(visible)
  );
}
function same(a, b) {
  return a.ino === b.ino && a.dev === b.dev;
}
async function rootStat(root) {
  let current = "",
    stat;
  for (const part of root.slice(1).split("/")) {
    current += "/" + part;
    stat = await lstat(current, { bigint: true });
    check(stat.isDirectory(), "Choose a Coding folder without symbolic links.");
  }
  return stat;
}

function isManagedEngagementRoot(cases, root) {
  if (typeof root !== "string" || !root.startsWith("/")) return false;
  const baseHome =
    typeof cases?.getHomeDir === "function" ? cases.getHomeDir() : homedir();
  if (typeof baseHome !== "string" || !baseHome.startsWith("/")) return false;
  const engagementsBase = canonicalMacRoot(
    path.join(baseHome, ".drost-studio", "engagements"),
  ).replace(/\/+$/, "");
  if (!root.startsWith(engagementsBase + "/")) return false;
  const rel = root.slice(engagementsBase.length + 1).replace(/\/+$/, "");
  return /^[a-z0-9][a-z0-9-]{2,96}$/.test(rel);
}

async function workspace(cases, id) {
  check(typeof id === "string" && /^[a-zA-Z0-9_-]{1,64}$/.test(id));
  const doc = await cases.getCase(id);
  const rawRoot = doc?.config?.workspacePath;
  const validCodingLocal =
    doc?.mode === "Coding" &&
    doc.config?.mode === "Coding" &&
    doc.config?.sourceType === "local_workspace" &&
    doc.sourceLabel === rawRoot;
  const validFieldLocal =
    (doc?.mode === "Red" || doc?.mode === "Blue") &&
    doc.config?.mode === doc.mode &&
    (!doc.config?.machineId || doc.config.machineId === "local") &&
    typeof rawRoot === "string" &&
    rawRoot.length > 0;
  const root = canonicalMacRoot(rawRoot);
  const managedEngagement =
    doc?.mode === "Red" && isManagedEngagementRoot(cases, root);
  check(
    (validCodingLocal || validFieldLocal) &&
      doc.id === id &&
      path.sep === "/" &&
      typeof root === "string" &&
      root.startsWith("/") &&
      (managedEngagement || safe(root.slice(1))) &&
      root.toLowerCase() !== homedir().toLowerCase() &&
      !/^\/(?:users|home|private|volumes)$/i.test(root) &&
      !/^\/(?:dev|sys|proc|net|Network|etc|System|Library|bin|sbin|usr)(?:\/|$)/i.test(root),
    "Choose a local project folder in a Coding session first.",
  );

  // Setup also supports typed paths. A case alone is not proof of a native
  // selection. Confirm in the main process, never from a renderer flag.
  if (!grants.has(cases)) grants.set(cases, new Map());
  const allowed = grants.get(cases);
  let grant = allowed.get(id);
  if (!grant || grant.root !== root) {
    const cleanRoot = root.replace(/\/+$/, "") || "/";
    const nativelyChosen =
      managedEngagement || nativeFolders.get(cases)?.has(cleanRoot) === true;
    if (process.versions.electron && !nativelyChosen) {
      const { dialog } = require("electron");
      const choice = await dialog.showMessageBox({
        type: "question",
        message: "Allow read-only review of this Coding folder?",
        detail: `${root}\n\nStudio can preview and search local files and inspect local Git history for this session.`,
        buttons: ["Cancel", "Allow review"],
        defaultId: 1,
        cancelId: 0,
        noLink: true,
      });
      check(choice.response === 1, "Folder access was not granted. Refresh to try again.");
    }
    grant = { root, stat: await rootStat(root) };
    allowed.set(id, grant);
  }
  if (!same(grant.stat, await rootStat(root))) {
    allowed.delete(id);
    throw new ReviewError("The workspace folder changed. Refresh to confirm the new folder.");
  }
  return { ...grant, doc, remaining: 8 * 1024 * 1024, deadline: performance.now() + 4500 };
}

// Inspect each component without following links. Pin the final file by
// descriptor, check identity on both sides of I/O, and reject crossed mounts.
async function inspect(ws, rel) {
  check(performance.now() < ws.deadline, "Review timed out. Try a smaller folder.");
  let file = ws.root;
  let stat = await lstat(file, { bigint: true });
  check(same(ws.stat, stat) && stat.isDirectory(), unavailable);
  for (const part of rel ? rel.split("/") : []) {
    check(
      stat.isDirectory() && part && part !== "." && part !== ".." && !part.includes("\\"),
      unavailable,
    );
    file += "/" + part;
    stat = await lstat(file, { bigint: true });
    check(
      stat.dev === ws.stat.dev && (stat.isDirectory() || (stat.isFile() && stat.nlink === 1n)),
      unavailable,
    );
  }
  return { file, stat };
}
function unchanged(before, after) {
  check(
    same(before, after) && before.ctimeNs === after.ctimeNs,
    "Item changed during review. Refresh to try again.",
  );
}
async function bytes(ws, rel, max = MAX_FILE) {
  const { file, stat } = await inspect(ws, rel);
  check(stat.isFile(), unavailable);
  check(stat.size <= BigInt(max), tooLarge);
  const size = Number(stat.size);
  ws.remaining -= size;
  check(ws.remaining >= 0, "Review limit reached. Try a smaller folder.");
  const { O_RDONLY, O_NOFOLLOW, O_NONBLOCK } = fs.constants;
  // Darwin O_NOFOLLOW_ANY also rejects links in ancestor components.
  const handle = await open(
    file,
    O_RDONLY | O_NONBLOCK | (process.platform === "darwin" ? 0x20000000 : O_NOFOLLOW),
  );
  try {
    unchanged(stat, await handle.stat({ bigint: true }));
    unchanged(stat, (await inspect(ws, rel)).stat);
    const data = Buffer.alloc(size);
    const { bytesRead } = await handle.read(data, 0, size, 0);
    check(bytesRead === size, unavailable);
    unchanged(stat, await handle.stat({ bigint: true }));
    unchanged(stat, (await inspect(ws, rel)).stat);
    return data;
  } finally {
    await handle.close();
  }
}
function text(data) {
  const binary = "Only UTF-8 text files can be previewed.";
  let value;
  try {
    value = new TextDecoder("utf-8", { fatal: true }).decode(data);
  } catch {
    throw new ReviewError(binary);
  }
  check(!/[\x00-\x08\x0b\x0e-\x1f\x7f]/.test(value), binary);
  check(!sensitive(value), "This text may contain credentials and is hidden.");
  const lines = value.replace(/\r\n?/g, "\n").split("\n");
  check(lines.length <= MAX_LINES, tooLarge);
  return lines;
}

async function list(ws, rel, limit = 300) {
  const { file, stat } = await inspect(ws, rel);
  check(stat.isDirectory(), unavailable);
  const entries = [];
  const dir = await opendir(file, { bufferSize: 16 });
  let scanned = 0;
  try {
    unchanged(stat, (await inspect(ws, rel)).stat);
    while (scanned < limit) {
      const ent = await dir.read();
      if (!ent) break;
      scanned++;
      const child = rel ? `${rel}/${ent.name}` : ent.name;
      if (!visible(ent.name) || !safe(child) || !(ent.isDirectory() || ent.isFile())) continue;
      try {
        const item = (await inspect(ws, child)).stat;
        entries.push({ path: child, name: ent.name, folder: item.isDirectory() });
      } catch {
        /* Inaccessible or changed. */
      }
    }
    unchanged(stat, (await inspect(ws, rel)).stat);
  } finally {
    await dir.close();
  }
  entries.sort((a, b) => Number(b.folder) - Number(a.folder) || a.name.localeCompare(b.name));
  return { entries, scanned, limited: scanned === limit };
}

async function search(ws, rel, query) {
  check(
    typeof query === "string" && query.length <= 120 && query.trim() && !/[\r\n\0]/.test(query),
    "Enter a single line of up to 120 characters.",
  );
  const needle = query.toLowerCase();
  const queue = [rel],
    hits = [];
  let limited = false,
    scanned = 0,
    count = 0,
    dirs = 0;
  while (queue.length) {
    if (++dirs > 48 || scanned >= 1200 || performance.now() >= ws.deadline) {
      limited = true;
      break;
    }
    const folder = queue.shift();
    let batch;
    try {
      batch = await list(ws, folder, Math.min(300, 1200 - scanned));
    } catch (error) {
      if (folder === rel) throw error;
      limited = true;
      continue;
    }
    scanned += batch.scanned;
    limited ||= batch.limited;
    for (const entry of batch.entries) {
      if (entry.folder) {
        queue.push(entry.path);
        continue;
      }
      if (count >= 240 || ws.remaining <= 0 || performance.now() >= ws.deadline)
        return { hits, limited: true, count };
      let lines;
      try {
        lines = text(await bytes(ws, entry.path));
      } catch {
        continue;
      }
      count++;
      for (const [index, line] of lines.entries()) {
        const pos = line.toLowerCase().indexOf(needle);
        if (pos < 0) continue;
        hits.push({
          path: entry.path,
          line: index + 1,
          excerpt: line.slice(Math.max(0, pos - 38), pos + needle.length + 64).trim(),
        });
        if (hits.length === 80) return { hits, limited: true, count };
      }
    }
  }
  return { hits, limited, count };
}

async function turn(ws, runId) {
  check(typeof runId === "string" && runId.length <= 128);
  const run = ws.doc.runs.find((r) => r.id === runId);
  check(run, "This turn is no longer available.");
  const calls = run.toolCalls || [];
  const items = new Map();
  let limited = calls.length > 200;
  for (const call of calls.slice(-200)) {
    if (call.locations?.length > 12) limited = true;
    const input = call.input;
    const paths = [
      ...(Array.isArray(call.locations) ? call.locations.slice(0, 12) : []),
      input?.file_path,
      input?.path,
      input?.filePath,
      input?.old_path,
      input?.new_path,
    ];
    const action = /edit|write|move|delete|patch|create/i.test(`${call.kind} ${call.name}`)
      ? "Edit"
      : /read/i.test(`${call.kind} ${call.name}`)
        ? "Read"
        : "Tool";
    for (const raw of paths) {
      if (typeof raw !== "string" || raw.length > 2048) continue;
      const rel = raw.startsWith(ws.root + "/")
        ? raw.slice(ws.root.length + 1)
        : raw.replace(/^\.\//, "");
      if (!safe(rel)) continue;
      if (items.size >= 80) {
        limited = true;
        break;
      }
      if (!items.has(rel)) items.set(rel, new Set());
      items.get(rel).add(action);
    }
  }
  const entries = [];
  for (const [rel, actions] of items) {
    const item = { path: rel, action: [...actions].join(" · "), missing: false };
    try {
      if (!(await inspect(ws, rel)).stat.isFile()) continue;
    } catch (e) {
      if (e.code !== "ENOENT") continue;
      item.missing = true;
    }
    entries.push(item);
  }
  return { entries, limited };
}

// Optional Git reader: no subprocess, configuration, index refresh, filters,
// remotes, hooks or alternate object stores. Only SHA-1 loose objects reachable
// from the local HEAD. Never accept a ref, revision or object ID over IPC.
const oid = /^[0-9a-f]{40}$/;
const sha1 = (data) => createHash("sha1").update(data).digest("hex");
async function head(ws) {
  const ref = (await bytes(ws, ".git/HEAD", 512)).toString().trim();
  if (oid.test(ref)) return { branch: "Detached HEAD", hash: ref };
  check(ref.startsWith("ref: refs/heads/"), noGit);
  const branch = ref.slice("ref: refs/heads/".length);
  check(safe(branch) && /^[\w./-]+$/.test(branch), noGit);
  let hash;
  try {
    hash = (await bytes(ws, `.git/refs/heads/${branch}`, 64)).toString().trim();
  } catch (e) {
    if (e.code !== "ENOENT") throw e;
    const refs = await bytes(ws, ".git/packed-refs").catch(() => null);
    hash = refs
      ?.toString()
      .split("\n")
      .find((line) => line.slice(40) === ` refs/heads/${branch}`)
      ?.slice(0, 40);
    if (!hash) return { branch, hash: null };
  }
  check(oid.test(hash), noGit);
  return { branch, hash };
}
async function object(ws, hash, type) {
  check(oid.test(hash), noGit);
  const packed = await bytes(
    ws,
    `.git/objects/${hash.slice(0, 2)}/${hash.slice(2)}`,
    MAX_FILE + 1024,
  );
  const data = await unzip(packed, { maxOutputLength: MAX_FILE + 32 });
  const end = data.indexOf(0),
    body = data.subarray(end + 1);
  check(
    sha1(data) === hash &&
      body.length <= MAX_FILE &&
      end > 0 &&
      data.subarray(0, end).toString() === `${type} ${body.length}`,
    noGit,
  );
  return body;
}
async function commit(ws, hash) {
  const value = (await object(ws, hash, "commit")).toString();
  const end = value.indexOf("\n\n");
  const [tree, parent] = value.slice(0, end).split("\n", 2);
  check(end > 0 && /^tree [0-9a-f]{40}$/.test(tree), noGit);
  const subject = value.slice(end + 2).split("\n", 1)[0];
  return {
    tree: tree.slice(5),
    parent: /^parent [0-9a-f]{40}$/.test(parent) ? parent.slice(7) : null,
    subject: sensitive(subject)
      ? "Subject hidden"
      : subject.replace(/[\p{Cc}\p{Cf}]/gu, "").slice(0, 140),
  };
}
async function tree(ws, hash) {
  const data = await object(ws, hash, "tree");
  const items = [];
  for (let i = 0; i < data.length;) {
    const end = data.indexOf(0, i);
    check(end > i && end + 21 <= data.length && items.length < 1000, noGit);
    const entry = data.toString("utf8", i, end);
    const split = entry.indexOf(" "),
      name = entry.slice(split + 1),
      mode = entry.slice(0, split);
    if (visible(name) && ["40000", "100644", "100755"].includes(mode)) {
      items.push({ name, folder: mode === "40000", hash: data.toString("hex", end + 1, end + 21) });
    }
    i = end + 21;
  }
  return items;
}
async function git(ws) {
  const info = await head(ws).catch(() => null);
  check(info, noGit);
  const changes = [],
    history = [];
  const result = { ...info, changes, history, checked: 0, partial: false };
  if (!info.hash) return result;
  const queue = [];
  let hash = info.hash;
  for (let i = 0; hash && i < 10; i++) {
    const c = await commit(ws, hash).catch(() => null);
    if (!c) break;
    if (!i) queue.push({ prefix: "", hash: c.tree });
    history.push({ hash: hash.slice(0, 8), subject: c.subject });
    hash = c.parent;
  }
  let dirs = 0,
    visited = 0;
  while (queue.length) {
    if (++dirs > 48) {
      result.partial = true;
      break;
    }
    const next = queue.shift();
    const entries = await tree(ws, next.hash).catch(() => null);
    if (!entries) {
      result.partial = true;
      continue;
    }
    for (const item of entries) {
      if (++visited > 300 || ws.remaining <= 0 || performance.now() >= ws.deadline)
        return { ...result, partial: true };
      const rel = next.prefix + item.name;
      if (!safe(rel)) continue;
      if (item.folder) {
        queue.push({ prefix: rel + "/", hash: item.hash });
        continue;
      }
      try {
        const data = await bytes(ws, rel);
        text(data);
        if (sha1(Buffer.concat([Buffer.from(`blob ${data.length}\0`), data])) !== item.hash)
          changes.push({ path: rel, status: "Modified" });
      } catch (error) {
        if (error.code === "ENOENT") changes.push({ path: rel, status: "Deleted" });
        else {
          result.partial = true;
          continue;
        }
      }
      result.checked++;
    }
  }
  return result;
}
async function diff(ws, rel) {
  let before, hash;
  try {
    hash = (await head(ws)).hash;
    let current = (await commit(ws, hash)).tree;
    const parts = rel.split("/");
    for (const [i, name] of parts.entries()) {
      const item = (await tree(ws, current)).find((x) => x.name === name);
      check(item && item.folder === i < parts.length - 1);
      current = item.hash;
    }
    before = await object(ws, current, "blob");
  } catch {
    throw new ReviewError("No readable loose Git version of this path at HEAD.");
  }
  const after = await bytes(ws, rel).catch((e) => {
    if (e.code === "ENOENT") return null;
    throw e;
  });
  return { hash: hash.slice(0, 8), before: text(before), after: after ? text(after) : [] };
}

function isMarkdownPath(relPath) {
  return /\.(?:md|mdx|markdown|mdown|mkd)$/i.test(relPath);
}

function safeDecodeURI(value) {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function parseFileLinkTarget(rawInput) {
  check(
    typeof rawInput === "string" &&
      rawInput.trim().length > 0 &&
      rawInput.length <= 2048 &&
      !/[\x00-\x1f\x7f]/.test(rawInput),
    "Select a valid file reference.",
  );
  let trimmed = rawInput.trim();
  if (trimmed.startsWith("<") && trimmed.endsWith(">")) {
    trimmed = trimmed.slice(1, -1).trim();
  }
  if (/^sandbox:/i.test(trimmed)) {
    trimmed = trimmed.slice("sandbox:".length);
  } else if (/^file:\/\//i.test(trimmed)) {
    let parsed;
    try {
      parsed = new URL(trimmed);
    } catch {
      throw new ReviewError("Invalid file URL.");
    }
    check(
      !parsed.hostname || parsed.hostname.toLowerCase() === "localhost",
      "Network file shares cannot be opened.",
    );
    trimmed = `${parsed.pathname}${parsed.hash || ""}`;
  } else if (/^[a-z][a-z0-9+.-]*:/i.test(trimmed)) {
    const schemeRest = trimmed.slice(trimmed.indexOf(":") + 1);
    if (!/^\d+(?::\d+|-\d+)?$/.test(schemeRest)) {
      throw new ReviewError("External links are not opened as workspace files.");
    }
  }

  let hash = "";
  const hashIdx = trimmed.indexOf("#");
  if (hashIdx >= 0) {
    hash = trimmed.slice(hashIdx);
    trimmed = trimmed.slice(0, hashIdx);
  }
  const queryIdx = trimmed.indexOf("?");
  if (queryIdx >= 0) {
    trimmed = trimmed.slice(0, queryIdx);
  }

  let decodedPath = safeDecodeURI(trimmed).trim();
  if (!decodedPath.startsWith("/") && decodedPath.includes("\\")) {
    decodedPath = decodedPath.replaceAll("\\", "/");
  }

  let line;
  let column;
  let endLine;
  let anchor;

  const posSuffix = /:(\d+)(?::(\d+)|-(\d+))?$/.exec(decodedPath);
  if (posSuffix) {
    decodedPath = decodedPath.slice(0, -posSuffix[0].length);
    const l = Number.parseInt(posSuffix[1], 10);
    const c = posSuffix[2] ? Number.parseInt(posSuffix[2], 10) : undefined;
    const e = posSuffix[3] ? Number.parseInt(posSuffix[3], 10) : undefined;
    if (l > 0) line = l;
    if (c && c > 0) column = c;
    if (l > 0 && e && e >= l) endLine = e;
  }

  if (hash) {
    const hashPos = /^#L(\d+)(?:C(\d+))?(?:-L?(\d+)(?:C\d+)?)?$/i.exec(hash);
    if (hashPos) {
      if (!line) {
        const l = Number.parseInt(hashPos[1], 10);
        const c = hashPos[2] ? Number.parseInt(hashPos[2], 10) : undefined;
        const e = hashPos[3] ? Number.parseInt(hashPos[3], 10) : undefined;
        if (l > 0) line = l;
        if (c && c > 0) column = c;
        if (l > 0 && e && e >= l) endLine = e;
      }
    } else if (hash.length > 1) {
      anchor = safeDecodeURI(hash.slice(1)).trim();
    }
  }

  const wantsDirectory = decodedPath.length > 1 && decodedPath.endsWith("/");
  const cleanPath =
    decodedPath === "/" ? "/" : decodedPath.replace(/\/+$/, "");
  check(cleanPath.length > 0, "Select a valid file path.");

  return {
    rawPath: cleanPath,
    wantsDirectory,
    ...(line ? { line } : {}),
    ...(column ? { column } : {}),
    ...(endLine ? { endLine } : {}),
    ...(anchor ? { anchor } : {}),
  };
}

function normalizeBaseDir(rawBase) {
  if (typeof rawBase !== "string" || !rawBase.trim()) return "";
  const cleaned = rawBase.trim().replaceAll("\\", "/").replace(/^\/+|\/+$/g, "");
  if (!cleaned || cleaned === ".") return "";
  return safe(cleaned) ? cleaned : "";
}

function collapseRelativeSegments(baseDir, relInput) {
  const combined = baseDir ? `${baseDir}/${relInput}` : relInput;
  const out = [];
  for (const seg of combined.split("/")) {
    if (!seg || seg === ".") continue;
    if (seg === "..") {
      if (out.length === 0) return null;
      out.pop();
    } else {
      out.push(seg);
    }
  }
  return out.join("/");
}

function stripRepeatedRootSuffix(relPath, rootPath) {
  if (!relPath || relPath.startsWith("/")) return null;
  const pathSegs = relPath.split("/").filter(Boolean);
  const rootSegs = rootPath.split("/").filter(Boolean);
  for (let count = Math.min(rootSegs.length, pathSegs.length - 1); count > 0; count--) {
    const prefix = rootSegs.slice(-count);
    if (prefix.every((seg, idx) => seg === pathSegs[idx])) {
      const rest = pathSegs.slice(count).join("/");
      return rest || null;
    }
  }
  return null;
}

function rankWorkspaceCandidate(entryPath, baseDir) {
  const inBase =
    baseDir && (entryPath === baseDir || entryPath.startsWith(baseDir + "/"))
      ? 0
      : 1;
  const depth = entryPath.split("/").length;
  return [inBase, depth, entryPath.length];
}

function compareCandidateRank(a, b, baseDir) {
  const ra = rankWorkspaceCandidate(a, baseDir);
  const rb = rankWorkspaceCandidate(b, baseDir);
  return (
    ra[0] - rb[0] ||
    ra[1] - rb[1] ||
    ra[2] - rb[2] ||
    a.localeCompare(b)
  );
}

function pickWorkspaceEntryMatch(queryPath, entries, baseDir, wantsDirectory) {
  const clean = queryPath.replace(/^\.\//, "").replace(/\/+$/, "");
  if (!clean || clean.includes("..")) return null;
  const pool = entries.filter((e) =>
    wantsDirectory ? e.folder : !e.folder,
  );
  if (!clean.includes("/")) {
    const exact = pool
      .filter((e) => e.name === clean)
      .map((e) => e.path)
      .sort((a, b) => compareCandidateRank(a, b, baseDir));
    if (exact.length > 0) return exact[0];
    const folded = clean.toLowerCase();
    const ci = pool
      .filter((e) => e.name.toLowerCase() === folded)
      .map((e) => e.path)
      .sort((a, b) => compareCandidateRank(a, b, baseDir));
    return ci.length === 1 ? ci[0] : null;
  }
  const suffix = `/${clean}`;
  const exactSuffix = pool
    .filter((e) => e.path === clean || e.path.endsWith(suffix))
    .map((e) => e.path)
    .sort((a, b) => compareCandidateRank(a, b, baseDir));
  if (exactSuffix.length > 0) return exactSuffix[0];
  const lowerClean = clean.toLowerCase();
  const lowerSuffix = `/${lowerClean}`;
  const ciSuffix = pool
    .filter(
      (e) =>
        e.path.toLowerCase() === lowerClean ||
        e.path.toLowerCase().endsWith(lowerSuffix),
    )
    .map((e) => e.path)
    .sort((a, b) => compareCandidateRank(a, b, baseDir));
  return ciSuffix.length === 1 ? ciSuffix[0] : null;
}

async function collectLocalWorkspaceEntries(ws) {
  const queue = [""];
  const out = [];
  let dirs = 0;
  let scanned = 0;
  while (queue.length > 0 && dirs < 80 && scanned < 2400 && performance.now() < ws.deadline) {
    const dirRel = queue.shift();
    dirs++;
    let batch;
    try {
      batch = await list(ws, dirRel, Math.min(300, 2400 - scanned));
    } catch {
      continue;
    }
    scanned += batch.scanned;
    for (const ent of batch.entries) {
      out.push(ent);
      if (ent.folder) queue.push(ent.path);
    }
  }
  return out;
}

function resolveCandidateRelPaths(parsed, rootPath, homePath, baseDir) {
  let raw = parsed.rawPath;
  if (raw === "~" || raw.startsWith("~/")) {
    check(homePath && homePath.startsWith("/"), "Home path is unavailable.");
    raw = raw === "~" ? homePath : `${homePath.replace(/\/+$/, "")}/${raw.slice(2)}`;
  }
  if (raw.startsWith("/")) {
    const normalized =
      canonicalMacRoot(path.posix.normalize(raw).replace(/\/+$/, "")) || "/";
    const cleanRoot = canonicalMacRoot(rootPath.replace(/\/+$/, ""));
    check(
      normalized === cleanRoot || normalized.startsWith(cleanRoot + "/"),
      "That path is outside this session’s workspace folder.",
    );
    const rel = normalized === cleanRoot ? "" : normalized.slice(cleanRoot.length + 1);
    return { exactOnly: true, candidates: [rel] };
  }

  const candidates = [];
  const pushUnique = (val) => {
    if (val !== null && val !== undefined && !candidates.includes(val)) {
      candidates.push(val);
    }
  };
  const explicitRel = raw.startsWith("./") || raw.startsWith("../");
  if (baseDir) {
    const fromBase = collapseRelativeSegments(baseDir, raw);
    if (fromBase === null && raw.startsWith("../")) {
      throw new ReviewError("That relative link points outside this workspace folder.");
    }
    pushUnique(fromBase);
  }
  if (!explicitRel || !baseDir) {
    const fromRoot = collapseRelativeSegments("", raw);
    if (fromRoot === null && raw.startsWith("../")) {
      throw new ReviewError("That relative link points outside this workspace folder.");
    }
    pushUnique(fromRoot);
    if (fromRoot) {
      pushUnique(stripRepeatedRootSuffix(fromRoot, rootPath));
    }
  }
  return { exactOnly: false, candidates };
}

async function resolveLocalFileTarget(ws, payload) {
  const parsed = parseFileLinkTarget(payload.target);
  const baseDir = normalizeBaseDir(payload.baseDir);
  const cleanRoot = ws.root.replace(/\/+$/, "");
  const projectName = ws.doc.projectName || path.posix.basename(cleanRoot) || "workspace";
  const { exactOnly, candidates } = resolveCandidateRelPaths(
    parsed,
    cleanRoot,
    homedir(),
    baseDir,
  );

  let matchedRel = null;
  let matchedFolder = false;

  for (const cand of candidates) {
    if (cand === "") {
      matchedRel = "";
      matchedFolder = true;
      break;
    }
    if (!safe(cand)) continue;
    try {
      const info = await inspect(ws, cand);
      if (parsed.wantsDirectory && !info.stat.isDirectory()) continue;
      matchedRel = cand;
      matchedFolder = info.stat.isDirectory();
      break;
    } catch {
      /* try next candidate */
    }
  }

  if (matchedRel === null && !exactOnly && !parsed.rawPath.startsWith("../")) {
    const lookupQuery = stripRepeatedRootSuffix(parsed.rawPath, cleanRoot) || parsed.rawPath;
    const allEntries = await collectLocalWorkspaceEntries(ws);
    const found = pickWorkspaceEntryMatch(
      lookupQuery,
      allEntries,
      baseDir,
      parsed.wantsDirectory,
    );
    if (found && safe(found)) {
      const info = await inspect(ws, found);
      matchedRel = found;
      matchedFolder = info.stat.isDirectory();
    }
  }

  check(matchedRel !== null, missing);

  if (matchedFolder) {
    return {
      kind: "directory",
      relPath: matchedRel,
      fullPath: matchedRel ? `${cleanRoot}/${matchedRel}` : cleanRoot,
      rootPath: cleanRoot,
      projectName,
      name: matchedRel ? path.posix.basename(matchedRel) : path.posix.basename(cleanRoot),
      isRemote: false,
      machineLabel: "Local Machine",
    };
  }

  const data = await bytes(ws, matchedRel);
  const lines = text(data);
  return {
    kind: "file",
    relPath: matchedRel,
    fullPath: `${cleanRoot}/${matchedRel}`,
    rootPath: cleanRoot,
    projectName,
    name: path.posix.basename(matchedRel),
    lines,
    size: data.length,
    isMarkdown: isMarkdownPath(matchedRel),
    isRemote: false,
    machineLabel: "Local Machine",
    ...(parsed.line ? { line: parsed.line } : {}),
    ...(parsed.column ? { column: parsed.column } : {}),
    ...(parsed.endLine ? { endLine: parsed.endLine } : {}),
    ...(parsed.anchor ? { anchor: parsed.anchor } : {}),
  };
}

function resolveArtifactFallback(doc, rawTarget) {
  if (!doc || !Array.isArray(doc.revisions) || doc.revisions.length === 0) {
    return null;
  }
  const parsed = parseFileLinkTarget(rawTarget);
  const baseName = path.posix.basename(parsed.rawPath);
  const orderedRevs = [...doc.revisions].sort((a, b) =>
    a.revision === doc.currentRevision
      ? -1
      : b.revision === doc.currentRevision
        ? 1
        : b.revision - a.revision,
  );
  for (const snap of orderedRevs) {
    for (const art of snap.artifacts || []) {
      if (
        art &&
        typeof art.name === "string" &&
        typeof art.preview === "string" &&
        (art.name === parsed.rawPath ||
          art.name === baseName ||
          art.name.toLowerCase() === baseName.toLowerCase())
      ) {
        const cleanLines = art.preview.replace(/\r\n?/g, "\n").split("\n");
        return {
          kind: "file",
          relPath: art.name,
          fullPath: `${snap.sourceLabel || "Evidence"}/${art.name}`,
          rootPath: "",
          projectName: doc.projectName || doc.title || "Evidence",
          name: path.posix.basename(art.name),
          lines: cleanLines,
          size: art.bytes || Buffer.byteLength(art.preview, "utf8"),
          isMarkdown: isMarkdownPath(art.name),
          isRemote: false,
          isArtifact: true,
          machineLabel: `Frozen E${snap.revision}`,
          ...(parsed.line ? { line: parsed.line } : {}),
          ...(parsed.column ? { column: parsed.column } : {}),
          ...(parsed.endLine ? { endLine: parsed.endLine } : {}),
          ...(parsed.anchor ? { anchor: parsed.anchor } : {}),
        };
      }
    }
  }
  return null;
}

const MACOS_EDITOR_BUNDLES = [
  { id: "cursor", label: "Cursor", appName: "Cursor.app", gotoFlag: true },
  {
    id: "vscode",
    label: "VS Code",
    appName: "Visual Studio Code.app",
    gotoFlag: true,
  },
  { id: "zed", label: "Zed", appName: "Zed.app", gotoFlag: false },
  { id: "windsurf", label: "Windsurf", appName: "Windsurf.app", gotoFlag: true },
  {
    id: "sublime",
    label: "Sublime Text",
    appName: "Sublime Text.app",
    gotoFlag: false,
  },
  { id: "xcode", label: "Xcode", appName: "Xcode.app", gotoFlag: false },
];

function findMacAppBundle(appName) {
  for (const dir of ["/Applications", path.join(homedir(), "Applications")]) {
    const candidate = path.join(dir, appName);
    try {
      if (fs.statSync(candidate).isDirectory()) return candidate;
    } catch {
      /* not installed here */
    }
  }
  return null;
}

function listAvailableLocalEditors() {
  const editors = [];
  if (process.platform === "darwin") {
    for (const item of MACOS_EDITOR_BUNDLES) {
      if (findMacAppBundle(item.appName)) {
        editors.push({ id: item.id, label: item.label, kind: "editor" });
      }
    }
    editors.push({ id: "textedit", label: "TextEdit", kind: "editor" });
    editors.push({ id: "finder", label: "Reveal in Finder", kind: "finder" });
  } else {
    editors.push({ id: "finder", label: "Show in Folder", kind: "finder" });
  }
  return editors;
}

async function openLocalFileExternal(ws, rel, payload) {
  const editorId = String(payload.editor || "finder");
  const { file, stat } = await inspect(ws, rel);
  if (editorId === "finder") {
    if (process.versions.electron) {
      require("electron").shell.showItemInFolder(file);
    }
    return { opened: true, editor: "finder" };
  }
  check(stat.isFile(), "Only regular workspace text files can be opened in an editor.");
  // Verify UTF-8 text & credential exclusion before passing to external editor
  text(await bytes(ws, rel));
  check(process.platform === "darwin", "External editor launch is only supported on macOS.");

  let openArgs;
  if (editorId === "textedit") {
    openArgs = ["-t", file];
  } else {
    const spec = MACOS_EDITOR_BUNDLES.find((b) => b.id === editorId);
    check(spec, "Unsupported editor selection.");
    const bundlePath = findMacAppBundle(spec.appName);
    check(bundlePath, `${spec.label} is not installed in Applications.`);
    const line = Number.isInteger(payload.line) && payload.line > 0 ? payload.line : 0;
    const col = Number.isInteger(payload.column) && payload.column > 0 ? payload.column : 1;
    openArgs =
      spec.gotoFlag && line > 0
        ? ["-a", bundlePath, "--args", "-g", `${file}:${line}:${col}`]
        : ["-a", bundlePath, file];
  }

  await new Promise((resolve, reject) => {
    const child = spawn("/usr/bin/open", openArgs, {
      cwd: homedir(),
      detached: true,
      stdio: "ignore",
    });
    child.once("error", reject);
    child.once("spawn", () => {
      child.unref();
      resolve();
    });
  });
  return { opened: true, editor: editorId };
}

async function saveCopyDialog(data, fileName, win) {
  check(
    process.versions.electron,
    "Saving a file copy requires the Studio desktop window.",
  );
  const { dialog } = require("electron");
  const safeBase = path.posix.basename(fileName || "file.txt") || "file.txt";
  const result = await dialog.showSaveDialog(win || undefined, {
    title: "Save file copy",
    defaultPath: safeBase,
  });
  if (result.canceled || !result.filePath) {
    return { saved: false, filePath: null };
  }
  await fs.promises.writeFile(result.filePath, data);
  return { saved: true, filePath: result.filePath };
}

async function remoteFiles(cases, doc, op, rel, payload, win) {
  const root = doc?.config?.workspacePath;
  const machineId = doc?.config?.machineId;
  const validRemoteMode =
    (doc?.mode === "Coding" &&
      doc.config?.mode === "Coding" &&
      doc.config?.sourceType === "remote_workspace") ||
    ((doc?.mode === "Red" || doc?.mode === "Blue") &&
      doc.config?.mode === doc.mode);
  check(
    validRemoteMode &&
      Boolean(cases.machines) &&
      typeof root === "string" &&
      root.startsWith("/"),
    "Choose a folder in a Coding session first.",
  );
  if (op === "git" || op === "diff") {
    throw new ReviewError("Git history preview is only available for local folders.");
  }
  if (op === "editors") {
    return { isRemote: true, editors: [] };
  }
  if (op === "openExternal") {
    throw new ReviewError(
      "Remote SSH files live on the remote machine. Copy the remote path or save a local copy instead.",
    );
  }
  if (op === "saveCopy") {
    const data = await cases.machines
      .readRemoteFileBytes(machineId, root, rel, MAX_FILE)
      .catch((e) => {
        if (e.code === "TOO_LARGE") throw new ReviewError(tooLarge);
        if (e.code === "ENOENT") throw new ReviewError(missing);
        throw new ReviewError(unavailable);
      });
    text(data);
    return saveCopyDialog(data, rel, win);
  }
  if (op === "resolve") {
    const parsed = parseFileLinkTarget(payload.target);
    const baseDir = normalizeBaseDir(payload.baseDir);
    const cleanRoot = root.replace(/\/+$/, "");
    const machine = cases.machines.getMachine?.(machineId) || null;
    const machineLabel =
      machine?.label || doc.config?.machineLabel || machineId || "Remote VM";
    const remoteHome = machine?.remoteHome || "";
    const projectName =
      doc.projectName || path.posix.basename(cleanRoot) || "workspace";
    const { exactOnly, candidates } = resolveCandidateRelPaths(
      parsed,
      cleanRoot,
      remoteHome,
      baseDir,
    );

    let matchedRel = null;
    let matchedFolder = false;

    for (const cand of candidates) {
      if (cand === "") {
        matchedRel = "";
        matchedFolder = true;
        break;
      }
      if (!safe(cand)) continue;
      if (typeof cases.machines.statRemoteWorkspaceEntry === "function") {
        const kind = await cases.machines
          .statRemoteWorkspaceEntry(machineId, cleanRoot, cand)
          .catch(() => null);
        if (!kind) continue;
        if (parsed.wantsDirectory && kind !== "directory") continue;
        matchedRel = cand;
        matchedFolder = kind === "directory";
        break;
      } else if (!parsed.wantsDirectory) {
        try {
          const probe = await cases.machines.readRemoteFileBytes(
            machineId,
            cleanRoot,
            cand,
            MAX_FILE,
          );
          const lines = text(probe);
          return {
            kind: "file",
            relPath: cand,
            fullPath: `${cleanRoot}/${cand}`,
            rootPath: cleanRoot,
            projectName,
            name: path.posix.basename(cand),
            lines,
            size: probe.length,
            isMarkdown: isMarkdownPath(cand),
            isRemote: true,
            machineLabel,
            ...(parsed.line ? { line: parsed.line } : {}),
            ...(parsed.column ? { column: parsed.column } : {}),
            ...(parsed.endLine ? { endLine: parsed.endLine } : {}),
            ...(parsed.anchor ? { anchor: parsed.anchor } : {}),
          };
        } catch (e) {
          if (e.code === "TOO_LARGE") throw new ReviewError(tooLarge);
        }
      }
    }

    if (
      matchedRel === null &&
      !exactOnly &&
      !parsed.rawPath.startsWith("../") &&
      typeof cases.machines.findRemoteWorkspaceFiles === "function"
    ) {
      const lookupQuery =
        stripRepeatedRootSuffix(parsed.rawPath, cleanRoot) || parsed.rawPath;
      const remoteEntries = await cases.machines.findRemoteWorkspaceFiles(
        machineId,
        cleanRoot,
        visible,
        1200,
      );
      const found = pickWorkspaceEntryMatch(
        lookupQuery,
        remoteEntries,
        baseDir,
        parsed.wantsDirectory,
      );
      if (found && safe(found)) {
        matchedRel = found;
        const entry = remoteEntries.find((e) => e.path === found);
        matchedFolder = Boolean(entry?.folder);
      }
    }

    check(matchedRel !== null, missing);
    if (matchedFolder) {
      return {
        kind: "directory",
        relPath: matchedRel,
        fullPath: matchedRel ? `${cleanRoot}/${matchedRel}` : cleanRoot,
        rootPath: cleanRoot,
        projectName,
        name: matchedRel
          ? path.posix.basename(matchedRel)
          : path.posix.basename(cleanRoot),
        isRemote: true,
        machineLabel,
      };
    }

    const data = await cases.machines
      .readRemoteFileBytes(machineId, cleanRoot, matchedRel, MAX_FILE)
      .catch((e) => {
        if (e.code === "TOO_LARGE") throw new ReviewError(tooLarge);
        if (e.code === "ENOENT") throw new ReviewError(missing);
        throw new ReviewError(unavailable);
      });
    return {
      kind: "file",
      relPath: matchedRel,
      fullPath: `${cleanRoot}/${matchedRel}`,
      rootPath: cleanRoot,
      projectName,
      name: path.posix.basename(matchedRel),
      lines: text(data),
      size: data.length,
      isMarkdown: isMarkdownPath(matchedRel),
      isRemote: true,
      machineLabel,
      ...(parsed.line ? { line: parsed.line } : {}),
      ...(parsed.column ? { column: parsed.column } : {}),
      ...(parsed.endLine ? { endLine: parsed.endLine } : {}),
      ...(parsed.anchor ? { anchor: parsed.anchor } : {}),
    };
  }
  if (op === "list") {
    return cases.machines.listRemoteFiles(machineId, root, rel, visible);
  }
  if (op === "read") {
    const data = await cases.machines
      .readRemoteFileBytes(machineId, root, rel, MAX_FILE)
      .catch((e) => {
        if (e.code === "TOO_LARGE") throw new ReviewError(tooLarge);
        if (e.code === "ENOENT") throw new ReviewError(missing);
        throw new ReviewError(unavailable);
      });
    return { lines: text(data), size: data.length };
  }
  if (op === "search") {
    const q = payload.query;
    check(
      typeof q === "string" && q.length <= 120 && q.trim() && !/[\r\n\0]/.test(q),
      "Enter a single line of up to 120 characters.",
    );
    const needle = q.toLowerCase();
    const batch = await cases.machines.listRemoteFiles(machineId, root, rel, visible);
    const hits = [];
    let count = 0;
    for (const entry of batch.entries) {
      if (entry.folder) continue;
      if (count >= 40) return { hits, limited: true, count };
      let lines;
      try {
        const data = await cases.machines.readRemoteFileBytes(
          machineId,
          root,
          entry.path,
          MAX_FILE,
        );
        lines = text(data);
      } catch {
        continue;
      }
      count++;
      for (const [idx, line] of lines.entries()) {
        const pos = line.toLowerCase().indexOf(needle);
        if (pos < 0) continue;
        hits.push({
          path: entry.path,
          line: idx + 1,
          excerpt: line.slice(Math.max(0, pos - 38), pos + needle.length + 64).trim(),
        });
        if (hits.length === 80) return { hits, limited: true, count };
      }
    }
    return { hits, limited: batch.limited, count };
  }
  if (op === "turn") {
    check(typeof payload.runId === "string" && payload.runId.length <= 128);
    const run = doc.runs.find((r) => r.id === payload.runId);
    check(run, "This turn is no longer available.");
    const calls = run.toolCalls || [];
    const items = new Map();
    for (const call of calls.slice(-200)) {
      const input = call.input;
      const paths = [
        ...(Array.isArray(call.locations) ? call.locations.slice(0, 12) : []),
        input?.file_path,
        input?.path,
        input?.filePath,
      ];
      const action = /edit|write|move|delete|patch|create/i.test(
        `${call.kind} ${call.name}`,
      )
        ? "Edit"
        : /read/i.test(`${call.kind} ${call.name}`)
          ? "Read"
          : "Tool";
      for (const raw of paths) {
        if (typeof raw !== "string" || raw.length > 2048) continue;
        const cleanRel = raw.startsWith(root + "/")
          ? raw.slice(root.length + 1)
          : raw.replace(/^\.\//, "");
        if (!safe(cleanRel) || items.size >= 80) continue;
        if (!items.has(cleanRel)) items.set(cleanRel, new Set());
        items.get(cleanRel).add(action);
      }
    }
    return {
      entries: [...items].map(([p, actions]) => ({
        path: p,
        action: [...actions].join(" · "),
        missing: false,
      })),
      limited: calls.length > 200,
    };
  }
}

async function files(cases, id, op, payload = {}, win) {
  check(active < 5, "Review is busy. Try again shortly.");
  check(
    [
      "list",
      "read",
      "search",
      "turn",
      "git",
      "diff",
      "resolve",
      "editors",
      "openExternal",
      "saveCopy",
    ].includes(op),
  );
  check(payload && typeof payload === "object" && !Array.isArray(payload));
  const rel = payload.path === undefined ? "" : payload.path;
  if (!["resolve", "editors"].includes(op) && !(op === "saveCopy" && payload.artifact)) {
    check(
      (rel === "" && !["read", "diff", "openExternal", "saveCopy"].includes(op)) ||
        safe(rel),
    );
  }
  active++;
  try {
    check(typeof id === "string" && /^[a-zA-Z0-9_-]{1,64}$/.test(id));
    const peek = await cases.getCase(id);
    if (op === "saveCopy" && payload.artifact) {
      const art = resolveArtifactFallback(peek, rel);
      check(art, missing);
      const rawBuf = Buffer.from(art.lines.join("\n"), "utf8");
      check(!sensitive(rawBuf.toString("utf8")), "This text may contain credentials and is hidden.");
      return await saveCopyDialog(rawBuf, art.name, win);
    }
    if (
      peek?.config?.machineId &&
      peek.config.machineId !== "local" &&
      (peek?.config?.sourceType === "remote_workspace" ||
        ((peek?.mode === "Red" || peek?.mode === "Blue") &&
          peek?.config?.mode === peek.mode &&
          peek?.config?.workspacePath))
    ) {
      try {
        return await remoteFiles(cases, peek, op, rel, payload, win);
      } catch (err) {
        if (op === "resolve") {
          const fallback = resolveArtifactFallback(peek, payload.target);
          if (fallback) return fallback;
        }
        throw err;
      }
    }
    if (
      op === "resolve" &&
      (peek?.mode === "Red" || peek?.mode === "Blue") &&
      !peek?.config?.workspacePath
    ) {
      const fallback = resolveArtifactFallback(peek, payload.target);
      check(fallback, missing);
      return fallback;
    }
    if (op === "editors") {
      return { isRemote: false, editors: listAvailableLocalEditors() };
    }
    let ws;
    try {
      ws = await workspace(cases, id);
    } catch (err) {
      if (op === "resolve") {
        const fallback = resolveArtifactFallback(peek, payload.target);
        if (fallback) return fallback;
      }
      throw err;
    }
    switch (op) {
      case "list":
        return await list(ws, rel);
      case "read": {
        const data = await bytes(ws, rel);
        return { lines: text(data), size: data.length };
      }
      case "search":
        return await search(ws, rel, payload.query);
      case "turn":
        return await turn(ws, payload.runId);
      case "git":
        return await git(ws);
      case "diff":
        return await diff(ws, rel);
      case "resolve":
        return await resolveLocalFileTarget(ws, payload);
      case "openExternal":
        return await openLocalFileExternal(ws, rel, payload);
      case "saveCopy": {
        const data = await bytes(ws, rel);
        text(data);
        return await saveCopyDialog(data, rel, win);
      }
    }
  } catch (err) {
    if (err instanceof ReviewError) throw err;
    throw new ReviewError(err.code === "ENOENT" ? missing : unavailable);
  } finally {
    active--;
  }
}
module.exports = { files, parseFileLinkTarget, grantNativeFolder };
