import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, statSync, symlinkSync, linkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { HostStore } from "../desktop/store.cjs";
import { ThreadRepository } from "../desktop/repository.cjs";

const early = "2025-01-01T00:00:00.000Z";
const late = "2025-01-02T00:00:00.000Z";
const database = "workspace/threads.sqlite";

function fixture() {
  return new HostStore(mkdtempSync(join(tmpdir(), "studio-thread-test-")));
}

function open(t, store, summarizeFn = summarize) {
  const repo = new ThreadRepository(store, summarizeFn);
  t.after(() => repo.close());
  return repo;
}

function summarize(doc) {
  return {
    id: doc.id, familyId: doc.familyId, title: doc.title, projectName: doc.projectName,
    pinned: doc.pinned, updatedAt: doc.updatedAt, permissionMode: doc.permissionMode,
    running: doc.runs.some((r) => r.status === "running"), unread: !!doc.unread,
    needsApproval: !!doc.pendingPermissions?.length,
    draftPresent: !!(doc.draft?.text || doc.draft?.files.length),
  };
}

function thread(id, overrides = {}) {
  return {
    id, title: `Thread ${id}`, projectName: "Synthetic", updatedAt: early,
    pinned: false, permissionMode: "default", runs: [], findings: [], revisions: [],
    ...overrides,
  };
}

function message(overrides = {}) {
  return {
    id: "run-a", status: "completed", question: "Which observatory?", answer: "Quartz dome",
    startedAt: early, completedAt: late, model: "test-model", usage: { inputTokens: 12, outputTokens: 0 },
    ...overrides,
  };
}

const snapshot = () => ({
  revision: 1, digest: "fixture-digest", rows: [{ ref: "E1#001", actor: "Luna", summary: "Spectrum" }],
  artifacts: [{ ref: "E1#file-1", name: "data.txt", preview: "Prism" }],
});

test("private per-store database, ordered summaries, independent sibling evidence and usage", (t) => {
  const store = fixture();
  const repo = open(t, store);
  assert.equal(repo.get("missing"), null);
  const doc = thread("root", { revisions: [snapshot()], runs: [message()] });
  const summary = repo.put(doc);
  assert.deepEqual(summary, summarize({ ...doc, familyId: doc.id }));
  assert.deepEqual(repo.get(doc.id), { ...doc, familyId: doc.id });
  const sibling = { ...doc, id: "branch", familyId: doc.id, updatedAt: late, runs: [
    message({ inherited: true }), message({ id: "next", usage: { outputTokens: 5 }, completedAt: null }),
    message({ id: "unknown", usage: null }),
  ] };
  repo.put(sibling);
  repo.put(thread("pinned", { pinned: true }));
  assert.deepEqual(repo.list().map((s) => s.id), ["pinned", "branch", "root"]);
  assert.deepEqual(repo.usage(), [
    { id: "branch", projectName: "Synthetic", title: doc.title, model: "test-model", at: late },
    { id: "root", projectName: "Synthetic", title: doc.title, model: "test-model", at: late, inputTokens: 12, outputTokens: 0 },
    { id: "branch", projectName: "Synthetic", title: doc.title, model: "test-model", at: early, outputTokens: 5 },
  ]);
  const edited = repo.get("root");
  edited.revisions[0].rows[0].summary = "Different data";
  repo.put(edited);
  assert.deepEqual(repo.get("branch"), sibling);
  repo.remove("root");
  assert.equal(repo.get("root"), null);
  assert.deepEqual(repo.get("branch"), sibling);
  assert.deepEqual(repo.usage().map((u) => u.id), ["branch", "branch"]);
  assert.deepEqual(repo.search("Different data"), []);
  assert.deepEqual(open(t, fixture()).list(), []);
  if (process.platform !== "win32") {
    assert.equal(statSync(store.resolve(database)).mode & 0o777, 0o600);
    assert.equal(statSync(store.resolve("workspace")).mode & 0o777, 0o700);
  }
});

