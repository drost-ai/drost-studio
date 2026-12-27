import { test } from "node:test";
import assert from "node:assert/strict";
import catalogModule from "../desktop/catalog.cjs";

// Deliberately in memory: no workspace, real HostStore, or runtime access.
function fixture() {
  const docs = ["case-one", "case-two", "case-three", "case-four"].map(
    (id, i) => ({
      id,
      projectId: ["proj-a", "proj-a", "proj-b", null][i],
      runs: [],
      defaultRuntimeId: "rt",
    }),
  );
  let saved;
  const writes = [];
  const cases = {
    getCase: (id) => docs.find((d) => d.id === id),
    store: {
      readJson(path, fallback) {
        assert.equal(path, "workspace/catalog.json");
        return structuredClone(saved ?? fallback);
      },
      writeJson(path, value, backup) {
        assert.equal(path, "workspace/catalog.json");
        assert.equal(backup, false);
        saved = structuredClone(value);
        writes.push(path);
      },
    },
  };
  const call = (op, payload, i = 0) =>
    catalogModule.catalog(cases, docs[i].id, op, payload);
  return { call, docs, writes, cases };
}
const skill = {
  name: "Draft check",
  text: "List uncertainties.\nKeep citations intact.",
  scope: "thread",
};
const shared = { ...skill, scope: "project", projectId: "proj-a" };
const ref = ({ id, revision }) => ({ id, revision });

test("project membership and thread ownership are checked on each operation", () => {
  const { call, docs } = fixture();
  const [privateItem] = call("add", skill);
  const [projectItem] = call("add", shared);
  assert.deepEqual(call("list", undefined, 1), [projectItem]);
  for (const i of [2, 3]) assert.deepEqual(call("list", undefined, i), []);
  for (const op of ["remove", "toggle", "edit", "insert"]) {
    const payload = op === "edit" ? { name: "Changed", text: "Other" } : {};
    assert.throws(() => call(op, { ...ref(privateItem), ...payload }, 1));
    assert.throws(() => call(op, { ...ref(projectItem), ...payload }, 2));
  }
  assert.throws(() => call("add", shared, 3));
  assert.throws(() => call("add", shared, 2));
  docs[0].projectId = "proj-b";
  assert.deepEqual(call("list"), [privateItem]);
  assert.throws(() => call("insert", ref(projectItem)));
});

test("plain text requires explicit insertion and stale or disabled entries cannot be used", () => {
  const { call, writes, docs } = fixture();
  const before = structuredClone(docs);
  const [first] = call("add", shared);
  const literal = "<strong>Review</strong> ${noInterpolation}";
  const [edited] = call(
    "edit",
    { ...ref(first), name: "Literal", text: literal },
    1,
  );
  assert.equal(call("insert", ref(edited)), literal);
  assert.equal(writes.length, 2);
  assert.throws(() => call("remove", ref(first)), /changed/);
  const [off] = call("toggle", ref(edited));
  assert.equal(off.enabled, false);
  assert.throws(() => call("insert", ref(off)), /Enable/);
  const [on] = call("toggle", ref(off));
  assert.equal(on.enabled, true);
  assert.deepEqual(call("remove", ref(on)), []);
  assert.deepEqual(docs, before);
});

test("bad requests, read-only contexts and corrupt data cannot write", () => {
  const { call, docs, writes, cases } = fixture();
  for (const extra of [
    { scope: "global" },
    { command: "ignored" },
    { hooks: [] },
    { owner: "other" },
    { name: " " },
    { text: "a".repeat(6001) },
    { text: "a\0b" },
    { text: "-----BEGIN PRIVATE KEY-----" },
    { name: 3 },
  ]) {
    assert.throws(() => call("add", { ...skill, ...extra }));
  }
  assert.throws(() => call("run", {}));
  for (const key of ["archived", "readOnly"]) {
    docs[0][key] = true;
    assert.throws(() => call("add", skill), /read-only/);
    docs[0][key] = false;
  }
  cases.store.readJson = () => ({ version: 2, skills: [] });
  assert.throws(() => call("add", skill), /could not be read/);
  assert.equal(writes.length, 0);
});

test("tool metadata is bounded, field limited and never implies protocol support", () => {
  const { call, docs, writes } = fixture();
  const doc = docs[0];
  doc.capabilities = {
    loadSession: true,
    promptAudio: false,
    promptImage: 1,
    notNegotiated: true,
  };
  assert.deepEqual(call("tools").negotiated, {});
  const tool = {
    name: "Read",
    kind: "read",
    status: "completed",
    input: "hidden",
    output: "hidden",
    title: "hidden",
    locations: ["hidden"],
  };
  const run = {
    runtimeId: "rt",
    continuity: "new_session",
    toolCalls: Array(350).fill(tool),
  };
  doc.runs.push(run);
  const info = call("tools");
  assert.deepEqual(info.negotiated, { loadSession: true, promptAudio: false });
  assert.equal(info.activity.length, 300);
  assert.equal(info.activity[0].name, "Read");
  assert.ok(!JSON.stringify(info).includes("hidden"));
  for (const patch of [
    { inherited: true },
    { runtimeId: "different" },
    { continuity: undefined },
  ]) {
    doc.runs = [{ ...run, ...patch }];
    assert.deepEqual(call("tools").negotiated, {});
  }
  doc.runs = [run];
  doc.contextStart = 1;
  assert.deepEqual(call("tools").negotiated, {});
  assert.equal(writes.length, 0);
});
