const fs = require("node:fs");
const path = require("node:path");
const { DatabaseSync } = require("node:sqlite");
const { types } = require("node:util");

const APPLICATION_ID = 0x44525354; // DRST, SQLite header offset 68
const { O_RDONLY, O_RDWR, O_CREAT, O_EXCL, O_NOFOLLOW } = fs.constants;

function checkedPath(file, directory = false) {
  const stat = fs.lstatSync(file, { throwIfNoEntry: false });
  if (stat && !(directory ? stat.isDirectory() : stat.isFile() && stat.nlink === 1)) {
    throw new Error(`Refusing symlink or unsafe thread repository path: ${path.basename(file)}`);
  }
  return stat;
}

function openDatabase(store) {
  // Only these fixed HostStore paths are used. In particular, no project path,
  // attachment name, case id or path from the legacy index is ever opened.
  if (!checkedPath(store.rootDir, true)) throw new Error("Missing HostStore root");
  checkedPath(store.resolve("workspace"), true);
  const workspace = store.ensureDir("workspace");
  if (process.platform !== "win32" && (fs.statSync(workspace).mode & 0o077)) {
    throw new Error("Thread workspace is not private");
  }
  const file = store.resolve("workspace/threads.sqlite");
  const existing = checkedPath(file);
  for (const suffix of ["-journal", "-wal", "-shm"]) {
    if (checkedPath(file + suffix) && !existing) throw new Error("Orphan SQLite sidecar");
  }
  const fd = fs.openSync(file, O_RDWR | O_NOFOLLOW | (existing ? 0 : O_CREAT | O_EXCL), 0o600);
  try {
    if (existing) {
      const header = Buffer.alloc(72);
      if (fs.readSync(fd, header, 0, header.length, 0) !== header.length ||
          header.toString("latin1", 0, 16) !== "SQLite format 3\0" ||
          header.readUInt32BE(68) !== APPLICATION_ID) {
        throw new Error("Refusing foreign or damaged threads.sqlite");
      }
    }
    if (process.platform !== "win32") fs.fchmodSync(fd, 0o600);
  } finally {
    fs.closeSync(fd);
  }
  const db = new DatabaseSync(file, { timeout: 3000, enableForeignKeyConstraints: true });
  try {
    db.exec("PRAGMA trusted_schema=OFF; PRAGMA temp_store=MEMORY; PRAGMA synchronous=FULL");
    // Brand the empty file independently. A failed import rolls back to an
    // identifiable, version-zero database that can safely retry on next open.
    if (!existing) db.exec(`PRAGMA application_id=${APPLICATION_ID}`);
    if (db.prepare("PRAGMA application_id").get().application_id !== APPLICATION_ID) {
      throw new Error("Unexpected thread repository application id");
    }
    return db;
  } catch (err) {
    db.close();
    throw err;
  }
}

const SCHEMA = `
  CREATE TABLE threads (id TEXT PRIMARY KEY, body TEXT NOT NULL, recover INTEGER NOT NULL) STRICT;
  CREATE TABLE summaries (
    id TEXT PRIMARY KEY REFERENCES threads ON DELETE CASCADE,
    pinned INTEGER NOT NULL, updated TEXT NOT NULL, summary TEXT NOT NULL
  ) STRICT;
  CREATE INDEX sidebar ON summaries(pinned DESC, updated DESC, id);
  CREATE TABLE attachments (
    id TEXT PRIMARY KEY REFERENCES threads ON DELETE CASCADE, payload TEXT NOT NULL
  ) STRICT;
  CREATE TABLE drafts (
    id TEXT PRIMARY KEY REFERENCES threads ON DELETE CASCADE, draft TEXT NOT NULL
  ) STRICT;
  CREATE TABLE run_usage (
    id TEXT NOT NULL REFERENCES threads ON DELETE CASCADE, at TEXT NOT NULL, item TEXT NOT NULL
  ) STRICT;
  CREATE INDEX usage_thread ON run_usage(id);
  CREATE TABLE search_text (
    rowid INTEGER PRIMARY KEY, id TEXT NOT NULL REFERENCES threads ON DELETE CASCADE,
    run_id TEXT NOT NULL, body TEXT NOT NULL, UNIQUE(id, run_id)
  ) STRICT;
  CREATE TABLE search_state (indexed INTEGER NOT NULL) STRICT;
  INSERT INTO search_state VALUES (0);
`;