test("draft-only writes do not touch history, search, usage, attachment payloads or order", (t) => {
  const store = fixture();
  let calls = 0;
  const repo = open(t, store, (doc) => { calls++; return summarize(doc); });
  const doc = thread("older", {
    revisions: [snapshot()], runs: [message({ sourceFiles: [{ name: "demo", text: "payload" }] })],
    draft: { text: "first draft", files: [] },
  });
  repo.put(doc);
  repo.put(thread("newer", { updatedAt: late }));
  assert.deepEqual(repo.get(doc.id).draft, doc.draft);
  const before = repo.list();
  const db = new DatabaseSync(store.resolve(database));
  try {
    const { body } = db.prepare("SELECT body FROM threads WHERE id='older'").get();
    assert.doesNotMatch(body, /payload|first draft|Spectrum/);
    // Even an identical rewrite of a protected table would abort the transaction.
    for (const table of ["threads", "attachments", "search_text", "run_usage"]) {
      for (const op of ["INSERT", "UPDATE", "DELETE"]) {
        db.exec(`CREATE TRIGGER guard_${op}_${table} BEFORE ${op} ON ${table}
          BEGIN SELECT RAISE(ABORT, 'unexpected draft side effect'); END`);
      }
    }
  } finally {
    db.close();
  }
  const draft = { text: "", files: [{ name: "draft.txt", text: "unsent" }] };
  assert.deepEqual(repo.saveDraft(doc.id, { text: "", files: [] }), { ...before[1], draftPresent: false });
  assert.deepEqual(repo.list(), [before[0], { ...before[1], draftPresent: false }]);
  assert.deepEqual(repo.saveDraft(doc.id, draft), before[1]);
  assert.deepEqual(repo.list(), before);
  assert.deepEqual(repo.search("unsent"), []);
  assert.equal(calls, 2);
  assert.throws(() => repo.saveDraft("absent", draft), /not found/i);
  repo.close();
  assert.deepEqual(open(t, store).get(doc.id), { ...doc, familyId: doc.id, draft });
});

test("atomic updates, nested savepoint rollback, and synchronous-only transactions", (t) => {
  const repo = open(t, fixture());
  const a = thread("a", { runs: [message()], draft: { text: "draft", files: [] } });
  assert.equal(repo.transaction(() => {
    repo.put(a);
    assert.throws(() => repo.transaction(() => {
      repo.remove("a");
      repo.put(thread("b"));
      throw new Error("inner");
    }), /inner/);
    assert.ok(repo.get("a"));
    assert.equal(repo.get("b"), null);
    return 42;
  }), 42);
  const saved = repo.get("a");
  const usage = repo.usage();
  assert.throws(() => repo.transaction(() => {
    repo.saveDraft("a", { text: "changed", files: [] });
    repo.put(thread("a", { title: "Changed" }));
    repo.put(thread("b"));
    assert.deepEqual(repo.search("quartz"), []);
    throw new Error("outer");
  }), /outer/);
  assert.deepEqual(repo.get("a"), saved);
  assert.deepEqual(repo.list(), [summarize(saved)]);
  assert.deepEqual(repo.usage(), usage);
  assert.equal(repo.search("quartz")[0].id, "a");
  assert.throws(() => repo.transaction(async () => repo.remove("a")), /synchronous/);
  assert.throws(() => repo.transaction(() => { repo.remove("a"); return Promise.resolve(); }), /synchronous/);
  assert.deepEqual(repo.get("a"), saved);
});

test("a failed index update rolls back the entire individual put", (t) => {
  const store = fixture();
  const repo = open(t, store);
  const doc = thread("atomic", { runs: [message()], draft: { text: "keep", files: [] } });
  const summary = repo.put(doc);
  const usage = repo.usage();
  const db = new DatabaseSync(store.resolve(database));
  try {
    db.exec(`CREATE TRIGGER reject_index BEFORE UPDATE ON search_text
      BEGIN SELECT RAISE(ABORT, 'fixture index failure'); END`);
  } finally {
    db.close();
  }
  assert.throws(() => repo.put(thread(doc.id, { title: "Changed", revisions: [snapshot()] })), /index failure/);
  assert.deepEqual(repo.get(doc.id), { ...doc, familyId: doc.id });
  assert.deepEqual(repo.list(), [summary]);
  assert.deepEqual(repo.usage(), usage);
  assert.equal(repo.search("Quartz")[0].id, doc.id);
  assert.deepEqual(repo.search("Changed"), []);
});

