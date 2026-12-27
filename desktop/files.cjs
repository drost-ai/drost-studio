"use strict";

// Never let Electron interpret a workspace archive as a virtual directory.
const fs = process.versions.electron ? require("original-fs") : require("node:fs");
const { lstat, open, opendir } = fs.promises;
const path = require("node:path");
const { homedir } = require("node:os");
const { createHash } = require("node:crypto");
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
let active = 0;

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

async function workspace(cases, id) {
  check(typeof id === "string" && /^[a-zA-Z0-9_-]{1,64}$/.test(id));
  const doc = await cases.getCase(id);
  const root = doc?.config?.workspacePath;
  check(
    doc?.mode === "Coding" &&
      doc.id === id &&
      doc.config?.mode === "Coding" &&
      doc.config?.sourceType === "local_workspace" &&
      doc.sourceLabel === root &&
      path.sep === "/" &&
      typeof root === "string" &&
      root.startsWith("/") &&
      safe(root.slice(1)) &&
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
    if (process.versions.electron) {
      const { dialog } = require("electron");
      const choice = await dialog.showMessageBox({
        type: "question",
        message: "Allow read-only review of this Coding folder?",
        detail: `${root}\n\nStudio can preview and search local files and inspect local Git history for this session.`,
        buttons: ["Cancel", "Allow review"],
        defaultId: 0,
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

async function remoteFiles(cases, doc, op, rel, payload) {
  const root = doc?.config?.workspacePath;
  const machineId = doc?.config?.machineId;
  check(
    doc?.mode === "Coding" &&
      doc.config?.mode === "Coding" &&
      doc.config?.sourceType === "remote_workspace" &&
      Boolean(cases.machines) &&
      typeof root === "string" &&
      root.startsWith("/"),
    "Choose a folder in a Coding session first.",
  );
  if (op === "git" || op === "diff") {
    throw new ReviewError("Git history preview is only available for local folders.");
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

async function files(cases, id, op, payload = {}) {
  check(active < 5, "Review is busy. Try again shortly.");
  check(["list", "read", "search", "turn", "git", "diff"].includes(op));
  check(payload && typeof payload === "object" && !Array.isArray(payload));
  const rel = payload.path === undefined ? "" : payload.path;
  check((rel === "" && !["read", "diff"].includes(op)) || safe(rel));
  active++;
  try {
    check(typeof id === "string" && /^[a-zA-Z0-9_-]{1,64}$/.test(id));
    const peek = await cases.getCase(id);
    if (
      peek?.mode === "Coding" &&
      peek?.config?.machineId &&
      peek.config.machineId !== "local" &&
      peek?.config?.sourceType === "remote_workspace"
    ) {
      return await remoteFiles(cases, peek, op, rel, payload);
    }
    const ws = await workspace(cases, id);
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
    }
  } catch (err) {
    if (err instanceof ReviewError) throw err;
    throw new ReviewError(err.code === "ENOENT" ? missing : unavailable);
  } finally {
    active--;
  }
}
module.exports = { files };