// Keep ordinary search rows authoritative across builds with and without FTS5.
// TEMP triggers exist only on a connection which actually has the module.
function installSearch(db) {
  const enabled = db.prepare("PRAGMA compile_options").all()
    .some((row) => row.compile_options === "ENABLE_FTS5");
  if (!enabled) {
    db.exec("UPDATE search_state SET indexed=0 WHERE indexed=1");
    return false;
  }
  db.exec(`
    CREATE VIRTUAL TABLE IF NOT EXISTS thread_fts USING fts5(
      body, content='search_text', content_rowid='rowid', tokenize='trigram'
    );
    CREATE TEMP TRIGGER search_insert AFTER INSERT ON search_text BEGIN
      INSERT INTO thread_fts(rowid, body) VALUES (new.rowid, new.body);
    END;
    CREATE TEMP TRIGGER search_delete AFTER DELETE ON search_text BEGIN
      INSERT INTO thread_fts(thread_fts, rowid, body) VALUES ('delete', old.rowid, old.body);
    END;
    CREATE TEMP TRIGGER search_update AFTER UPDATE ON search_text BEGIN
      INSERT INTO thread_fts(thread_fts, rowid, body) VALUES ('delete', old.rowid, old.body);
      INSERT INTO thread_fts(rowid, body) VALUES (new.rowid, new.body);
    END;
  `);
  if (!db.prepare("SELECT indexed FROM search_state").get().indexed) {
    db.exec("INSERT INTO thread_fts(thread_fts) VALUES ('rebuild'); UPDATE search_state SET indexed=1");
  }
  return true;
}

const VALID_PERMISSION_MODES = new Set([
  "default",
  "acceptEdits",
  "bypassPermissions",
]);

function needsRecovery(doc) {
  const externalWithElevatedMode =
    doc.permissionMode &&
    doc.permissionMode !== "default" &&
    Boolean(doc.defaultRuntimeId) &&
    doc.defaultRuntimeId !== "drost-core" &&
    doc.defaultRuntimeId !== "agent-core-rust";
  return (
    !VALID_PERMISSION_MODES.has(doc.permissionMode) ||
    externalWithElevatedMode ||
    doc.pendingPermissions?.length > 0 ||
    (doc.queue?.length > 0 && doc.queuePaused !== true) ||
    doc.runs?.some((run) => run.status === "running")
  );
}

function recover(doc) {
  if (!VALID_PERMISSION_MODES.has(doc.permissionMode)) {
    doc.permissionMode = "default";
  } else if (
    doc.permissionMode !== "default" &&
    doc.defaultRuntimeId &&
    doc.defaultRuntimeId !== "drost-core" &&
    doc.defaultRuntimeId !== "agent-core-rust"
  ) {
    doc.permissionMode = "default";
    delete doc.native;
  }
  doc.pendingPermissions = [];
  if (doc.queue?.length) doc.queuePaused = true;
  for (const run of doc.runs || []) {
    if (run.status !== "running") continue;
    run.status = "interrupted";
    doc.unread = true;
    delete doc.native;
  }
  return doc;
}

// Revisions belong to the thread, never the family. Keep frozen snapshots and
// supplied file material out of the mutable body; never dereference file names.
function splitDocument({ draft, revisions, files, attachments, ...body }) {
  const payload = { revisions, files, attachments };
  for (const key of ["runs", "queue"]) {
    if (!body[key]) continue;
    payload[key] = {};
    body[key] = body[key].map(({ files, attachments, sourceFiles, ...item }, index) => {
      if (files !== undefined || attachments !== undefined || sourceFiles !== undefined) {
        payload[key][index] = { files, attachments, sourceFiles };
      }
      return item;
    });
  }
  return { body: JSON.stringify(body), payload: JSON.stringify(payload) };
}

function joinDocument(row) {
  const doc = JSON.parse(row.body);
  const { runs, queue, ...payload } = JSON.parse(row.payload);
  for (const [i, part] of Object.entries(runs || {})) Object.assign(doc.runs[i], part);
  for (const [i, part] of Object.entries(queue || {})) Object.assign(doc.queue[i], part);
  if (row.draft !== null) doc.draft = JSON.parse(row.draft);
  return { ...doc, ...payload };
}

function draftPresent(draft) {
  if (!draft || typeof draft.text !== "string" || !Array.isArray(draft.files)) {
    throw new TypeError("Invalid thread draft");
  }
  return Boolean(draft.text || draft.files.length);
}

