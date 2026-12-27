const fs = require("node:fs/promises");
const { constants } = require("node:fs");
const crypto = require("node:crypto");
const magic = Buffer.from("DROST05\n");
const max = 128 * 1024 * 1024;
function pack(cases, storage) {
  if (!storage.isEncryptionAvailable())
    throw Error("OS-protected backup is unavailable.");
  const documents = cases.listCases().map(({ id }) => {
    const { native, pendingPermissions, ...d } = cases.doc(id);
    return d;
  });
  const plain = JSON.stringify({ version: 1, documents });
  if (Buffer.byteLength(plain) > max / 2)
    throw Error("Workspace exceeds the 64 MiB single-backup limit.");
  const data = Buffer.concat([magic, storage.encryptString(plain)]);
  if (data.length > max)
    throw Error("Encrypted workspace exceeds the backup limit.");
  return data;
}
function unpack(buffer, storage) {
  if (
    buffer.length > max ||
    !buffer.subarray(0, magic.length).equals(magic) ||
    !storage.isEncryptionAvailable()
  )
    throw Error("Select a Studio backup from this OS account.");
  let doc;
  try {
    const json = storage.decryptString(buffer.subarray(magic.length));
    if (Buffer.byteLength(json) > max / 2) throw Error("Backup too large.");
    doc = JSON.parse(json);
  } catch {
    throw Error("Unable to open the backup with this OS account.");
  }
  if (
    doc?.version !== 1 ||
    !Array.isArray(doc.documents) ||
    new Set(doc.documents.map((d) => d?.id)).size !== doc.documents.length ||
    doc.documents.some(
      (d) =>
        !d ||
        typeof d.id !== "string" ||
        !d.id ||
        typeof d.title !== "string" ||
        !Array.isArray(d.audit) ||
        !Array.isArray(d.findings) ||
        !["Coding", "Red", "Blue"].includes(d.mode) ||
        !d.profile?.display ||
        (d.queue !== undefined && !Array.isArray(d.queue)) ||
        !Array.isArray(d.runs) ||
        !d.config ||
        !d.profile ||
        !Array.isArray(d.revisions) ||
        !d.revisions.some((s) => s?.revision === d.currentRevision),
    )
  )
    throw Error("Unsupported workspace backup.");
  return doc.documents;
}
function restore(cases, docs) {
  const ids = new Map();
  const map = (id) => {
    if (!ids.has(id)) ids.set(id, "thread-" + crypto.randomUUID());
    return ids.get(id);
  };
  const projects = cases.listProjects();
  cases.repo.transaction(() => {
    for (const original of docs) {
      const d = structuredClone(original);
      d.familyId = map(d.familyId || d.id);
      d.id = map(d.id);
      if (d.parentId) d.parentId = map(d.parentId);
      if (!projects.some((p) => p.id === d.projectId)) {
        d.projectId = null;
        d.projectName = "";
      }
      d.title = ("Restored · " + d.title).slice(0, 120);
      d.permissionMode = "default";
      d.archived = true;
      d.unread = false;
      d.pinned = false;
      d.snoozedUntil = null;
      d.queuePaused = true;
      // Retain queued text and attachments for review, never a dispatch binding.
      for (const item of d.queue || []) {
        delete item.route;
        delete item.consent;
      }
      if (d.queue?.length)
        d.queueError =
          "Restored messages are for review only. Copy them to a new draft before sending.";
      delete d.native;
      delete d.pendingPermissions;
      d.contextStart = d.runs.length;
      for (const r of d.runs) {
        if (r.status === "running") {
          r.status = "interrupted";
          r.error = "Restored from backup; not replayed.";
        }
        r.inherited = true;
      }
      d.audit.push({
        at: new Date().toISOString(),
        action: "thread.restored",
        detail:
          "Restored archived copy. Agent state and permissions were not transferred.",
      });
      cases._writeCaseFile(d);
    }
  });
  return docs.length;
}
async function transfer(cases, action, id, win) {
  const { dialog, safeStorage } = require("electron");
  if (action === "restore") {
    const result = await dialog.showOpenDialog(win, {
      title: "Open a backup from this OS account",
      properties: ["openFile"],
      filters: [{ name: "Studio backup", extensions: ["drostbackup"] }],
    });
    if (result.canceled) return "";
    const f = await fs.open(
      result.filePaths[0],
      constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
    );
    let docs;
    try {
      const stat = await f.stat();
      if (!stat.isFile() || stat.size > max)
        throw Error("Invalid or oversized backup.");
      docs = unpack(await f.readFile(), safeStorage);
    } finally {
      await f.close();
    }
    const ok = await dialog.showMessageBox(win, {
      type: "question",
      buttons: ["Cancel", "Restore copies"],
      message: `Restore ${docs.length} conversations to Archive?`,
      detail: "No existing work will change. No agents will be started.",
      cancelId: 0,
      defaultId: 0,
    });
    if (ok.response !== 1) return "";
    return `Restored ${restore(cases, docs)} archived copies.`;
  }
  if (!["backup", "export"].includes(action))
    throw Error("Unknown export type.");
  const backup = action === "backup";
  const result = await dialog.showSaveDialog(win, {
    title: backup
      ? "Save OS-account-protected conversations (excludes settings and keys)"
      : "Save unencrypted transcript — review before sharing",
    defaultPath: backup ? "Workspace.drostbackup" : "Transcript.md",
  });
  if (result.canceled) return "";
  let data;
  if (backup) data = pack(cases, safeStorage);
  else {
    const d = cases.doc(id);
    data = [
      `# ${d.title}`,
      ...d.runs.map(
        (r) =>
          `## ${r.startedAt} · ${r.model} · ${r.status} · E${r.revision}\n\n${r.question}\n\n---\n\n${r.answer}`,
      ),
    ].join("\n\n");
  }
  await fs.writeFile(result.filePath, data, { mode: 0o600, flag: "wx" });
  return backup ? "Encrypted conversation backup saved." : "Transcript saved.";
}
module.exports = { pack, unpack, restore, transfer };