test("search is literal and run-aware across messages, findings, evidence and replacements", (t) => {
  const repo = open(t, fixture());
  const doc = thread("scope", {
    revisions: [snapshot()], question: "Which observatory?",
    runs: [message({ answer: 'x'.repeat(300) + ' 42%_ "Quoted" OR test',
      sourceFiles: [{ name: "turn.txt", text: "Catalyst" }] })],
    findings: [{ runId: "run-a", title: "Nebula", summary: "Stardust" }],
  });
  repo.put(doc);
  for (const query of ["observ", '42%_ "Quoted" OR', "42", "NEBULA", "stardust", "catalyst"]) {
    const hits = repo.search(query);
    assert.equal(hits.length, 1, query);
    assert.equal(hits[0].id, doc.id);
    assert.equal(hits[0].runId, "run-a");
    assert.ok(hits[0].snippet.length <= 202 && hits[0].snippet.toLowerCase().includes(query.toLowerCase()));
  }
  for (const query of ["Luna", "spectrum", "prism", "E1#001", "scope"]) {
    const [hit] = repo.search(query);
    assert.equal(hit.id, doc.id);
    assert.ok(!("runId" in hit));
  }
  assert.deepEqual(repo.search("  "), []);
  assert.deepEqual(repo.search('" OR *'), []);
  repo.put(thread(doc.id, { runs: [message({ id: "replacement" })] }));
  assert.deepEqual(repo.search("nebula"), []);
  assert.deepEqual(repo.search("spectrum"), []);
  assert.equal(repo.search("quartz")[0].runId, "replacement");
  repo.remove(doc.id);
  assert.deepEqual(repo.search("quartz"), []);
  assert.deepEqual(repo.usage(), []);
});

test("a build reporting no FTS5 can create, edit and reopen; indexed builds catch up", (t) => {
  const store = fixture();
  const prepare = DatabaseSync.prototype.prepare;
  const mock = t.mock.method(DatabaseSync.prototype, "prepare", function (sql, ...args) {
    if (sql === "PRAGMA compile_options") return { all: () => [] };
    return prepare.call(this, sql, ...args);
  });
  const repo = open(t, store);
  repo.put(thread("plain", { runs: [message()] }));
  assert.equal(repo.search("QUARTZ")[0].runId, "run-a");
  repo.close();
  mock.mock.restore();
  const indexed = open(t, store);
  assert.equal(indexed.search("quartz")[0].id, "plain");
  indexed.close();
  const fallback = t.mock.method(DatabaseSync.prototype, "prepare", function (sql, ...args) {
    if (sql === "PRAGMA compile_options") return { all: () => [] };
    return prepare.call(this, sql, ...args);
  });
  const editor = open(t, store);
  editor.put(thread("plain", { runs: [message({ answer: "Calcite" })] }));
  editor.close();
  fallback.mock.restore();
  const reopened = open(t, store);
  assert.deepEqual(reopened.search("quartz"), []);
  assert.equal(reopened.search("calcite")[0].id, "plain");
});

test("restart preserves partial output and drafts but interrupts, resets authority and pauses queues", (t) => {
  const store = fixture();
  const repo = open(t, store);
  const running = message({ status: "running", completedAt: null, answer: "Partial", thinking: "notes",
    toolCalls: [{ id: "call" }], attachments: [{ name: "demo", bytes: 3 }] });
  const doc = thread("active", {
    runs: [running, message({ id: "done" })], permissionMode: "bypassPermissions",
    pendingPermissions: [{ requestId: "expired" }], native: { id: "old" },
    queue: [{ id: "q", text: "hold", files: [{ name: "item", text: "test" }] }],
    queuePaused: false, draft: { text: "keep", files: [] },
  });
  assert.equal(repo.put(doc).running, true);
  repo.put(thread("idle", { permissionMode: "acceptEdits", queue: doc.queue }));
  assert.equal(repo.get("active").queuePaused, false);
  repo.close();
  const restarted = open(t, store);
  const recovered = restarted.get(doc.id);
  assert.deepEqual(recovered.runs, [{ ...running, status: "interrupted" }, doc.runs[1]]);
  assert.equal(recovered.native, undefined);
  assert.equal(recovered.unread, true);
  assert.equal(recovered.queuePaused, true);
  assert.deepEqual(recovered.queue, doc.queue);
  assert.deepEqual(recovered.draft, doc.draft);
  assert.equal(recovered.permissionMode, "bypassPermissions");
  assert.deepEqual(recovered.pendingPermissions, []);
  assert.deepEqual(restarted.list().find((s) => s.id === doc.id), summarize(recovered));
  assert.equal(restarted.get("idle").permissionMode, "acceptEdits");
  assert.equal(restarted.get("idle").queuePaused, true);
  assert.equal(restarted.get("idle").runs.length, 0);
  restarted.close();
  assert.deepEqual(open(t, store).get(doc.id), recovered);
});