function searchRows(doc) {
  const rows = new Map();
  function add(runId, ...parts) {
    const key = runId || "";
    if (!rows.has(key)) rows.set(key, []);
    for (const text of parts) if (typeof text === "string" && text) rows.get(key).push(text);
  }
  add(null, doc.title, doc.projectName, doc.sourceLabel);
  if (!doc.runs?.some((run) => run.question === doc.question)) add(null, doc.question);
  for (const run of doc.runs || []) {
    add(run.id, run.question, run.answer);
    for (const file of run.attachments || []) add(run.id, file.name, file.text);
    for (const file of run.sourceFiles || []) add(run.id, file.name, file.text);
  }
  for (const rev of doc.revisions || []) {
    add(null, rev.sourceLabel, rev.windowLabel, rev.coverageNote);
    for (const row of rev.rows || []) {
      add(null, row.ref, row.timestamp, row.actor, row.action, row.outcome, row.summary, row.text);
    }
    for (const file of rev.artifacts || []) add(null, file.ref, file.name, file.preview);
  }
  for (const finding of doc.findings || []) {
    add(finding.runId, finding.title, finding.summary, finding.text, finding.severity);
  }
  return rows;
}

function usageItem(doc, run) {
  const item = {
    id: doc.id, projectName: doc.projectName || "", title: doc.title || "",
    model: run.model || doc.defaultModel || "",
    at: run.completedAt || run.startedAt || doc.updatedAt || doc.createdAt || "",
  };
  for (const key of ["inputTokens", "outputTokens"]) {
    if (Number.isSafeInteger(run.usage?.[key]) && run.usage[key]>=0) item[key] = run.usage[key];
  }
  return item;
}

class ThreadRepository {
  #db;
  #sql;
  #summarize;
  #fts;

  constructor(store, summarize) {
    this.#summarize = summarize;
    const db = this.#db = openDatabase(store);
    try {
      this.#sql = db.createTagStore();
      this.transaction(() => {
        const { user_version: version } = this.#sql.get`PRAGMA user_version`;
        if (version !== 0 && version !== 1) throw new Error(`Unsupported thread database version ${version}`);
        if (!version) db.exec(SCHEMA);
        this.#fts = installSearch(db);
        if (!version) {
          this.#migrate(store.resolve("workspace/cases"));
          db.exec("PRAGMA user_version=1");
        } else {
          for (const { id } of this.#sql.all`SELECT id FROM threads WHERE recover=1`) {
            this.put(recover(this.get(id)));
          }
        }
      });
    } catch (err) {
      db.close();
      throw err;
    }
  }

