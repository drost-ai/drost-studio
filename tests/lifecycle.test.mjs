import assert from "node:assert/strict";
import test from "node:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import host from "../desktop/host.cjs";
import transfer from "../desktop/transfer.cjs";
import threads from "../desktop/threads.cjs";

async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), "drost-ws-lifecycle-"));
  const options = {
    stateDir: join(root, "state"),
    homeDir: join(root, "isolated-home"),
  };
  let backend = host.createStudioBackend(options);
  t.after(async () => {
    await backend.cases.shutdown();
    await rm(root, { recursive: true, force: true });
  });
  const create = (extra = {}) =>
    backend.cases.createCase({
      mode: "Coding",
      workspacePath: root,
      autoRun: false,
      ...extra,
    });
  const peer = (scenario = "normal") =>
    backend.profiles.addExternalRuntime({
      name: "Test peer",
      command: process.execPath,
      args: [resolve("tests/fixtures/continuity-acp.mjs"), scenario],
    }).id;
  const restart = async () => {
    const closing = backend.cases.shutdown();
    assert.equal(closing, backend.cases.shutdown());
    await closing;
    backend = host.createStudioBackend(options);
    return backend.cases;
  };
  return { ...backend, create, peer, restart };
}
async function until(fn) {
  for (let n = 0; n < 400; n++) {
    const result = fn();
    if (result) return result;
    await delay(15);
  }
  throw Error("Timed out waiting for isolated peer");
}
const turn = (question, operationId) => ({
  kind: "followup",
  question,
  operationId,
});

test("single durable admission, newer draft survives, no replay on repeat or reload", async (t) => {
  const { cases: c, create, restart } = await fixture(t);
  const { id } = await create();
  const other = await create();
  c.saveDraft(id, "next draft", []);
  c.visit(other.id);
  const request = turn("one explicit send", "same-1");
  const first = c.submit(id, request);
  const duplicate = c.submit(id, request);
  assert.equal(first.runs.length, 1);
  assert.equal(duplicate.runs[0].id, first.runs[0].id);
  assert.equal(duplicate.queue.length, 0);
  assert.equal(duplicate.draft.text, "next draft");
  await until(() => !c.jobs.has(id));
  assert.equal(c.doc(id).runs[0].status, "completed");
  c.visit(id, false);
  assert.equal(c.getUiState().lastActiveCaseId, other.id);
  const after = await restart();
  assert.equal(after.submit(id, request).runs.length, 1);
  assert.equal(after.jobs.size, 0);
  assert.throws(() =>
    after.submit(id, {
      question: "too large",
      attachments: [{ name: "x", text: "x".repeat(129 * 1024) }],
    }),
  );
  assert.equal(after.doc(id).draft.text, "next draft");
  after.updateCase(id, { archived: true });
  assert.throws(() => after.saveDraft(id, "wrong", []));
  assert.throws(() => after.submit(id, turn("no")));
  assert.equal(
    after.updateCase(id, { archived: false }).draft.text,
    "next draft",
  );
});

test("native load only on a matching external route; branch and reset do not inherit the session", async (t) => {
  const { cases: c, peer, create, restart } = await fixture(t);
  const { id } = await create({ runtimeId: peer() });
  const start = await c.startRun(id, turn("first"));
  assert.equal(start.runs[0].continuity, "Fresh");
  assert.equal(start.native, undefined);
  assert.ok(c.doc(id).native?.id);
  assert.equal(
    (await c.startRun(id, turn("second"))).runs.at(-1).continuity,
    "Live",
  );
  const next = await restart();
  const loaded = await next.startRun(id, turn("third"));
  assert.equal(loaded.runs.at(-1).continuity, "Resumed");
  assert.equal(loaded.runs.at(-1).answer, "new answer");
  assert.deepEqual(loaded.pendingPermissions, []);
  const fork = next.branch(id, "branch");
  assert.equal(next.doc(fork.id).native, undefined);
  assert.equal(
    (await next.startRun(fork.id, turn("fork"))).runs.at(-1).continuity,
    "Reconstructed",
  );
  next.fresh(id);
  assert.equal(
    (await next.startRun(id, turn("reset"))).runs.at(-1).continuity,
    "Fresh",
  );
});

test("failed native load does not issue an automatic replacement prompt", async (t) => {
  const { cases: c, peer, create, restart } = await fixture(t);
  const { id } = await create({ runtimeId: peer("failure") });
  await c.startRun(id, turn("initial"));
  assert.ok(c.doc(id).native);
  const next = await restart();
  const result = await next.startRun(id, turn("load this"));
  assert.equal(result.runs.length, 2);
  assert.equal(result.runs[1].status, "failed");
  assert.equal(result.runs[1].answer, "");
  assert.equal(next.jobs.size, 0);
  assert.equal(next.doc(id).native, undefined);
});