test("migration scans orphan JSON once, never follows the index or mutates legacy files", (t) => {
  const store = fixture();
  store.writeJson("workspace/cases-index.json", { cases: [{ id: "ghost" }, { id: "known", title: "stale" }] });
  store.writeJson("workspace/cases/known.json", thread("known"));
  const orphan = "workspace/cases/other-filename.json";
  store.writeJson(orphan, thread("orphan", { runs: [message({ status: "running" })], revisions: [snapshot()] }));
  const bytes = readFileSync(store.resolve(orphan));
  const repo = open(t, store);
  assert.equal(repo.get("ghost"), null);
  assert.equal(repo.get("known").title, "Thread known");
  assert.equal(repo.get("orphan").runs[0].status, "interrupted");
  assert.equal(repo.search("spectrum")[0].id, "orphan");
  repo.remove("orphan");
  repo.put(thread("known", { title: "Database edit" }));
  repo.close();
  assert.deepEqual(readFileSync(store.resolve(orphan)), bytes);
  assert.equal(store.readJson("workspace/cases/known.json").title, "Thread known");
  const reopened = open(t, store);
  assert.equal(reopened.get("orphan"), null);
  assert.equal(reopened.get("known").title, "Database edit");
});

test("bad legacy JSON and duplicate ids fail the whole import; a repaired fixture retries", (t) => {
  const store = fixture();
  store.writeJson("workspace/cases/a.json", thread("a"));
  const other = store.resolve("workspace/cases/b.json");
  writeFileSync(other, "{bad");
  assert.throws(() => open(t, store), /b\.json/);
  assert.equal(readFileSync(other, "utf8"), "{bad");
  writeFileSync(other, JSON.stringify(thread("b", { runs: ["bad turn"] })));
  assert.throws(() => open(t, store), /b\.json: Invalid thread runs/);
  writeFileSync(other, JSON.stringify(thread("a")));
  assert.throws(() => open(t, store), /Duplicate thread id/);
  writeFileSync(other, JSON.stringify(thread("b")));
  assert.deepEqual(open(t, store).list().map((s) => s.id), ["a", "b"]);
});

test("rejects linked directories, databases, journals and case files", { skip: process.platform === "win32" }, (t) => {
  for (const rel of ["workspace", "workspace/cases", database, database + "-journal", database + "-wal",
    database + "-shm", "workspace/cases/linked.json"]) {
    const store = fixture();
    const target = store.ensureDir("target");
    if (rel !== "workspace") store.ensureDir("workspace");
    if (rel.endsWith(".json")) store.ensureDir("workspace/cases");
    symlinkSync(target, store.resolve(rel));
    assert.throws(() => open(t, store), /symlink/, rel);
  }
  const store = fixture();
  store.ensureDir("workspace");
  store.writeJson("unrelated", { synthetic: true });
  linkSync(store.resolve("unrelated"), store.resolve(database));
  assert.throws(() => open(t, store), /unsafe/);
});

test("refuses a foreign SQLite database without modifying it", (t) => {
  const store = fixture();
  store.ensureDir("workspace");
  const file = store.resolve(database);
  const foreign = new DatabaseSync(file);
  foreign.exec("CREATE TABLE unrelated (id TEXT PRIMARY KEY); INSERT INTO unrelated VALUES ('synthetic')");
  foreign.close();
  const bytes = readFileSync(file);
  assert.throws(() => open(t, store), /foreign/);
  assert.deepEqual(readFileSync(file), bytes);
});