  #migrate(directory) {
    if (!checkedPath(directory, true)) return;
    const seen = new Set();
    for (const name of fs.readdirSync(directory).sort()) {
      if (!name.endsWith(".json")) continue;
      try {
        const file = path.join(directory, name);
        if (!checkedPath(file)) throw new Error("Missing legacy case");
        const fd = fs.openSync(file, O_RDONLY | O_NOFOLLOW);
        let doc;
        try {
          const bytes = fs.readFileSync(fd);
          doc = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
        } finally {
          fs.closeSync(fd);
        }
        if (seen.has(doc.id)) throw new Error("Duplicate thread id");
        seen.add(doc.id);
        this.put(recover(doc));
      } catch (cause) {
        throw new Error(`Cannot migrate legacy case ${name}: ${cause.message}`, { cause });
      }
    }
  }

  transaction(fn) {
    if (types.isAsyncFunction(fn)) throw new TypeError("Thread transactions must be synchronous");
    const db = this.#db;
    const nested = db.isTransaction;
    db.exec(nested ? "SAVEPOINT nested" : "BEGIN IMMEDIATE");
    try {
      const result = fn();
      if (typeof result?.then === "function") throw new TypeError("Thread transactions must be synchronous");
      db.exec(nested ? "RELEASE nested" : "COMMIT");
      return result;
    } catch (err) {
      if (db.isTransaction) db.exec(nested ? "ROLLBACK TO nested; RELEASE nested" : "ROLLBACK");
      throw err;
    }
  }

  get(id) {
    const row = this.#sql.get`
      SELECT body, payload, draft FROM threads JOIN attachments USING(id)
      LEFT JOIN drafts USING(id) WHERE id=${id}`;
    return row ? joinDocument(row) : null;
  }

  list() {
    return this.#sql.all`SELECT summary FROM summaries ORDER BY pinned DESC, updated DESC, id`
      .map((row) => JSON.parse(row.summary));
  }

  put(input) {
    const id = input?.id;
    if (typeof id !== "string" || !id.trim() || id.includes("\0") || !id.isWellFormed()) {
      throw new TypeError("Invalid thread id");
    }
    // In particular, never turn a malformed legacy turn into an empty object
    // by destructuring it while separating its attachments.
    for (const key of ["runs", "queue", "revisions", "findings"]) {
      const items = input[key];
      if (items === undefined) continue;
      if (!Array.isArray(items) || items.some((x) => !x || typeof x !== "object" || Array.isArray(x))) {
        throw new TypeError(`Invalid thread ${key}`);
      }
    }
    const doc = { ...input, familyId: input.familyId || id };
    const present = doc.draft !== undefined && draftPresent(doc.draft);
    const summary = { ...this.#summarize(doc), draftPresent: present };
    if (summary.id !== id) throw new Error("Mismatched thread summary id");
    const { body, payload } = splitDocument(doc);
    return this.transaction(() => {
      const sql = this.#sql;
      sql.run`INSERT INTO threads VALUES (${id}, ${body}, ${Number(Boolean(needsRecovery(doc)))})
        ON CONFLICT(id) DO UPDATE SET body=excluded.body, recover=excluded.recover`;
      sql.run`INSERT INTO attachments VALUES (${id}, ${payload})
        ON CONFLICT(id) DO UPDATE SET payload=excluded.payload WHERE payload<>excluded.payload`;
      sql.run`INSERT INTO summaries VALUES (${id}, ${Number(Boolean(summary.pinned))},
        ${summary.updatedAt || ""}, ${JSON.stringify(summary)}) ON CONFLICT(id) DO UPDATE SET
        pinned=excluded.pinned, updated=excluded.updated, summary=excluded.summary`;
      if (doc.draft === undefined) sql.run`DELETE FROM drafts WHERE id=${id}`;
      else this.#writeDraft(id, doc.draft);

      sql.run`DELETE FROM run_usage WHERE id=${id}`;
      for (const run of doc.runs || []) {
        if (run.inherited) continue;
        const item = usageItem(doc, run);
        sql.run`INSERT INTO run_usage VALUES (${id}, ${item.at}, ${JSON.stringify(item)})`;
      }
      const rows = searchRows(doc);
      sql.run`DELETE FROM search_text WHERE id=${id} AND run_id NOT IN
        (SELECT value FROM json_each(${JSON.stringify([...rows.keys()])}))`;
      for (const [runId, parts] of rows) {
        sql.run`INSERT INTO search_text(id, run_id, body) VALUES (${id}, ${runId}, ${parts.join("\n")})
          ON CONFLICT(id, run_id) DO UPDATE SET body=excluded.body WHERE body<>excluded.body`;
      }
      return summary;
    });
  }

  #writeDraft(id, draft) {
    this.#sql.run`INSERT INTO drafts VALUES (${id}, ${JSON.stringify(draft)})
      ON CONFLICT(id) DO UPDATE SET draft=excluded.draft WHERE draft<>excluded.draft`;
  }

  saveDraft(id, draft) {
    const present = draftPresent(draft);
    return this.transaction(() => {
      const row = this.#sql.get`SELECT summary FROM summaries WHERE id=${id}`;
      if (!row) throw new Error("Thread not found");
      const summary = JSON.parse(row.summary);
      if (summary.archived || summary.readOnly) throw Error('Restore or open an active conversation before changing its draft.');
      this.#writeDraft(id, draft);
      if (summary.draftPresent !== present) {
        summary.draftPresent = present;
        this.#sql.run`UPDATE summaries SET summary=${JSON.stringify(summary)} WHERE id=${id}`;
      }
      return summary;
    });
  }

  remove(id) {
    return this.transaction(() => this.#sql.run`DELETE FROM threads WHERE id=${id}`.changes > 0);
  }

  search(q) {
    const query = String(q ?? "").trim();
    if (!query || query.includes("\0")) return [];
    // Quote the entire phrase, including embedded quotes. Trigrams need at
    // least three code points. Short and non-FTS queries use the same matcher.
    const rows = this.#fts && Array.from(query).length >= 3
      ? this.#sql.iterate`SELECT s.id, s.run_id, s.body FROM search_text s JOIN thread_fts
          ON thread_fts.rowid=s.rowid WHERE thread_fts MATCH ${'"' + query.replaceAll('"', '""') + '"'}`
      : this.#sql.iterate`SELECT id, run_id, body FROM search_text`;
    const needle = query.toLowerCase();
    const results = [];
    for (const { id, run_id, body } of rows) {
      const pos = body.toLowerCase().indexOf(needle);
      if (pos < 0) continue;
      const start = Math.max(0, pos - 64);
      const end = start + 200;
      const snippet = (start ? "…" : "") + body.slice(start, end).replace(/\s+/g, " ") +
        (end < body.length ? "…" : "");
      results.push(run_id ? { id, runId: run_id, snippet } : { id, snippet });
    }
    return results;
  }

  usage() {
    return this.#sql.all`SELECT item FROM run_usage ORDER BY at DESC, id`.map((row) => JSON.parse(row.item));
  }

  close() {
    if (this.#db.isOpen) this.#db.close();
  }
}

module.exports = { ThreadRepository };