test("quit while awaiting a permission: no stale approval, auto-resume or lost queued text", async (t) => {
  const { cases: c, peer, create, restart } = await fixture(t);
  const { id } = await create({ runtimeId: peer() });
  const other = await create();
  await c.startRun(id, turn("open"));
  c.submit(id, turn("ask:pending", "first"));
  const pending = await until(() => c.getCase(id).pendingPermissions[0]);
  assert.equal(
    c.respondPermission(other.id, pending.requestId, "once").resolved,
    false,
  );
  c.submit(id, turn("queued", "two"));
  c.submit(id, turn("third", "three"));
  c.queueAction(id, "up", "three");
  c.queueAction(id, "edit", "two", "revised");
  assert.throws(() => c.updateCase(id, { defaultModel: "unrelated" }));
  const after = await restart();
  const recovered = after.getCase(id);
  assert.equal(recovered.runs.at(-1).status, "interrupted");
  assert.deepEqual(recovered.pendingPermissions, []);
  assert.equal(recovered.permissionMode, "default");
  assert.equal(
    after.respondPermission(id, pending.requestId, "once").resolved,
    false,
  );
  assert.equal(after.listCases().find((x) => x.id === id).needsApproval, false);
  const added = after.submit(id, turn("fourth", "four"));
  assert.equal(added.queuePaused, true);
  assert.deepEqual(
    added.queue.map((x) => x.text),
    ["third", "revised", "fourth"],
  );
  assert.equal(after.jobs.size, 0);
  after.queueAction(id, "cancel", "four");
  after.queueAction(id, "resume");
  await until(() => !after.jobs.has(id) && !after.doc(id).queue.length);
  assert.deepEqual(
    after
      .doc(id)
      .runs.slice(-2)
      .map((r) => r.question),
    ["third", "revised"],
  );
});

test("recreated provider with the same name and model cannot receive a saved message", async (t) => {
  const { cases: c, create, providers } = await fixture(t);
  const opts = {
    profile: "fixture",
    kind: "local",
    no_auth: true,
    model: "local-test",
    base_url: "http://127.0.0.1:1/v1",
  };
  const { providerId } = await providers.add(opts);
  const { id, routeVersion } = await create({ providerId, model: opts.model });
  c.saveDraft(id, "keep this text", []);
  providers.remove(opts.profile);
  await providers.add(opts);
  assert.notEqual(providers.routeVersion(providerId), routeVersion);
  assert.throws(() => c.submit(id, turn("keep this text")), /changed/);
  assert.equal(c.doc(id).draft.text, "keep this text");
  assert.equal(c.jobs.size, 0);
  await assert.rejects(
    providers.prepareAcpLaunch({ providerId, model: opts.model, routeVersion }),
    /changed/,
  );
});

test("bounded reconstruction retains old objective and complete recent turns, excludes isolated material", () => {
  const runs = Array.from({ length: 14 }, (_, i) => ({
    revision: 1,
    status: "completed",
    kind: "followup",
    question: `marker-${i}-`,
    model: "peer",
    answer: "reply",
    toolCalls: [{ output: "tool-only" }],
    sourceFiles: [{ text: "file-only" }],
  }));
  for (const changes of [
    { kind: "handoff" },
    { kind: "second_opinion" },
    { revision: 2 },
    { status: "cancelled" },
    { status: "failed" },
  ])
    runs.push({ ...runs[0], question: "never-send", ...changes });
  const result = threads.history({ runs }, 1, 330);
  assert.ok(result.count > 1 && result.count < 14);
  assert.match(result.context, /marker-0-/);
  assert.match(result.context, /marker-13-/);
  assert.doesNotMatch(result.context, /never-send|tool-only|file-only/);
  assert.equal(threads.history({ runs, contextStart: 14 }, 1, 2000).count, 0);
});

test("backup format: copies remap family, cannot restore agent state, and failed writes roll back", async (t) => {
  const { cases: c, create, peer } = await fixture(t);
  const { id } = await create({ runtimeId: peer() });
  await c.startRun(id, turn("open"));
  const child = c.branch(id, "branch");
  c.saveDraft(child.id, "unsent", []);
  // Serialization test double. Real Electron safeStorage is tested separately with mock keychain.
  const storage = {
    isEncryptionAvailable: () => true,
    encryptString: (s) => Buffer.from(s),
    decryptString: (b) => b.toString(),
  };
  const bytes = transfer.pack(c, storage);
  const docs = transfer.unpack(bytes, storage);
  assert.throws(() => transfer.unpack(Buffer.from("wrong format"), storage));
  assert.throws(() => transfer.pack(c, { isEncryptionAvailable: () => false }));
  assert.ok(docs.every((d) => !d.native && !d.pendingPermissions));
  const bad = structuredClone(docs);
  bad[1].profile = null;
  assert.throws(() => transfer.restore(c, bad));
  assert.equal(c.listCases().length, 2);
  assert.equal(transfer.restore(c, docs), 2);
  const copies = c
    .listCases()
    .filter((d) => d.archived)
    .map((x) => c.doc(x.id));
  assert.equal(copies.length, 2);
  const branch = copies.find((d) => d.parentId);
  const parent = copies.find((d) => !d.parentId);
  assert.equal(branch.parentId, parent.id);
  assert.equal(branch.familyId, parent.id);
  assert.equal(branch.draft.text, "unsent");
  assert.ok(
    copies.every(
      (d) =>
        d.permissionMode === "default" &&
        d.contextStart === d.runs.length &&
        d.runs.every((r) => r.inherited),
    ),
  );
  assert.equal(c.jobs.size, 0);
  assert.equal(c.doc(id).archived, undefined);
});
