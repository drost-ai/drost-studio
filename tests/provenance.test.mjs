import test from "node:test";
import assert from "node:assert/strict";
import {
  locateSource,
  sourceIndex,
  filterRecords,
  recordBands,
} from "../src/provenance.ts";
const snap = {
  revision: 1,
  digest: "first",
  rows: [
    { ref: "E1#001", actor: "Ada", exception: true },
    { ref: "E1#002", actor: "Lee", exception: false },
  ],
  artifacts: [
    { ref: "E1#file-1", name: "notes.txt", preview: "not searchable" },
  ],
};
const latest = {
  revision: 2,
  digest: "second",
  rows: [{ ref: "E2#001", actor: "Chris" }],
  artifacts: [],
};
const run = {
  id: "first",
  revision: 1,
  snapshotDigest: "first",
  verifiedRefs: ["E1#001", "E1#001", "E1#file-1"],
};
const ref = { runId: run.id, revision: 1, highlightRef: "E1#001" };
const find = (p = {}, r = {}) =>
  locateSource([snap, latest], [{ ...run, ...r }], 2, { ...ref, ...p });
test("Citations are bound to the originating run, not the current capture or row ordinal", () => {
  assert.equal(find().item, snap.rows[0]);
  assert.equal(find({ highlightRef: "E1#file-1" }).item, snap.artifacts[0]);
  assert.equal(locateSource([snap, latest], [run], 2, {}).snap, latest);
  for (const result of [
    find({ runId: "missing" }),
    find({ revision: 2, highlightRef: "E2#001" }),
    find({ highlightRef: "E1#002" }),
    find({ highlightRef: "E1#003" }),
    find({}, { snapshotDigest: "second" }),
    find({}, { snapshotDigest: "" }),
    locateSource([latest], [run], 2, ref),
  ]) {
    assert.ok(result.error);
    assert.equal(result.snap, undefined);
    assert.equal(result.item, undefined);
  }
});
test("Evidence filters use exact verified membership, safe metadata and no file preview text", () => {
  const map = sourceIndex(snap, [
    run,
    { ...run, id: "mismatch", snapshotDigest: "other" },
    { ...run, id: "missing", verifiedRefs: ["E1#003"] },
  ]);
  assert.deepEqual(map.get("E1#001"), [run]);
  assert.equal(map.size, 2);
  const filter = (name, q = "") =>
    filterRecords([...snap.rows, ...snap.artifacts], map, name, q).map(
      (r) => r.ref,
    );
  assert.deepEqual(filter("Flagged", "ADa"), ["E1#001"]);
  assert.deepEqual(filter("Files", "NOTES"), ["E1#file-1"]);
  assert.deepEqual(filter("Cited"), ["E1#001", "E1#file-1"]);
  assert.deepEqual(filter("All", "not searchable"), []);
});
test("Record bands cover all records once, in order, including partial final ranges", () => {
  for (const n of [0, 1, 35, 36, 37, 128, 2000]) {
    const rows = Array.from({ length: n }, (_, i) => ({
      ref: "E5#" + i,
      exception: i % 7 === 1,
    }));
    const bands = recordBands(rows);
    assert.equal(bands.length, Math.min(n, 36));
    let last = 0;
    for (const b of bands) {
      assert.equal(b.start, last);
      const range = rows.slice(b.start, b.end);
      assert.ok(range.length);
      const flags = range.filter((r) => r.exception);
      assert.equal(flags.length, b.flagged);
      assert.equal(b.ref, (flags[0] ?? range[0]).ref);
      last = b.end;
    }
    assert.equal(last, n);
  }
});
